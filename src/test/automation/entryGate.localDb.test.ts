import { randomUUID, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
// The automation controls default off; this suite exercises the entry gate itself, so turn the dial on.
vi.mock("@/server/services/automationControls", () => ({
  isAutomationEffective: async () => true,
  isAutomationEnabledIgnoringPause: async () => true,
  isAutomationEffectiveCached: () => true,
  isAiApplyPaused: async () => false,
  refreshAutomationSnapshot: async () => undefined,
  dbPilotCandidateIdsCached: () => null,
  dbPilotEnrollmentActiveCached: () => false,
}));
import { discoverReviewedTicket } from "@/server/services/aiApplyBacklogService";
import { claimBrowserQueueJob } from "@/server/services/browserWorkerQueueService";
import { dispatchPendingAiReset, dispatchReviewedAiTicket, recoverPendingAiHandoff, resetAiApplyActivity, resetAllAiApplyActivities, routeAiApplyTicket } from "@/server/services/aiApplyRoutingService";
import { updateApplication } from "@/server/repositories/applicationsRepository";
import { currentAiBlockSql } from "@/server/services/aiApplyRecoveryEvidence";
import { applyAiApplyDestinationSuggestionForViewer } from "@/server/services/aiApplyAgents/aiApplySuggestionDesk";
import { emitTicketEvent } from "@/server/services/aiApplyAgents/ticketEvents";

type Statement = { text: string; values: unknown[] };
const db = vi.hoisted(() => ({ client: null as Client | null }));
vi.mock("@/server/db/neon", () => ({
  query: async (s: string, v: unknown[]) => (await db.client!.query(s, v)).rows,
  queryOne: async (s: string, v: unknown[]) => (await db.client!.query(s, v)).rows[0] ?? null,
  execute: async (s: string, v: unknown[]) => db.client!.query(s, v),
  sql: () => ({
    query: (text: string, values: unknown[]) => ({ text, values }),
    transaction: async (input: Statement[] | ((tx: { query: (text: string, values: unknown[]) => Statement }) => Statement[])) => {
      const statements = typeof input === "function" ? input({ query: (text, values) => ({ text, values }) }) : input;
      const client = db.client!;
      await client.query("BEGIN");
      try {
        const out = [];
        for (const s of statements) out.push((await client.query(s.text, s.values)).rows);
        await client.query("COMMIT");
        return out;
      } catch (error) { await client.query("ROLLBACK"); throw error; }
    },
  }),
}));

/**
 * RULE: the existing TalentOS workflow stays as it is until a ticket reaches Ready for AE
 * Application (COALESCE(application_stage, ae_stage) = 'ready_for_application'). Only from
 * that stage may AI Apply pick a ticket up; it must never change a ticket before that stage
 * and must never pick up applied tickets.
 */
const url = process.env.AI_APPLY_TICKET_TEST_DB;
describe.skipIf(!url)("AI Apply entry gate in PostgreSQL", () => {
  const actor = randomUUID();
  const schema = "entry_gate_" + randomUUID().replaceAll("-", "");
  const LINKEDIN = "https://www.linkedin.com";

  // Every table the automation could touch about a ticket. Workers are excluded: advertising a
  // profile on a poll legitimately refreshes the PC's own heartbeat row.
  const WATCHED = ["applications", "jobs", "browser_worker_queue_jobs", "browser_worker_queue_handoffs",
    "browser_worker_queue_routing_events", "browser_worker_submission_attempts", "ai_apply_ticket_events", "ai_apply_outbox",
    "notifications", "application_resume_versions", "application_resume_exports", "target_jobs", "candidates"];
  const snapshot = async () => {
    const out: Record<string, string[]> = {};
    for (const table of WATCHED) {
      out[table] = (await db.client!.query(`SELECT to_jsonb(t)::text AS row FROM ${table} t ORDER BY 1`)).rows.map(row => row.row);
    }
    return out;
  };
  const only = (snap: Record<string, string[]>, tables: string[]) => Object.fromEntries(tables.map(table => [table, snap[table]]));
  const count = async (table: string, where = "TRUE", values: unknown[] = []) =>
    (await db.client!.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`, values)).rows[0].n as number;

  type World = { candidate: string; workerId: string; key: string };
  async function world(): Promise<World> {
    const candidate = randomUUID(), workerId = randomUUID();
    const key = "tbwq_" + createHash("sha256").update(randomUUID()).digest("hex");
    await db.client!.query("INSERT INTO candidates(id,status,pipeline_stage,name) VALUES($1,'active','applying','Gate fixture')", [candidate]);
    await db.client!.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,advertised_candidate_ids,browser_submission_origins)
      VALUES($1,'Gate PC',$2,$3,ARRAY[$4::uuid],ARRAY[$5]::text[])`, [workerId, createHash("sha256").update(key).digest("hex"), actor, candidate, LINKEDIN]);
    return { candidate, workerId, key };
  }
  const poll = (w: World, version = "gate-profile") => claimBrowserQueueJob(
    new Request("http://127.0.0.1/claims", { headers: { Authorization: "Bearer " + w.key } }),
    { profiles: [{ candidateId: w.candidate, profileRef: w.candidate, profileVersion: version }], browserSubmissionOrigins: [LINKEDIN] });
  const pollBody = (w: World) => ({ profiles: [{ candidateId: w.candidate }] });
  const pollRequest = (w: World) => new Request("http://127.0.0.1/claims", { headers: { Authorization: "Bearer " + w.key } });

  type Seed = { applicationStage?: string | null; aeStage?: string | null; status?: string; appliedAt?: boolean; aeAppliedAt?: boolean; reviewStatus?: string };
  /** A fully reviewed LinkedIn ticket with an approved archived PDF, so only the stage / applied state decides eligibility. */
  async function ticket(w: World, seed: Seed = {}) {
    const job = randomUUID(), app = randomUUID(), resume = randomUUID(), target = randomUUID();
    const stage = "applicationStage" in seed ? seed.applicationStage : "ready_for_application";
    const aeStage = "aeStage" in seed ? seed.aeStage : stage;
    await db.client!.query("INSERT INTO jobs(id,company,title,apply_url,source_url,is_active) VALUES($1,'Gate company','Role',$2,null,true)",
      [job, `https://www.linkedin.com/jobs/view/${Math.floor(Math.random() * 1e9) + 1e9}/`]);
    await db.client!.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,
        ae_reviewed_at,ae_reviewed_by_user_id,tailored_resume_version_id,applied_at,ae_applied_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,now(),$8,$9,$10,$11)`,
    [app, w.candidate, job, stage, aeStage, seed.status ?? "assigned", seed.reviewStatus ?? "approved", actor, resume,
      seed.appliedAt ? new Date().toISOString() : null, seed.aeAppliedAt ? new Date().toISOString() : null]);
    await db.client!.query("INSERT INTO target_jobs VALUES($1,$2,$3)", [target, w.candidate, job]);
    await db.client!.query("INSERT INTO application_resume_versions VALUES($1,$2,$3,$4,$5,NULL,'approved')", [resume, w.candidate, app, job, target]);
    await db.client!.query("INSERT INTO application_resume_exports VALUES($1,$2,$3,'created','pdf',repeat('c',64),60,'r2',null,'gate.pdf',now(),now())", [randomUUID(), app, resume]);
    return { app, job, resume };
  }

  // Every way a ticket can sit before Ready for AE Application, including legacy / unknown stage text,
  // an empty stage, and COALESCE precedence (application_stage wins over a stale ae_stage).
  const PRE_READY: { name: string; seed: Seed }[] = [
    { name: "in_ai_pipeline", seed: { applicationStage: "in_ai_pipeline", aeStage: "in_ai_pipeline" } },
    { name: "ready_for_review", seed: { applicationStage: "ready_for_review", aeStage: "ready_for_review" } },
    { name: "legacy 'new'", seed: { applicationStage: "new", aeStage: "new" } },
    { name: "legacy 'tailoring'", seed: { applicationStage: "tailoring", aeStage: "tailoring" } },
    { name: "no stage at all", seed: { applicationStage: null, aeStage: null } },
    { name: "only ae_stage in_ai_pipeline", seed: { applicationStage: null, aeStage: "in_ai_pipeline" } },
    { name: "application_stage ready_for_review beats stale ae_stage ready_for_application", seed: { applicationStage: "ready_for_review", aeStage: "ready_for_application" } },
    { name: "application_stage in_ai_pipeline beats stale ae_stage ready_for_application", seed: { applicationStage: "in_ai_pipeline", aeStage: "ready_for_application" } },
  ];
  const APPLIED: { name: string; seed: Seed }[] = [
    { name: "applied stage with applied_at", seed: { applicationStage: "applied", aeStage: "applied", status: "applied", appliedAt: true, aeAppliedAt: true } },
    { name: "applied stage without timestamps", seed: { applicationStage: "applied", aeStage: "applied", status: "applied" } },
    { name: "ready stage but applied_at set", seed: { appliedAt: true } },
    { name: "ready stage but ae_applied_at set", seed: { aeAppliedAt: true } },
    // Inconsistent row (status applied, stage and timestamps not). The router and claim gates refuse it on status;
    // the review-handoff marker and staff-block views key on stage and timestamps only, so those two tests skip it.
    { name: "ready stage but status applied", seed: { status: "applied" } },
    { name: "later stage screening", seed: { applicationStage: "screening", aeStage: "screening", status: "applied", appliedAt: true } },
    { name: "later stage interview", seed: { applicationStage: "interview", aeStage: "interview", status: "applied", appliedAt: true } },
  ];
  const NOT_ELIGIBLE = [...PRE_READY, ...APPLIED];

  beforeAll(async () => {
    if (!url || new URL(url).hostname !== "127.0.0.1") throw new Error("Use a disposable loopback PostgreSQL database");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true"); vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_TICKET_EVENTS_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ROLLOUT", "all");
    vi.stubEnv("AI_APPLY_SUBMISSION_ENABLED", "true");
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED", "true");
    vi.stubEnv("AI_APPLY_LINKEDIN_PLATFORM_AUTHORIZED", "true");
    db.client = new Client({ connectionString: url }); await db.client.connect();
    // Same minimal fixture schema as src/test/services/aiApplyRoutingLocalDb.test.ts, then the real migrations.
    await db.client.query(`CREATE SCHEMA ${schema}; SET search_path=${schema};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY,display_name text,role text,role_variant text,is_active boolean DEFAULT true);
      CREATE TABLE candidates(id uuid PRIMARY KEY,status text,pipeline_stage text,name text,email text,phone text,linkedin_url text,github_url text,portfolio_url text,candidate_number bigint);
      CREATE TABLE notifications(id uuid PRIMARY KEY,user_id text,type text,title text,body text,link text,entity_type text,entity_id uuid,created_at timestamptz,read_at timestamptz);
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
    for (const file of ["013_notification_dedup", "136_candidate_application_facts", "145_browser_worker_queue", "152_ai_apply_queue_routing",
      "153_browser_worker_submission_attempts", "154_browser_worker_working_hours", "155_browser_worker_employer_receipts", "165_ae_live_browser_handoff",
      "167_ats_preparation_worker_origins", "156_candidate_application_team", "159_job_easy_apply_checks", "169_global_application_answers",
      "170_parked_browser_handoffs"]) {
      await db.client.query(await readFile("sql/neon_fixes/" + file + ".sql", "utf8"));
    }
    const originalAgeMigration = await readFile("sql/neon_fixes/160_easy_apply_original_posting_age.sql", "utf8");
    await db.client.query(originalAgeMigration.replaceAll("public.job_easy_apply_checks", `${schema}.job_easy_apply_checks`));
    await db.client.query(`CREATE TABLE ai_automations(id text PRIMARY KEY,group_label text);
      INSERT INTO ai_automations(id,group_label) VALUES
        ('ai_apply_answer_matcher','AI Apply Agents'),('ai_apply_blocker_triage','AI Apply Agents'),
        ('ai_apply_destination_resolver','AI Apply Agents'),('ai_apply_receipt_matcher','AI Apply Agents')`);
    for (const file of ["174_ai_apply_agent_runtime", "175_ai_apply_ticket_timeline_outbox", "180_ai_apply_ticket_event_idempotency", "181_ai_apply_answer_match_decisions"]) {
      await db.client.query(await readFile("sql/neon_fixes/" + file + ".sql", "utf8"));
    }
    await db.client.query("INSERT INTO profiles(user_id,display_name,role,is_active) VALUES($1,'Gate staff','manager',true)", [actor]);
  });
  afterAll(async () => {
    try { if (db.client) await db.client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
    finally { await db.client?.end(); vi.unstubAllEnvs(); }
  });

  it("the fixture ticket is eligible: the same seed with ready_for_application routes", async () => {
    const w = await world();
    const t = await ticket(w);
    const before = await snapshot();
    const result = await routeAiApplyTicket(t.app, actor, "gate-ready");
    expect(result).toMatchObject({ status: "queued", reason: null });
    const after = await snapshot();
    // Routing never edits the application, job, resume or candidate rows themselves.
    expect(only(after, ["applications", "jobs", "application_resume_versions", "application_resume_exports", "target_jobs", "candidates"]))
      .toEqual(only(before, ["applications", "jobs", "application_resume_versions", "application_resume_exports", "target_jobs", "candidates"]));
    expect(await count("browser_worker_queue_jobs", "application_id=$1 AND queue_lane='ai_apply' AND status='queued'", [t.app])).toBe(1);
    expect(await count("ai_apply_ticket_events", "application_id=$1 AND event_type='ticket_routed'", [t.app])).toBe(1);
  });

  describe.each(NOT_ELIGIBLE)("ticket not eligible: $name", ({ name, seed }) => {
    it("routeAiApplyTicket refuses it and creates no queue job, handoff, event or application change", async () => {
      const w = await world();
      const t = await ticket(w, seed);
      const before = await snapshot();
      const result = await routeAiApplyTicket(t.app, actor, "gate-" + randomUUID().slice(0, 8));
      expect(result).toMatchObject({ status: "routing_blocked", requestId: null, reason: "ticket_not_ready" });
      const after = await snapshot();
      // Nothing about the ticket, the worker queue, the event timeline or the outbox changed.
      const protectedTables = ["applications", "jobs", "browser_worker_queue_jobs", "browser_worker_queue_handoffs",
        "browser_worker_submission_attempts", "ai_apply_ticket_events", "ai_apply_outbox", "notifications",
        "application_resume_versions", "application_resume_exports", "target_jobs", "candidates"];
      expect(only(after, protectedTables)).toEqual(only(before, protectedTables));
    });

    // Allowed: a refused routing attempt is recorded once in AI Apply's own routing log
    // (browser_worker_queue_routing_events, reason ticket_not_ready). Nothing else changes.
    it("routeAiApplyTicket only records a ticket_not_ready refusal in its own routing log", async () => {
      const w = await world();
      const t = await ticket(w, seed);
      const before = await snapshot();
      await routeAiApplyTicket(t.app, actor, "gate-" + randomUUID().slice(0, 8));
      const after = await snapshot();
      const others = WATCHED.filter(table => table !== "browser_worker_queue_routing_events");
      expect(only(after, others)).toEqual(only(before, others));
      const reasons = (await db.client!.query(
        "SELECT reason FROM browser_worker_queue_routing_events WHERE application_id=$1", [t.app])).rows.map(row => row.reason);
      expect(reasons.every(reason => reason === "ticket_not_ready")).toBe(true);
    });

    it("a stale review handoff does not route it; the router only retires the pending marker", async () => {
      const w = await world();
      const t = await ticket(w, seed);
      await db.client!.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason) VALUES($1,$2,'review_handoff_pending')", [t.app, actor]);
      const before = await snapshot();
      await dispatchReviewedAiTicket(t.app);
      await recoverPendingAiHandoff();
      const after = await snapshot();
      for (const table of ["applications", "jobs", "browser_worker_queue_jobs", "ai_apply_ticket_events", "ai_apply_outbox", "browser_worker_submission_attempts"]) {
        expect(after[table], table).toEqual(before[table]);
      }
      expect(await count("browser_worker_queue_jobs", "application_id=$1", [t.app])).toBe(0);
    });

    it("single and bulk reset refuse it without writing", async () => {
      const w = await world();
      const t = await ticket(w, seed);
      // A blocked-routing activity exists, as it would after the ticket was once ready.
      await db.client!.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason) VALUES($1,$2,'linkedin_submit_worker_unavailable')", [t.app, actor]);
      const before = await snapshot();
      const single = await routeAiApplyTicket(t.app, actor, "reset:gate-" + randomUUID().slice(0, 8), null, false, false, undefined,
        { runId: null, createdAt: new Date().toISOString() });
      expect(single).toMatchObject({ status: "routing_blocked", requestId: null, reason: "ticket_not_ready" });
      await expect(resetAiApplyActivity(t.app, actor, { runId: null, createdAt: new Date().toISOString() })).resolves.toMatchObject({ reason: "ticket_not_ready" });
      for (const view of ["ai_apply_history", "ai_apply_attention", "ai_apply_easy"]) {
        await expect(resetAllAiApplyActivities(actor, null, view)).resolves.toMatchObject({ resetCount: 0, failedCount: 0 });
      }
      expect(await snapshot()).toEqual(before);
    });

    it("staff recovery never sees it as a current AI block", async () => {
      if (name.includes("status applied")) return;
      const w = await world();
      const t = await ticket(w, seed);
      await db.client!.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason) VALUES($1,$2,'linkedin_submit_worker_unavailable')", [t.app, actor]);
      const rows = (await db.client!.query(`SELECT b.application_id FROM (${currentAiBlockSql()}) b WHERE b.application_id=$1`, [t.app])).rows;
      expect(rows).toEqual([]);
    });
  });

  it("discovery and claims never return any non-ready or applied ticket, and write nothing", async () => {
    const w = await world();
    for (const { seed } of NOT_ELIGIBLE) await ticket(w, seed);
    const before = await snapshot();
    expect(await discoverReviewedTicket(pollRequest(w), pollBody(w))).toBe(false);
    expect(await poll(w)).toBeNull();
    expect(await dispatchPendingAiReset(pollRequest(w), { profiles: [{ candidateId: w.candidate }], browserSubmissionOrigins: [LINKEDIN] })).toBe(false);
    expect(await recoverPendingAiHandoff()).toBe(false);
    expect(await snapshot()).toEqual(before);
  });

  it("discovery picks up only the ready ticket among every other stage, and only that ticket gets a queue job and event", async () => {
    const w = await world();
    const others: string[] = [];
    for (const { seed } of NOT_ELIGIBLE) others.push((await ticket(w, seed)).app);
    const ready = await ticket(w);
    const othersBefore = (await snapshot());
    expect(await discoverReviewedTicket(pollRequest(w), pollBody(w))).toBe(true);
    const queued = (await db.client!.query("SELECT application_id,status,queue_lane FROM browser_worker_queue_jobs WHERE candidate_id=$1", [w.candidate])).rows;
    expect(queued).toEqual([{ application_id: ready.app, status: "queued", queue_lane: "ai_apply" }]);
    for (const app of others) {
      expect(await count("browser_worker_queue_handoffs", "application_id=$1", [app]), app).toBe(0);
      expect(await count("browser_worker_queue_routing_events", "application_id=$1", [app]), app).toBe(0);
      expect(await count("ai_apply_ticket_events", "application_id=$1", [app]), app).toBe(0);
    }
    expect(await count("ai_apply_ticket_events", "application_id=$1 AND event_type='ticket_routed'", [ready.app])).toBe(1);
    // Applications themselves are untouched, including the ready one.
    expect((await snapshot()).applications).toEqual(othersBefore.applications);
    const claim = await poll(w);
    expect(claim).toMatchObject({ manifest: { applicationId: ready.app, effectiveStage: "ready_for_application" } });
  });

  it.each(NOT_ELIGIBLE)("a queued request is not leased once its ticket is no longer ready or has been applied: $name", async ({ seed }) => {
    const w = await world();
    const t = await ticket(w);
    const routed = await routeAiApplyTicket(t.app, actor, "gate-then-move-" + randomUUID().slice(0, 8));
    expect(routed.status).toBe("queued");
    // The existing workflow moves the ticket back out of the automation's stage, or applies it manually.
    await db.client!.query(`UPDATE applications SET application_stage=$2,ae_stage=$3,status=$4,applied_at=$5,ae_applied_at=$6 WHERE id=$1`,
      [t.app, "applicationStage" in seed ? seed.applicationStage : "ready_for_application", "aeStage" in seed ? seed.aeStage : ("applicationStage" in seed ? seed.applicationStage : "ready_for_application"),
        seed.status ?? "assigned", seed.appliedAt ? new Date().toISOString() : null, seed.aeAppliedAt ? new Date().toISOString() : null]);
    const applicationsBefore = (await snapshot()).applications;
    expect(await poll(w)).toBeNull();
    const job = (await db.client!.query("SELECT status,result FROM browser_worker_queue_jobs WHERE id=$1", [routed.requestId])).rows[0];
    expect(job.status).toBe("failed");
    expect(job.result).toMatchObject({ reason: "application_no_longer_ready" });
    // The claim only retires its own request; the ticket is untouched.
    expect((await snapshot()).applications).toEqual(applicationsBefore);
  });

  it("the review approval path creates no handoff or event for a ticket before ready_for_application", async () => {
    for (const { name, seed } of [...PRE_READY, ...APPLIED].filter(item => !item.name.includes("status applied"))) {
      const w = await world();
      const t = await ticket(w, { ...seed, reviewStatus: "pending" });
      await updateApplication(t.app, { review_status: "approved", reviewed_by_user_id: actor, ae_reviewed_by_user_id: actor, ae_reviewed_at: new Date().toISOString() } as never);
      expect(await count("browser_worker_queue_handoffs", "application_id=$1", [t.app]), name).toBe(0);
      expect(await count("ai_apply_ticket_events", "application_id=$1", [t.app]), name).toBe(0);
    }
    // Control: the same approval at ready_for_application does create the pending handoff and a review_ready event.
    const w = await world();
    const t = await ticket(w, { reviewStatus: "pending" });
    await updateApplication(t.app, { review_status: "approved", reviewed_by_user_id: actor, ae_reviewed_by_user_id: actor, ae_reviewed_at: new Date().toISOString() } as never);
    expect((await db.client!.query("SELECT reason FROM browser_worker_queue_handoffs WHERE application_id=$1", [t.app])).rows).toEqual([{ reason: "review_handoff_pending" }]);
    expect(await count("ai_apply_ticket_events", "application_id=$1 AND event_type='review_ready'", [t.app])).toBe(1);
  });

  describe("email_triaged receipt events are scoped to applications that have an ai_apply queue job", () => {
    // The scoping query lives inside triageStoredMessage (gmailSyncService.ts). Run that exact statement.
    async function scopingQuery() {
      const source = await readFile("src/server/services/gmailSyncService.ts", "utf8");
      const match = source.match(/const matched = await queryOne<\{ id: string \}>\(\s*(?:\/\/[^\n]*\n\s*)*`(SELECT a\.id::text AS id FROM applications a[\s\S]*?LIMIT 1)`/);
      expect(match, "could not locate the email_triaged scoping query").toBeTruthy();
      return match![1];
    }

    it("matches an application with an ai_apply queue job and nothing else", async () => {
      const text = await scopingQuery();
      const w = await world();
      const withJob = await ticket(w);
      const withoutJob = await ticket(w);
      const manualLaneOnly = await ticket(w);
      const preReady = await ticket(w, PRE_READY[1].seed);
      expect((await routeAiApplyTicket(withJob.app, actor, "gate-email")).status).toBe("queued");
      await db.client!.query(`INSERT INTO browser_worker_queue_jobs(application_id,candidate_id,job_id,worker_id,requested_by,idempotency_key,queue_lane,
          job_url,expected_dialog_heading,job_version,resume_revision,export_id,resume_version_id,content_sha256,byte_length)
        SELECT $1,$2,a.job_id,$3,$4,$5,'manual','https://www.linkedin.com/jobs/view/1/','h',repeat('a',64),repeat('b',64),x.id,x.resume_version_id,x.content_sha256,x.file_size_bytes
        FROM applications a JOIN application_resume_exports x ON x.application_id=a.id WHERE a.id=$1`, [manualLaneOnly.app, w.candidate, w.workerId, actor, "manual-lane-" + manualLaneOnly.app]);
      const run = async (app: string) => (await db.client!.query(text, [app, w.candidate])).rows;
      expect(await run(withJob.app)).toEqual([{ id: withJob.app }]);
      expect(await run(withoutJob.app)).toEqual([]);
      expect(await run(manualLaneOnly.app)).toEqual([]);
      expect(await run(preReady.app)).toEqual([]);
      // Another candidate's application id never matches either.
      expect((await db.client!.query(text, [withJob.app, randomUUID()])).rows).toEqual([]);
    });

    it("no event or outbox row exists for an application without a queue job after the whole pre-ready workflow", async () => {
      const w = await world();
      for (const { seed } of NOT_ELIGIBLE) await ticket(w, seed);
      expect(await count("ai_apply_ticket_events", "event_type='email_triaged' AND candidate_id=$1", [w.candidate])).toBe(0);
      expect(await count("ai_apply_outbox", "event_id IN (SELECT id FROM ai_apply_ticket_events WHERE candidate_id=$1)", [w.candidate])).toBe(0);
    });

    it("emitTicketEvent is idempotent per message and application (one receipt event per binding)", async () => {
      const w = await world();
      const t = await ticket(w);
      await routeAiApplyTicket(t.app, actor, "gate-idem");
      const emit = async () => {
        const client = db.client!;
        const statement = emitTicketEvent({ query: (text: string, values: unknown[]) => ({ text, values }) } as never, {
          applicationId: t.app, candidateId: w.candidate, requestId: "msg-1", stage: "email_triage", eventType: "email_triaged",
          actorType: "system", idempotencyKey: `email_triaged:msg-1:${t.app}`, payload: { classification: "application_confirmation" },
        }) as unknown as Statement;
        await client.query(statement.text, statement.values);
      };
      await emit(); await emit();
      expect(await count("ai_apply_ticket_events", "application_id=$1 AND event_type='email_triaged'", [t.app])).toBe(1);
    });
  });

  describe("destination acceptance (ae-assist suggestions) does not touch a ticket outside Ready for AE Application", () => {
    async function proposal(w: World, seed: Seed) {
      const t = await ticket(w, seed);
      await db.client!.query("UPDATE jobs SET apply_url='https://hiring.cafe/viewjob/abc123',company_website='https://acme.example' WHERE id=$1", [t.job]);
      const run = randomUUID(), suggestion = randomUUID();
      await db.client!.query("INSERT INTO ai_apply_agent_runs(id,automation_id,application_id,candidate_id,mode,prompt_version,outcome) VALUES($1,'ai_apply_destination_resolver',$2,$3,'suggest','v1','ok')", [run, t.app, w.candidate]);
      await db.client!.query(`INSERT INTO ai_apply_agent_suggestions(id,run_id,automation_id,application_id,candidate_id,kind,payload)
        VALUES($1,$2,'ai_apply_destination_resolver',$3,$4,'destination_resolution',$5::jsonb)`,
      [suggestion, run, t.app, w.candidate, JSON.stringify({ resolvedUrl: "https://boards.greenhouse.io/acme/jobs/42", host: "boards.greenhouse.io", atsFamily: "greenhouse" })]);
      return { ...t, suggestion };
    }
    const apply = (suggestionId: string) => applyAiApplyDestinationSuggestionForViewer({ suggestionId, viewerId: actor, canManage: true });

    it("accepts and updates the job only for a ready, unapplied ticket", async () => {
      const w = await world();
      const p = await proposal(w, {});
      expect(await apply(p.suggestion)).toMatchObject({ applicationId: p.app, destinationUrl: "https://boards.greenhouse.io/acme/jobs/42" });
      expect((await db.client!.query("SELECT apply_url FROM jobs WHERE id=$1", [p.job])).rows[0].apply_url).toBe("https://boards.greenhouse.io/acme/jobs/42");
    });

    // Fixed in the release: acceptance re-checks Ready for AE Application and unapplied.
    it.each(NOT_ELIGIBLE)("refuses and leaves the job and suggestion untouched: $name", async ({ seed }) => {
      const w = await world();
      const p = await proposal(w, seed);
      const before = await snapshot();
      const suggestionBefore = (await db.client!.query("SELECT to_jsonb(s)::text AS row FROM ai_apply_agent_suggestions s WHERE id=$1", [p.suggestion])).rows[0].row;
      expect(await apply(p.suggestion)).toBeNull();
      expect(await snapshot()).toEqual(before);
      expect((await db.client!.query("SELECT to_jsonb(s)::text AS row FROM ai_apply_agent_suggestions s WHERE id=$1", [p.suggestion])).rows[0].row).toBe(suggestionBefore);
    });
  });
});
