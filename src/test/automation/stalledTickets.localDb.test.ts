import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/server/services/automationControls", () => ({
  isAutomationEffective: async () => true,
  isAutomationEnabledIgnoringPause: async () => true,
  isAutomationEffectiveCached: () => true,
  isAiApplyPaused: async () => false,
  refreshAutomationSnapshot: async () => undefined,
  dbPilotCandidateIdsCached: () => null,
  dbPilotEnrollmentActiveCached: () => false,
}));
const db = vi.hoisted(() => ({ client: null as Client | null, statements: [] as string[], queue: Promise.resolve() as Promise<unknown> }));
vi.mock("@/server/db/neon", () => {
  // One client, so statements take turns.
  const run = (text: string, values: unknown[]) => {
    db.statements.push(text);
    const next = db.queue.then(() => db.client!.query(text, values));
    db.queue = next.catch(() => undefined);
    return next;
  };
  return {
    query: async (s: string, v: unknown[]) => (await run(s, v)).rows,
    queryOne: async (s: string, v: unknown[]) => (await run(s, v)).rows[0] ?? null,
    execute: run,
    sql: () => { throw new Error("The stopped ticket report must not open a write transaction"); },
  };
});

import { AI_APPLY_MIGRATIONS, readAiApplySchemaPresence } from "@/server/services/aiApplySchemaPresence";
import { listStalledTickets, readStalledSummary, STALLED_PAGE_SIZE } from "@/server/services/stalledTickets";

const url = process.env.AI_APPLY_TICKET_TEST_DB;
describe.skipIf(!url)("stopped tickets and schema presence in PostgreSQL", () => {
  const schema = "stalled_fixture_" + randomUUID().replaceAll("-", "");
  const actor = randomUUID(), worker = randomUUID(), candidate = randomUUID();
  const tickets = { eligible: randomUUID(), noPc: randomUUID(), site: randomUUID(), review: randomUUID(), stopped: randomUUID(), applied: randomUUID() };
  const client = () => db.client!;
  const migrate = async (file: string) => {
    const text = await readFile(`sql/neon_fixes/${file}.sql`, "utf8");
    await client().query(text.replaceAll("public.", `${schema}.`).replaceAll("search_path = public", `search_path = ${schema}`));
  };

  async function ticket(id: string, options: { candidateId?: string; url?: string; applied?: string } = {}) {
    const job = randomUUID(), resume = randomUUID(), target = randomUUID();
    const owner = options.candidateId ?? candidate;
    await client().query("INSERT INTO jobs(id,company,title,apply_url,is_active) VALUES($1,'Test company','Role',$2,true)",
      [job, options.url ?? "https://www.linkedin.com/jobs/view/12345/"]);
    await client().query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,
      ae_reviewed_at,ae_reviewed_by_user_id,tailored_resume_version_id,applied_at)
      VALUES($1,$2,$3,'ready_for_application','ready_for_application','in_progress','approved',now(),$4,$5,$6::timestamptz)`,
      [id, owner, job, actor, resume, options.applied ?? null]);
    await client().query("INSERT INTO target_jobs VALUES($1,$2,$3)", [target, owner, job]);
    await client().query("INSERT INTO application_resume_versions VALUES($1,$2,$3,$4,$5,NULL,'approved')", [resume, owner, id, job, target]);
    await client().query("INSERT INTO application_resume_exports VALUES($1,$2,$3,'created','pdf',$4,60,'r2',null,'fixture.pdf',now(),now())",
      [randomUUID(), id, resume, "c".repeat(64)]);
    return job;
  }
  const run = async (application: string, status: string, reason: string) => client().query(
    `INSERT INTO browser_worker_queue_jobs(application_id,candidate_id,job_id,worker_id,requested_by,idempotency_key,queue_lane,
       job_url,expected_dialog_heading,job_version,resume_revision,export_id,resume_version_id,content_sha256,byte_length,
       status,completed_at,result,result_hash,lease_expires_at,lease_token_hash)
     SELECT a.id,a.candidate_id,a.job_id,$2,$3,'fixture-'||a.id::text,'ai_apply','https://www.linkedin.com/jobs/view/12345/',
       'Apply to Test company',$4,$4,x.id,x.resume_version_id,x.content_sha256,x.file_size_bytes,
       $5,now()-interval '1 day',jsonb_build_object('status',$5::text,'reason',$6::text),$4,NULL,NULL
     FROM applications a JOIN application_resume_exports x ON x.application_id=a.id WHERE a.id=$1`,
    [application, worker, actor, "a".repeat(64), status, reason]);

  beforeAll(async () => {
    if (!url || new URL(url).hostname !== "127.0.0.1") throw new Error("Use a disposable loopback PostgreSQL database");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true"); vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ROLLOUT", "all");
    vi.stubEnv("AI_APPLY_SUBMISSION_ENABLED", "true");
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED", "true");
    vi.stubEnv("AI_APPLY_LINKEDIN_PLATFORM_AUTHORIZED", "true");
    db.client = new Client({ connectionString: url }); await db.client.connect();
    await client().query(`CREATE SCHEMA ${schema}; SET search_path=${schema};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY,display_name text,role text,role_variant text,is_active boolean DEFAULT true);
      CREATE TABLE candidates(id uuid PRIMARY KEY,status text,pipeline_stage text,name text,email text,phone text,linkedin_url text,github_url text,portfolio_url text,candidate_number bigint,account_email text);
      CREATE TABLE notifications(id uuid PRIMARY KEY,user_id text,type text,title text,body text,link text,entity_type text,entity_id uuid,created_at timestamptz,read_at timestamptz);
      CREATE TABLE jobs(id uuid PRIMARY KEY,company text,title text,apply_url text,source_url text,source text,is_active boolean,posted_at date,location text,job_number bigint,
        company_website text,updated_at timestamptz DEFAULT now());
      CREATE TABLE applications(id uuid PRIMARY KEY,candidate_id uuid,job_id uuid,application_stage text,ae_stage text,status text,
        applied_at timestamptz,ae_applied_at timestamptz,review_status text,ae_reviewed_at timestamptz,ae_reviewed_by_user_id uuid,reviewed_by_user_id uuid,
        ai_workflow_id uuid,tailored_resume_version_id uuid,source_type text,app_number bigint,assigned_to_user_id uuid,assigned_to text);
      CREATE TABLE application_ai_workflows(id uuid PRIMARY KEY,config_snapshot jsonb);
      CREATE TABLE application_resume_versions(id uuid PRIMARY KEY,candidate_id uuid,application_id uuid,job_id uuid,target_job_id uuid,workflow_id uuid,status text);
      CREATE TABLE application_resume_exports(id uuid PRIMARY KEY,application_id uuid,resume_version_id uuid,status text,export_type text,
        content_sha256 text,file_size_bytes int,storage_provider text,storage_url text,file_path text,created_at timestamptz,updated_at timestamptz);
      CREATE TABLE target_jobs(id uuid PRIMARY KEY,candidate_id uuid,job_id uuid);`);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await db.client?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await db.client?.end();
  });

  it("reports missing objects instead of failing when tables are absent", async () => {
    const { migrations } = await readAiApplySchemaPresence();
    expect(migrations).toHaveLength(AI_APPLY_MIGRATIONS.length);
    expect(migrations.filter(m => m.status === "present")).toEqual([]);
    expect(migrations.find(m => m.file === "216_ai_apply_proof_evidence")).toMatchObject({ status: "missing",
      missing: ["column ai_apply_manual_packets.review_proof_id", "function keep_review_evidence"] });
    expect(migrations.find(m => m.file === "186_remove_legacy_queue_result_check")?.status).toBe("missing");
    expect(migrations.find(m => m.file === "173_ai_apply_agents_catalog")?.status).toBe("not_checkable");
  });

  it("still totals what it can when queue tables are absent", async () => {
    await client().query("INSERT INTO applications(id,application_stage,applied_at) VALUES($1,'applied',now()-interval '2 days')", [randomUUID()]);
    const summary = await readStalledSummary();
    expect(summary).toMatchObject({ readyUnapplied: 0, review: null, applied: { last7: 1, last30: 1, aiLast7: null, aiLast30: null } });
    await client().query("DELETE FROM applications");
  });

  it("finds each migration's objects once the real files have run", async () => {
    for (const file of ["013_notification_dedup", "136_candidate_application_facts", "145_browser_worker_queue"]) await migrate(file);
    await client().query("CREATE TABLE audit_logs(id uuid,actor_user_id uuid,action text,entity_type text,entity_id uuid,metadata jsonb)");
    await migrate("146_candidate_wide_application_facts");
    const before = await readAiApplySchemaPresence();
    expect(before.migrations.find(m => m.file === "186_remove_legacy_queue_result_check")?.status).toBe("missing");
    for (const file of ["152_ai_apply_queue_routing", "153_browser_worker_submission_attempts", "154_browser_worker_working_hours",
      "155_browser_worker_employer_receipts", "156_candidate_application_team", "159_job_easy_apply_checks",
      "165_ae_live_browser_handoff", "167_ats_preparation_worker_origins", "169_global_application_answers", "170_parked_browser_handoffs"]) {
      await migrate(file);
    }
    await migrate("160_easy_apply_original_posting_age");
    await client().query(`CREATE TABLE ai_automations(id text PRIMARY KEY,group_label text);
      INSERT INTO ai_automations(id,group_label) VALUES
        ('ai_apply_answer_matcher','AI Apply Agents'),('ai_apply_blocker_triage','AI Apply Agents'),
        ('ai_apply_destination_resolver','AI Apply Agents')`);
    for (const file of ["174_ai_apply_agent_runtime", "175_ai_apply_ticket_timeline_outbox", "180_ai_apply_ticket_event_idempotency",
      "181_ai_apply_answer_match_decisions", "186_remove_legacy_queue_result_check", "189_job_platform_registry", "190_portal_coverage",
      "191_job_application_routes", "192_application_route_queue_binding", "200_worker_ai_apply_concurrency"]) await migrate(file);
    await client().query(`CREATE TABLE application_proofs(id uuid PRIMARY KEY,application_id uuid REFERENCES applications(id),
      file_type text,file_url text,uploaded_by uuid,uploaded_at timestamptz DEFAULT now())`);
    const later = readdirSync("sql/neon_fixes").filter(f => /^2(0[1-9]|1[0-6])_.*\.sql$/.test(f)).sort();
    for (const file of later) await migrate(file.slice(0, -4));
    const { migrations } = await readAiApplySchemaPresence();
    const status = new Map(migrations.map(m => [m.file.slice(0, 3), m.status]));
    for (const id of ["136", "145", "146", "152", "170", "174", "175", "180", "186", "189", "190", "191", "192", "200",
      ...later.map(f => f.slice(0, 3))]) expect(status.get(id), id).toBe("present");
    expect(status.get("199")).toBe("missing");
    expect(status.get("182")).toBe("missing");
  });

  it("groups Ready tickets by the same answer the ticket panel gives, without writing", async () => {
    const other = randomUUID(), third = randomUUID();
    for (const [id, name] of [[candidate, "Synthetic One"], [other, "Synthetic Two"], [third, "Synthetic Three"]]) {
      await client().query("INSERT INTO candidates(id,status,pipeline_stage,name) VALUES($1,'active','applying',$2)", [id, name]);
    }
    await client().query("INSERT INTO profiles(user_id,display_name,role) VALUES($1,'Fixture staff','manager')", [actor]);
    await client().query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,advertised_candidate_ids,
      browser_submission_origins,last_seen_at) VALUES($1,'Test PC',$2,$3,ARRAY[$4::uuid,$5::uuid],ARRAY['https://www.linkedin.com'],now())`,
      [worker, "d".repeat(64), actor, candidate, third]);
    await ticket(tickets.eligible);
    await ticket(tickets.noPc, { candidateId: other });
    await ticket(tickets.site, { url: "https://unsupported.example.org/jobs/1" });
    await ticket(tickets.review, { candidateId: third });
    await ticket(tickets.stopped, { candidateId: third });
    await ticket(tickets.applied, { applied: new Date(Date.now() - 20 * 86_400_000).toISOString() });
    await run(tickets.review, "prepared", "final_review_ready");
    await run(tickets.stopped, "needs_human", "captcha_required");
    await run(tickets.applied, "needs_human", "submission_provider_unavailable");

    await client().query("BEGIN READ ONLY");
    try {
      const page = await listStalledTickets(null);
      expect(page.nextCursor).toBeNull();
      const stop = Object.fromEntries(page.tickets.map(t => [t.id, t.stop]));
      expect(stop).toEqual({
        [tickets.eligible]: "waiting_for_worker",
        [tickets.noPc]: "linkedin_submit_worker_unavailable",
        [tickets.site]: "unsupported_platform",
        [tickets.review]: "run_review_reached",
        [tickets.stopped]: "run:captcha_required",
      });
      expect(page.tickets.find(t => t.id === tickets.site)).toMatchObject({ host: "unsupported.example.org",
        candidate: "Synthetic One", company: "Test company", alsoFailing: ["Site policy"] });
      expect(await readStalledSummary()).toMatchObject({ aiApplyEnabled: true, paused: false, readyUnapplied: 5,
        review: { last7: 2, last30: 2 }, applied: { last7: 0, last30: 1, aiLast7: 0, aiLast30: 1 } });

      vi.stubEnv("AI_APPLY_ROLLOUT", "off");
      const off = await listStalledTickets(null);
      expect(off.tickets.find(t => t.id === tickets.eligible)).toMatchObject({ stop: "pilot_not_enrolled",
        alsoFailing: ["Automatic enrollment"] });
      expect(off.tickets.find(t => t.id === tickets.review)?.stop).toBe("run_review_reached");
      vi.stubEnv("AI_APPLY_ROLLOUT", "all");
      vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "false");
      expect(new Set((await listStalledTickets(null)).tickets.map(t => t.stop))).toEqual(new Set(["ai_apply_off"]));
    } finally {
      vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
      vi.stubEnv("AI_APPLY_ROLLOUT", "all");
      await client().query("ROLLBACK");
    }
  });

  it("pages through every Ready ticket once", async () => {
    await client().query(`INSERT INTO applications(id,application_stage,status)
      SELECT gen_random_uuid(),'ready_for_application','in_progress' FROM generate_series(1,$1)`, [STALLED_PAGE_SIZE]);
    const first = await listStalledTickets(null);
    const second = await listStalledTickets(first.nextCursor);
    expect(first.tickets).toHaveLength(STALLED_PAGE_SIZE);
    expect(second.tickets).toHaveLength(5);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.tickets, ...second.tickets].map(t => t.id)).size).toBe(STALLED_PAGE_SIZE + 5);
  });

  it("marks tickets it cannot check instead of failing the page", async () => {
    await client().query("DROP TABLE browser_worker_queue_handoffs CASCADE");
    const page = await listStalledTickets(null);
    expect(new Set(page.tickets.map(t => t.stop))).toEqual(new Set(["check_failed"]));
  });
});
