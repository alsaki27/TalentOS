import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Statement = { text: string; values: unknown[] };
const db = vi.hoisted(() => ({ client: null as Client | null }));
// Replace the transport only. Controls, enrollment, routing and lease/result services are real.
vi.mock("@/server/db/neon", () => ({
  query: async (text: string, values: unknown[] = []) => (await db.client!.query(text, values)).rows,
  queryOne: async (text: string, values: unknown[] = []) => (await db.client!.query(text, values)).rows[0] ?? null,
  execute: async (text: string, values: unknown[] = []) => db.client!.query(text, values),
  sql: () => ({
    query: (text: string, values: unknown[] = []) => ({ text, values }),
    transaction: async (input: Statement[] | ((tx: { query: (text: string, values: unknown[]) => Statement }) => Statement[])) => {
      const statements = typeof input === "function" ? input({ query: (text, values) => ({ text, values }) }) : input;
      await db.client!.query("BEGIN");
      try {
        const out = [];
        for (const statement of statements) out.push((await db.client!.query(statement.text, statement.values)).rows);
        await db.client!.query("COMMIT");
        return out;
      } catch (error) { await db.client!.query("ROLLBACK"); throw error; }
    },
  }),
}));

import {
  addPilotCandidate, clearAutomationControlCache, isAiApplyPaused, listAutomationControlStates,
  refreshAutomationSnapshot, setAutomationControl,
} from "@/server/services/automationControls";
import {
  claimBrowserQueueJob, enqueueBrowserQueueJob, recordBrowserQueueResult,
} from "@/server/services/browserWorkerQueueService";
import { routeAiApplyTicket } from "@/server/services/aiApplyRoutingService";

const localUrl = process.env.AI_APPLY_TICKET_TEST_DB;
const schema = "control_queue_" + randomUUID().replaceAll("-", "");
const actor = randomUUID();
const review = { status: "prepared", reason: "final_review_ready", manualReview: true };
type World = { candidate: string; worker: string; key: string; app: string };

describe.skipIf(!localUrl)("C0.3 real controls and queue (loopback PostgreSQL)", () => {
  beforeAll(async () => {
    if (!localUrl || new URL(localUrl).hostname !== "127.0.0.1") {
      throw new Error("Use a disposable loopback PostgreSQL database");
    }
    db.client = new Client({ connectionString: localUrl });
    await db.client.connect();
    // The same reviewed-ticket columns used by the existing queue entry-gate fixture.
    await db.client.query(`CREATE SCHEMA ${schema}; SET search_path=${schema};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY,display_name text,role text,role_variant text,is_active boolean DEFAULT true);
      CREATE TABLE candidates(id uuid PRIMARY KEY,status text,pipeline_stage text,name text,email text,phone text,linkedin_url text,github_url text,portfolio_url text,candidate_number bigint);
      CREATE TABLE jobs(id uuid PRIMARY KEY,company text,title text,apply_url text,source_url text,is_active boolean,posted_at date,location text,job_number bigint,
        company_website text,updated_at timestamptz DEFAULT now());
      CREATE TABLE applications(id uuid PRIMARY KEY,candidate_id uuid,job_id uuid,application_stage text,ae_stage text,status text,
        applied_at timestamptz,ae_applied_at timestamptz,review_status text,ae_reviewed_at timestamptz,ae_reviewed_by_user_id uuid,reviewed_by_user_id uuid,
        ai_workflow_id uuid,tailored_resume_version_id uuid,source_type text,app_number bigint,assigned_to_user_id uuid,assigned_to text);
      CREATE TABLE application_ai_workflows(id uuid PRIMARY KEY,config_snapshot jsonb);
      CREATE TABLE application_resume_versions(id uuid PRIMARY KEY,candidate_id uuid,application_id uuid,job_id uuid,target_job_id uuid,workflow_id uuid,status text);
      CREATE TABLE application_resume_exports(id uuid PRIMARY KEY,application_id uuid,resume_version_id uuid,status text,export_type text,
        content_sha256 text,file_size_bytes int,storage_provider text,storage_url text,file_path text,created_at timestamptz,updated_at timestamptz);
      CREATE TABLE target_jobs(id uuid PRIMARY KEY,candidate_id uuid,job_id uuid);`);
    for (const migration of ["145_browser_worker_queue", "152_ai_apply_queue_routing", "153_browser_worker_submission_attempts",
      "154_browser_worker_working_hours", "155_browser_worker_employer_receipts", "165_ae_live_browser_handoff",
      "167_ats_preparation_worker_origins", "170_parked_browser_handoffs", "182_automation_controls", "200_worker_ai_apply_concurrency"]) {
      await db.client.query(await readFile(`sql/neon_fixes/${migration}.sql`, "utf8"));
    }
    await db.client.query("INSERT INTO profiles(user_id,display_name,role) VALUES($1,'Control fixture staff','manager')", [actor]);
  });

  beforeEach(async () => {
    vi.unstubAllEnvs();
    for (const [name, value] of Object.entries({
      BROWSER_WORKER_QUEUE_ENABLED: "true", AI_APPLY_QUEUE_ENABLED: "true", AI_APPLY_ROLLOUT: "all",
      AI_APPLY_TICKET_EVENTS_ENABLED: "false", AI_APPLY_SUBMISSION_ENABLED: "false",
      AI_APPLY_ATS_PREPARATION_ENABLED: "false", AI_APPLY_AUTOMATED_FINAL_ACTION_ENABLED: "false",
      AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED: "false", AI_APPLY_LINKEDIN_PLATFORM_AUTHORIZED: "false",
    })) vi.stubEnv(name, value);
    vi.stubEnv("AI_APPLY_PILOT_SOURCE", undefined);
    vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS", undefined);
    vi.stubEnv("AI_APPLY_PILOT_APPLICATION_IDS", undefined);
    await db.client!.query("UPDATE automation_controls SET enabled=false, reason=NULL; DELETE FROM ai_apply_pilot_candidates");
    clearAutomationControlCache();
  });

  afterAll(async () => {
    clearAutomationControlCache();
    try { if (db.client) await db.client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
    finally { await db.client?.end(); vi.unstubAllEnvs(); }
  });

  async function world(): Promise<World> {
    const candidate = randomUUID(), worker = randomUUID(), app = randomUUID();
    const job = randomUUID(), resume = randomUUID(), target = randomUUID();
    const key = "tbwq_" + createHash("sha256").update(randomUUID()).digest("hex");
    await db.client!.query("INSERT INTO candidates(id,status,pipeline_stage,name) VALUES($1,'active','applying','Synthetic controls candidate')", [candidate]);
    await db.client!.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,advertised_candidate_ids)
      VALUES($1,'Synthetic control PC',$2,$3,ARRAY[$4::uuid])`,
    [worker, createHash("sha256").update(key).digest("hex"), actor, candidate]);
    // This is the existing generic queue's legacy posting shape, not a new ATS grant.
    // No portal is contacted, no submission capability is enabled, and new ATS exclusions are unchanged.
    await db.client!.query(`INSERT INTO jobs(id,company,title,apply_url,is_active)
      VALUES($1,'Control fixture company','Fixture role',$2,true)`,
    [job, `https://www.linkedin.com/jobs/view/${Math.floor(Math.random() * 1e9) + 1e9}/`]);
    await db.client!.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,
        ae_reviewed_at,ae_reviewed_by_user_id,tailored_resume_version_id)
      VALUES($1,$2,$3,'ready_for_application','ready_for_application','assigned','approved',now(),$4,$5)`,
    [app, candidate, job, actor, resume]);
    await db.client!.query("INSERT INTO target_jobs VALUES($1,$2,$3)", [target, candidate, job]);
    await db.client!.query("INSERT INTO application_resume_versions VALUES($1,$2,$3,$4,$5,NULL,'approved')", [resume, candidate, app, job, target]);
    await db.client!.query(`INSERT INTO application_resume_exports
      VALUES($1,$2,$3,'created','pdf',repeat('c',64),60,'r2',null,'control-fixture.pdf',now(),now())`, [randomUUID(), app, resume]);
    return { candidate, worker, key, app };
  }

  const poll = (fixture: World) => claimBrowserQueueJob(
    new Request("http://127.0.0.1/claims", { headers: { authorization: "Bearer " + fixture.key } }),
    { profiles: [{ candidateId: fixture.candidate, profileRef: fixture.candidate, profileVersion: "controls-profile" }] });
  const storedJob = async (id: string) => (await db.client!.query(
    `SELECT status,attempt,result,result_hash,completed_at,lease_token_hash,lease_expires_at,profile_version
       FROM browser_worker_queue_jobs WHERE id=$1`, [id])).rows[0];
  const stage = async (app: string) => (await db.client!.query(
    "SELECT application_stage,ae_stage,applied_at,ae_applied_at FROM applications WHERE id=$1", [app])).rows[0];
  const report = (fixture: World, claim: NonNullable<Awaited<ReturnType<typeof poll>>>) => recordBrowserQueueResult(
    new Request("http://127.0.0.1/result", { headers: { authorization: "Bearer " + fixture.key,
      "x-browser-worker-lease": claim.leaseToken } }), claim.requestId, review);
  async function route(fixture: World) {
    const routed = await routeAiApplyTicket(fixture.app, actor, "controls-" + randomUUID(), fixture.worker);
    expect(routed).toMatchObject({ status: "queued", reason: null });
    expect(routed.requestId).toBeTruthy();
    return routed.requestId!;
  }

  async function leasedDbPilot() {
    const fixture = await world();
    vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
    vi.stubEnv("AI_APPLY_PILOT_SOURCE", "database");
    await addPilotCandidate(fixture.candidate, "Synthetic DB-only pilot", actor);
    await setAutomationControl("ai_apply_db_pilot_enrollment", true, "Use synthetic pilot", actor);
    const id = await route(fixture), claim = await poll(fixture);
    expect(claim?.requestId).toBe(id);
    return { fixture, id, claim: claim! };
  }

  it("pause keeps a queued AI Apply job unchanged until pickup can resume", async () => {
    const fixture = await world();
    const id = await route(fixture);
    const beforeJob = await storedJob(id), beforeStage = await stage(fixture.app);
    await setAutomationControl("ai_apply_pause_all", true, "Pause new work", actor);
    expect(await isAiApplyPaused()).toBe(true);
    expect(await poll(fixture)).toBeNull();
    expect(await stage(fixture.app)).toEqual(beforeStage);
    expect(await storedJob(id)).toEqual(beforeJob);
    await setAutomationControl("ai_apply_pause_all", false, "Resume work", actor);
    expect(await poll(fixture)).toMatchObject({ requestId: id, attempt: 1 });
  });

  it("pause permits an already leased env-pilot result and preserves the recruiting stage", async () => {
    const fixture = await world();
    vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
    vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS", fixture.candidate);
    const id = await route(fixture), claim = await poll(fixture);
    expect(claim?.requestId).toBe(id);
    const beforeStage = await stage(fixture.app);
    await setAutomationControl("ai_apply_pause_all", true, "Pause new work", actor);
    expect(await isAiApplyPaused()).toBe(true);
    await expect(report(fixture, claim!)).resolves.toMatchObject({ requestId: id, status: "prepared", duplicate: false });
    expect(await storedJob(id)).toMatchObject({ status: "prepared", result: review });
    expect(await stage(fixture.app)).toEqual(beforeStage);
  });

  it("pause permits an already leased DB-only pilot result and preserves the recruiting stage", async () => {
    const { fixture, id, claim } = await leasedDbPilot();
    const beforeStage = await stage(fixture.app);
    await setAutomationControl("ai_apply_pause_all", true, "Pause new work", actor);
    expect(await isAiApplyPaused()).toBe(true);
    // A fresh request must load its controls rather than rely on the claim request's cache.
    clearAutomationControlCache();
    await expect(report(fixture, claim)).resolves.toMatchObject({ requestId: id, status: "prepared", duplicate: false });
    expect(await storedJob(id)).toMatchObject({ status: "prepared", result: review });
    expect(await stage(fixture.app)).toEqual(beforeStage);
  });

  for (const revoked of ["removed membership", "inactive membership", "disabled DB switch", "disabled environment ceiling", "missing controls table"] as const) {
    it(`pause does not restore ${revoked} for a DB-only pilot lease result`, async () => {
      const { fixture, id, claim } = await leasedDbPilot();
      const beforeStage = await stage(fixture.app), beforeJob = await storedJob(id);
      await setAutomationControl("ai_apply_pause_all", true, "Pause new work", actor);
      if (revoked === "removed membership") {
        await db.client!.query("DELETE FROM ai_apply_pilot_candidates WHERE candidate_id=$1", [fixture.candidate]);
      } else if (revoked === "inactive membership") {
        await db.client!.query("UPDATE ai_apply_pilot_candidates SET active=false WHERE candidate_id=$1", [fixture.candidate]);
      } else if (revoked === "disabled DB switch") {
        await setAutomationControl("ai_apply_db_pilot_enrollment", false, "Withdraw synthetic pilot", actor);
      } else if (revoked === "disabled environment ceiling") {
        vi.stubEnv("AI_APPLY_PILOT_SOURCE", undefined);
      } else {
        await db.client!.query("ALTER TABLE automation_controls RENAME TO withheld_automation_controls");
      }
      clearAutomationControlCache();
      try {
        await expect(report(fixture, claim)).rejects.toMatchObject({ status: 409 });
        expect(await storedJob(id)).toEqual(beforeJob);
        expect(await stage(fixture.app)).toEqual(beforeStage);
      } finally {
        if (revoked === "missing controls table") {
          await db.client!.query("ALTER TABLE withheld_automation_controls RENAME TO automation_controls");
        }
        clearAutomationControlCache();
      }
    });
  }

  it("pause retains normal expiry handling for an already expired AI Apply lease", async () => {
    const fixture = await world();
    const id = await route(fixture), claim = await poll(fixture);
    expect(claim?.requestId).toBe(id);
    const beforeStage = await stage(fixture.app);
    await db.client!.query("UPDATE browser_worker_queue_jobs SET lease_expires_at=now()-interval '1 second' WHERE id=$1", [id]);
    await setAutomationControl("ai_apply_pause_all", true, "Pause new work", actor);
    expect(await poll(fixture)).toBeNull();
    expect(await storedJob(id)).toMatchObject({ status: "failed", result: { reason: "worker_lease_expired" } });
    expect(await stage(fixture.app)).toEqual(beforeStage);
  });

  it("pause leaves manual queue pickup and result acceptance working", async () => {
    const fixture = await world();
    const beforeStage = await stage(fixture.app);
    const { job } = await enqueueBrowserQueueJob({ applicationId: fixture.app, workerId: fixture.worker }, actor,
      "manual-paused-" + randomUUID());
    await setAutomationControl("ai_apply_pause_all", true, "Pause AI work only", actor);
    expect(await isAiApplyPaused()).toBe(true);
    const claim = await poll(fixture);
    expect(claim?.requestId).toBe(job.requestId);
    await expect(report(fixture, claim!)).resolves.toMatchObject({ requestId: job.requestId, status: "prepared", duplicate: false });
    expect(await storedJob(job.requestId)).toMatchObject({ status: "prepared", result: review });
    expect(await stage(fixture.app)).toEqual(beforeStage);
  });

  it("missing controls default off without breaking manual queue pickup or a leased result", async () => {
    const fixture = await world();
    const beforeStage = await stage(fixture.app);
    await db.client!.query("ALTER TABLE automation_controls RENAME TO withheld_automation_controls");
    clearAutomationControlCache();
    try {
      await refreshAutomationSnapshot(true);
      expect((await listAutomationControlStates()).every(state => !state.effective && !state.dbEnabled)).toBe(true);
      expect(await isAiApplyPaused()).toBe(false);
      const { job } = await enqueueBrowserQueueJob({ applicationId: fixture.app, workerId: fixture.worker }, actor,
        "manual-controls-" + randomUUID());
      expect((await db.client!.query("SELECT queue_lane FROM browser_worker_queue_jobs WHERE id=$1", [job.requestId])).rows[0])
        .toEqual({ queue_lane: "manual" });
      const claim = await poll(fixture);
      expect(claim?.requestId).toBe(job.requestId);
      await expect(report(fixture, claim!)).resolves.toMatchObject({ requestId: job.requestId, status: "prepared", duplicate: false });
      expect(await storedJob(job.requestId)).toMatchObject({ status: "prepared", result: review });
      expect(await stage(fixture.app)).toEqual(beforeStage);
    } finally {
      await db.client!.query("ALTER TABLE withheld_automation_controls RENAME TO automation_controls");
      clearAutomationControlCache();
    }
  });
});
