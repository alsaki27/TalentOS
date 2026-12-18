import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import pg from "pg";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({ db: null as any, profile: null as any, background: [] as Promise<unknown>[] }));
vi.mock("@/server/db/neon", () => ({
  query: async (sql: string, values?: unknown[]) => (await state.db.query(sql, values)).rows,
  queryOne: async (sql: string, values?: unknown[]) => (await state.db.query(sql, values)).rows[0] ?? null,
  execute: async (sql: string, values?: unknown[]) => ({ rowCount: (await state.db.query(sql, values)).rowCount }),
  sql: () => ({ transaction: (callback: any) => Promise.all(callback({
    query: async (sql: string, values?: unknown[]) => (await state.db.query(sql, values)).rows,
  })) }),
}));
vi.mock("@/lib/auth", async (original) => ({
  ...await original<typeof import("@/lib/auth")>(),
  getCurrentUserContext: async () => ({ profile: state.profile }),
  requireCurrentUser: async () => ({ context: { profile: state.profile }, response: null }),
}));
vi.mock("@/server/lib/waitUntil", () => ({ backgroundDispatch: (promise: Promise<unknown>) => { state.background.push(promise); } }));
vi.mock("@/lib/webhookEngine", () => ({ triggerWebhooks: vi.fn() }));

import { PATCH } from "@/app/api/applications/[id]/route";
import { GET as DETAILS } from "@/app/api/candidates/[id]/applications/[applicationId]/route";
import { GET as DASHBOARD } from "@/app/api/candidates/[id]/applications/dashboard/route";
import { POST as ADD_ROUND } from "@/app/api/applications/[id]/interviews/route";
import { PATCH as EDIT_ROUND } from "@/app/api/applications/[id]/interviews/[scheduleId]/route";
import { getCandidatePortalApplicationDetail } from "@/lib/candidatePortalDashboardService";

const candidateId = process.env.TALENTOS_QA_CANDIDATE_ID;
const evidence: any = { transitions: [], roundTypes: [], rollbackVerified: false };
let application: any;
let originalHash: string;
let transaction = false;
async function snapshot() {
  const rows = [];
  for (const [table, key] of [["applications", "id"], ["interview_schedules", "application_id"], ["interview_preparation_files", "application_id"], ["application_stage_history", "application_id"], ["application_events", "application_id"], ["extension_activity_events", "application_id"], ["audit_logs", "entity_id"], ["activity_logs", "entity_id"]]) {
    rows.push((await state.db.query(`SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.id),'[]'::jsonb) AS data FROM ${table} t WHERE t.${key}::text=$1`, [application.id])).rows[0].data);
  }
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}
describe.skipIf(process.env.RUN_WITHDRAWN_LIVE !== "1")("custom interview real database rollback verification", () => {
  beforeAll(async () => {
    if (!candidateId) throw new Error("TALENTOS_QA_CANDIDATE_ID is required");
    const url = new URL(process.env.DATABASE_URL || process.env.TALENTOS_DATABASE_URL!);
    for (const key of ["sslmode", "channel_binding", "uselibpqcompat"]) url.searchParams.delete(key);
    state.db = new pg.Client({ connectionString: url.href, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
    await state.db.connect();
    application = (await state.db.query("SELECT * FROM applications WHERE candidate_id=$1 AND source_type='custom_interview' ORDER BY created_at LIMIT 1", [candidateId])).rows[0];
    expect(application).toBeTruthy();
    state.profile = (await state.db.query("SELECT user_id,email,display_name,role,is_active FROM profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1")).rows[0];
    originalHash = await snapshot();
    await state.db.query("BEGIN"); transaction = true;
    await state.db.query("SET LOCAL lock_timeout='2s'");
    await state.db.query("SET LOCAL statement_timeout='20s'");
    await state.db.query("SELECT id FROM applications WHERE id=$1 FOR UPDATE NOWAIT", [application.id]);
  }, 60000);
  afterAll(async () => {
    try {
      await Promise.allSettled(state.background.splice(0));
      if (transaction) await state.db.query("ROLLBACK");
      if (originalHash) {
        evidence.rollbackVerified = await snapshot() === originalHash;
        expect(evidence.rollbackVerified).toBe(true);
      }
    } finally {
      mkdirSync("tmp/withdrawn-records-qa", { recursive: true });
      writeFileSync("tmp/withdrawn-records-qa/live-rollback.json", JSON.stringify(evidence, null, 2));
      await state.db?.end();
      console.log(JSON.stringify(evidence));
    }
  }, 60000);
  it("preserves records through forward/backward changes and both round types", async () => {
    for (const status of ["applied", "interview", "offer", "interview", "rejected", "applied", "interview", "withdrawn", "applied", "interview"]) {
      const notes = "Rollback QA staff note\nStatus " + status;
      const response = await PATCH(new NextRequest("http://localhost/api/applications/" + application.id, {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status, notes }),
      }), { params: { id: application.id } });
      await Promise.all(state.background.splice(0));
      const body = await response.json();
      expect(response.status, JSON.stringify(body)).toBe(200);
      const saved = (await state.db.query("SELECT * FROM applications WHERE id=$1", [application.id])).rows[0];
      expect(saved.status).toBe(status);
      expect(saved.notes).toBe(notes);
      expect(saved.resume_id).toBe(application.resume_id);
      expect(saved.resume_url).toBe(application.resume_url);
      const result = await DASHBOARD(new NextRequest("http://localhost/api/candidates/" + candidateId + "/applications/dashboard?sourceType=custom_interview&pageSize=100"), { params: { id: candidateId! } });
      const data = await result.json();
      expect(result.status).toBe(200);
      const row = data.applications.find((item: any) => item.application_id === application.id);
      expect(row.notes).toBe(notes);
      expect(row.status_group).toBe({ applied: "Applied", interview: "Interview", offer: "Offer", rejected: "Rejected", withdrawn: "Withdrawn" }[status]);
      const counts = (await state.db.query("SELECT status,count(*)::int AS n FROM applications WHERE candidate_id=$1 AND source_type='custom_interview' GROUP BY status", [candidateId])).rows;
      expect(data.statusCounts.Withdrawn).toBe(counts.find((item: any) => item.status === "withdrawn")?.n ?? 0);
      expect(data.statusCounts.Rejected).toBe(counts.find((item: any) => item.status === "rejected")?.n ?? 0);
      expect(data.statusCounts.Interview).toBe(counts.filter((item: any) => ["replied", "screening", "interview", "offer", "rejected", "withdrawn"].includes(item.status)).reduce((sum: number, item: any) => sum + item.n, 0));
      const detail = await DETAILS(new Request("http://localhost/api/candidates/" + candidateId + "/applications/" + application.id), { params: { id: candidateId!, applicationId: application.id } });
      expect((await detail.json()).application.notes).toBe(notes);
      const portal = await getCandidatePortalApplicationDetail(candidateId!, application.id);
      expect(portal).not.toHaveProperty("notes");
      evidence.transitions.push({ status, notesPersisted: true, countsVerified: true });
    }
  }, 180000);
  it("creates and edits both round types", async () => {
    const ready = await PATCH(new NextRequest("http://localhost/api/applications/" + application.id, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "interview" }),
    }), { params: { id: application.id } });
    await Promise.all(state.background.splice(0));
    expect(ready.status).toBe(200);
    for (const round_type of ["screening", "interview"]) {
      const response = await ADD_ROUND(new Request("http://localhost/api/applications/" + application.id + "/interviews", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ roundType: round_type, status: "planned", scheduledAt: null, timeZone: null, durationMinutes: null, format: null, notes: "Private round note" }),
      }), { params: { id: application.id } });
      const body = await response.json();
      expect(response.status, JSON.stringify(body)).toBe(201);
      const saved = (await state.db.query("SELECT * FROM interview_schedules WHERE id=$1", [body.stage.id])).rows[0];
      expect(saved.round_type).toBe(round_type);
      expect(saved.round_name).toBe(round_type === "screening" ? "Screening Round" : "Interview Round");
      expect(saved.scheduled_at).toBeNull();
      expect(saved.time_zone).toBeNull();
      const edited = await EDIT_ROUND(new Request("http://localhost/api/applications/" + application.id + "/interviews/" + body.stage.id, {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ notes: "Edited private round note" }),
      }), { params: { id: application.id, scheduleId: body.stage.id } });
      expect(edited.status).toBe(200);
      evidence.roundTypes.push({ round_type, created: true, edited: true, missingDatesStayBlank: true });
    }
  }, 180000);
});
