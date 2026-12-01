import { it, expect, vi } from "vitest";
import { Client } from "pg";
import { readFile } from "node:fs/promises";
import { NextRequest } from "next/server";

const fixture = vi.hoisted(() => ({ client: null as Client | null }));
vi.mock("@/server/db/neon", () => ({
  query: async (text: string, params: unknown[]) => (await fixture.client!.query(text, params)).rows,
  queryOne: async (text: string, params: unknown[]) => (await fixture.client!.query(text, params)).rows[0] ?? null,
  sql: () => ({ transaction: async (work: (tx: unknown) => Promise<unknown>[]) => Promise.all(work({
    query: async (text: string, params: unknown[]) => (await fixture.client!.query(text, params)).rows,
  })) }),
}));
vi.mock("@/lib/auth", () => ({
  getCurrentUserContext: async () => ({ profile: { user_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", email: null, display_name: "Isolated test" } }),
}));
import { POST } from "@/app/api/applications/[id]/interviews/route";
import { PATCH } from "@/app/api/applications/[id]/interviews/[scheduleId]/route";

it.skipIf(process.env.INTERVIEW_ROUND_DB_TEST !== "1")("converts copied screening records without changing live applications", async () => {
  const url = new URL(process.env.DATABASE_URL || process.env.NEON_DATABASE_URL!);
  url.searchParams.delete("sslmode");
  const client = new Client({ connectionString: url.href, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 10000 });
  await client.connect();
  fixture.client = client;
  const schema = "round_test_" + crypto.randomUUID().replaceAll("-", "");
  try {
    await client.query("BEGIN");
    await client.query(`CREATE SCHEMA ${schema}; SET LOCAL search_path = ${schema}, public`);
    for (const table of ["applications", "interview_schedules", "application_events", "application_stage_history", "audit_logs"]) {
      await client.query(`CREATE TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS INCLUDING CONSTRAINTS)`);
    }
    await client.query("INSERT INTO applications SELECT * FROM public.applications WHERE status IN ('replied', 'screening')");
    const before = (await client.query("SELECT id, status, notes FROM applications")).rows;
    expect(before.length).toBeGreaterThan(0);
    await client.query("INSERT INTO interview_schedules SELECT s.* FROM public.interview_schedules s JOIN applications a ON a.id=s.application_id");
    const stageIds = (await client.query("SELECT id FROM interview_schedules")).rows.map(row => row.id);
    const migration = (await readFile("sql/neon_fixes/157_screening_interview_rounds.sql", "utf8")).replace(/^BEGIN;\s*/i, "").replace(/COMMIT;\s*$/i, "");
    await client.query(migration);
    const converted = (await client.query("SELECT a.id,a.status,a.application_stage,s.notes,s.scheduled_at,s.time_zone,s.duration_minutes,s.interview_format FROM applications a JOIN interview_schedules s ON s.application_id=a.id AND s.round_type='screening'")).rows;
    expect(converted).toHaveLength(before.length);
    for (const row of converted) {
      expect(row.status).toBe("interview");
      expect(row.application_stage).toBe("interview");
      expect(row.notes).toBe(before.find(source => source.id === row.id)?.notes?.trim() || null);
      expect([row.scheduled_at,row.time_zone,row.duration_minutes,row.interview_format]).toEqual([null,null,null,null]);
    }
    const afterIds = (await client.query("SELECT id FROM interview_schedules")).rows.map(row => row.id);
    for (const id of stageIds) expect(afterIds).toContain(id);
    await client.query(migration);
    expect((await client.query("SELECT count(*)::int AS n FROM interview_schedules WHERE round_type='screening'")).rows[0].n).toBe(before.length);
    const id = before[0].id;
    const request = (body: unknown) => new NextRequest("http://localhost/api/interviews", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const blank = await POST(request({
      roundType: "screening", roundName: "Additional screening", scheduledAt: null,
      timeZone: null, format: null, durationMinutes: null, status: "planned", notes: "Staff-only context",
    }), { params: { id } });
    expect(blank.status).toBe(201);
    const added = (await blank.json()).stage;
    expect(added.round_type).toBe("screening");
    expect([added.scheduled_at,added.time_zone,added.duration_minutes]).toEqual([null,null,null]);
    const scheduled = await POST(request({
      roundType: "interview", roundName: "Technical interview", scheduledAt: "2026-12-04T15:00:00Z",
      timeZone: "America/New_York", format: "online", status: "scheduled",
    }), { params: { id } });
    expect(scheduled.status).toBe(201);
    const edited = await PATCH(request({ roundType: "interview", roundName: "Changed round", notes: "Updated notes" }), {
      params: { id, scheduleId: added.id },
    });
    expect(edited.status).toBe(200);
    expect((await edited.json()).stage).toMatchObject({ round_type: "interview", notes: "Updated notes", time_zone: null });
    await client.query("UPDATE applications SET status='applied',application_stage='applied' WHERE id=$1", [id]);
    expect((await client.query("SELECT status FROM applications WHERE id=$1", [id])).rows[0].status).toBe("applied");
    await client.query("UPDATE applications SET status='replied',application_stage='screening' WHERE id=$1", [id]);
    expect((await client.query("SELECT status FROM applications WHERE id=$1", [id])).rows[0].status).toBe("interview");
    expect((await client.query("SELECT count(*)::int AS n FROM interview_schedules WHERE application_id=$1 AND round_type='screening'", [id])).rows[0].n).toBe(1);
    console.log("Verified screening conversions", before.length, "with blank scheduling fields and preserved existing rounds.");
  } finally {
    await client.query("ROLLBACK");
    fixture.client = null;
    await client.end();
  }
}, 120000);
