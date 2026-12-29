import { randomUUID, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("@/server/services/automationControls", () => ({
  isAutomationEffective: async () => true, isAutomationEnabledIgnoringPause: async () => true,
  isAutomationEffectiveCached: () => true, isAiApplyPaused: vi.fn(async () => false),
  refreshAutomationSnapshot: async () => undefined, dbPilotCandidateIdsCached: () => null,
  dbPilotEnrollmentActiveCached: () => false,
}));
import { POST as publicClaim } from "@/app/api/browser-worker/v3/claims/route";
import { POST as publicAvailability } from "@/app/api/browser-worker/v3/availability/route";
import { POST as publicReviewLoss } from "@/app/api/browser-worker/v3/jobs/[id]/review-draft-loss/route";
import { POST as publicReviewSubmitted } from "@/app/api/browser-worker/v3/jobs/[id]/review-submitted/route";
import { POST as publicReviewInventory } from "@/app/api/browser-worker/v3/review-inventory/route";
import { POST as publicFreefallShadow } from "@/app/api/browser-worker/v3/jobs/[id]/freefall-shadow/route";
import { freefallShadowPolicy, readFreefallShadowAudit } from "@/server/services/freefallShadowService";
import { POST as publicFreefallRecovery } from "@/app/api/browser-worker/v3/jobs/[id]/freefall-recovery/route";
import { readFreefallRecoveryAudit } from "@/server/services/freefallRecoveryService";
import { claimBrowserQueueJob, enqueueBrowserQueueJob, getBrowserQueueFacts, recordBrowserQueueResult, withQueueLease } from "@/server/services/browserWorkerQueueService";
import { isEmployerTermsAuthorizedForTicket } from "@/server/services/employerTermsAuthorization";
import { dispatchPendingAiReset, routeAiApplyTicket } from "@/server/services/aiApplyRoutingService";
import { completeAiApplyHandoff, recoverAnswersForPollingPc } from "@/server/services/aiApplyStaffRecovery";
import { isAiApplyPaused } from "@/server/services/automationControls";
import { POSTING_LIVENESS_ID, releasePostingHold, runPostingLivenessSweep } from "@/server/services/aiApplyAgents/postingLiveness";
import { aiApplyStateJoins, aiRunReasonSql, aiCurrentRunReasonSql } from "@/server/repositories/aiApplyQueueProjection";

type Statement = { text: string; values: unknown[] };
type SelectionHook = (statement: string, rows: Record<string, unknown>[]) => Promise<void>;
const db = vi.hoisted(() => ({ client: null as Client | null, afterSelection: null as SelectionHook | null }));
vi.mock("@/server/db/neon", () => ({
  query: async (s: string, v: unknown[]) => (await db.client!.query(s, v)).rows,
  queryOne: async (s: string, v: unknown[]) => {
    const rows = (await db.client!.query(s, v)).rows;
    await db.afterSelection?.(s, rows);
    return rows[0] ?? null;
  },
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
describe.skipIf(!url)("ATS-only public pickup in PostgreSQL", () => {
  const actor = randomUUID();
  const schema = "ats_only_" + randomUUID().replaceAll("-", "");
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
  type World = { candidate: string; workerId: string; key: string };
  async function world(): Promise<World> {
    const candidate = randomUUID(), workerId = randomUUID();
    const key = "tbwq_" + createHash("sha256").update(randomUUID()).digest("hex");
    await db.client!.query("INSERT INTO candidates(id,status,pipeline_stage,name) VALUES($1,'active','applying','Gate fixture')", [candidate]);
    await db.client!.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,advertised_candidate_ids,browser_submission_origins)
      VALUES($1,'Gate PC',$2,$3,ARRAY[$4::uuid],ARRAY[$5]::text[])`, [workerId, createHash("sha256").update(key).digest("hex"), actor, candidate, LINKEDIN]);
    return { candidate, workerId, key };
  }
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
      CREATE TABLE users(id uuid PRIMARY KEY);
      CREATE TABLE profiles(user_id uuid PRIMARY KEY,display_name text,role text,role_variant text,is_active boolean DEFAULT true);
      CREATE TABLE candidates(id uuid PRIMARY KEY,status text,pipeline_stage text,name text,email text,account_email text,phone text,linkedin_url text,github_url text,portfolio_url text,candidate_number bigint);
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
      CREATE TABLE target_jobs(id uuid PRIMARY KEY,candidate_id uuid,job_id uuid);
      CREATE TABLE application_stage_history(application_id uuid,from_stage text,to_stage text,changed_by_user_id text,
        changed_by_name text,reason text,source text,changed_at timestamptz DEFAULT clock_timestamp());`);
    for (const file of ["013_notification_dedup", "136_candidate_application_facts", "145_browser_worker_queue", "152_ai_apply_queue_routing",
      "153_browser_worker_submission_attempts", "154_browser_worker_working_hours", "155_browser_worker_employer_receipts", "165_ae_live_browser_handoff",
      "167_ats_preparation_worker_origins", "156_candidate_application_team", "159_job_easy_apply_checks", "169_global_application_answers",
      "170_parked_browser_handoffs", "200_worker_ai_apply_concurrency", "201_lab_worker_controls"]) {
      await db.client.query(await readFile("sql/neon_fixes/" + file + ".sql", "utf8"));
    }
    const originalAgeMigration = await readFile("sql/neon_fixes/160_easy_apply_original_posting_age.sql", "utf8");
    await db.client.query(originalAgeMigration.replaceAll("public.job_easy_apply_checks", `${schema}.job_easy_apply_checks`));
    await db.client.query(`CREATE TABLE ai_automations(id text PRIMARY KEY,group_label text);
      INSERT INTO ai_automations(id,group_label) VALUES
        ('ai_apply_answer_matcher','AI Apply Agents'),('ai_apply_blocker_triage','AI Apply Agents'),
        ('ai_apply_destination_resolver','AI Apply Agents'),('ai_apply_receipt_matcher','AI Apply Agents')`);
    for (const file of ["174_ai_apply_agent_runtime", "175_ai_apply_ticket_timeline_outbox", "180_ai_apply_ticket_event_idempotency", "181_ai_apply_answer_match_decisions",
      "189_job_platform_registry", "190_portal_coverage", "194_playbook_bot_account_policy", "195_candidate_employer_terms_authorization"]) {
      await db.client.query(await readFile("sql/neon_fixes/" + file + ".sql", "utf8"));
    }
    await db.client.query("INSERT INTO users(id) VALUES($1)", [actor]);
    await db.client.query("INSERT INTO profiles(user_id,display_name,role,is_active) VALUES($1,'Gate staff','manager',true)", [actor]);
  });
  afterAll(async () => {
    try { if (db.client) await db.client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
    finally { await db.client?.end(); vi.unstubAllEnvs(); }
  });

  describe("explicit ATS-only pickup", () => {
    const LEVER = "https://jobs.lever.co";
    const EMPLOYER = "https://careers.example.com";
    const employerPolicy = { origin: EMPLOYER, receiptUrl: EMPLOYER + "/receipt", submitLabel: "Submit application",
      confirmationHeading: "Application received", referenceLabel: "Reference", postingLinkLabel: "Posting" };
    const input = (w: World, extra: Record<string, unknown> = {}) => ({
      profiles: [{ candidateId: w.candidate, profileRef: w.candidate, profileVersion: "gate-profile" }],
      browserSubmissionOrigins: [LINKEDIN, EMPLOYER], atsPreparationOrigins: [LEVER], atsPreparationOnly: true, ...extra,
    });
    const post = (w: World, body: ReturnType<typeof input> & { timeZone?: string; acceptingClaims?: boolean; nextOpenAt?: string | null } = input(w)) => new Request("http://127.0.0.1/api/browser-worker/v3/claims", {
      method: "POST", headers: { Authorization: "Bearer " + w.key, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    async function scope(w: World, run: () => Promise<void>, portalPlaybooks = false) {
      const values = {
        AI_APPLY_ATS_PREPARATION_ENABLED: "true",
        AI_APPLY_ATS_PREPARATION_SITES: JSON.stringify([{ origin: LEVER, portal: "lever" }]),
        AI_APPLY_BROWSER_SUBMIT_SITES: JSON.stringify([employerPolicy]),
        AI_APPLY_PORTAL_PLAYBOOKS_ENABLED: portalPlaybooks ? "true" : "false",
      };
      const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
      try {
        for (const [key, value] of Object.entries(values)) process.env[key] = value;
        await db.client!.query("UPDATE browser_worker_queue_workers SET ats_preparation_origins=ARRAY[$2]::text[],browser_submission_origins=ARRAY[$3,$4]::text[] WHERE id=$1", [w.workerId, LEVER, LINKEDIN, EMPLOYER]);
        await run();
      } finally {
        for (const [key, value] of Object.entries(previous)) {
          if (value === undefined) delete process.env[key]; else process.env[key] = value;
        }
      }
    }
    async function managedPortal(w: World, origin: string, routePrefix: string, status: "pending" | "approved", accountPolicy: "human_only" | "bot_account_v1" = "human_only",
      behaviors: string[] = ["lever_apply_v1"]) {
      const profileId = randomUUID(), playbookId = randomUUID(), captureId = randomUUID();
      const profileKey = "fixture-" + randomUUID().replaceAll("-", "").slice(0, 24);
      const fingerprint = "a".repeat(64);
      await db.client!.query(`INSERT INTO portal_profiles(id,profile_key,origin,route_prefix,status,owner_label,created_by)
        VALUES($1,$2,$3,$4,$5,'Fixture Portal Ops',$6)`, [profileId, profileKey, origin, routePrefix, status, actor]);
      if (status === "approved") {
        await db.client!.query(`INSERT INTO portal_step_fingerprint_captures(id,capture_key,source,origin,route_prefix,worker_version,
          step_form_fingerprints,status,submitted_by,reviewed_by,reviewed_at)
          VALUES($1,$2,'synthetic_sandbox',$3,$4,'0.0.1',ARRAY[$5]::text[],'approved',$6,$6,now())`,
        [captureId, "synthetic-" + randomUUID(), origin, routePrefix, fingerprint, actor]);
        await db.client!.query(`INSERT INTO portal_playbook_versions(id,profile_id,version,status,behaviors,step_form_fingerprints,
          capture_id,change_summary,created_by,approved_by,approved_at,account_policy)
          VALUES($1,$2,1,'approved',$7::text[],ARRAY[$3]::text[],$4,'Fixture approved behavior',$5,$5,now(),$6)`,
        [playbookId, profileId, fingerprint, captureId, actor, accountPolicy, behaviors]);
        await db.client!.query("UPDATE portal_profiles SET status='approved',active_playbook_version=1,approved_by=$2,approved_at=now() WHERE id=$1", [profileId, actor]);
      }
      return { profileId, profileKey, playbookId, fingerprint };
    }
    // Seed old queue snapshots directly from the real manual enqueue. No portal is contacted.
    // Reinsert instead of updating immutable bindings, keeping the real trigger enabled.
    async function oldQueue(w: World, t: Awaited<ReturnType<typeof ticket>>, patch: Record<string, unknown>) {
      const queued = await enqueueBrowserQueueJob({ applicationId: t.app, workerId: w.workerId }, actor, "scope:" + randomUUID());
      const row = (await db.client!.query("SELECT to_jsonb(q) AS row FROM browser_worker_queue_jobs q WHERE id=$1", [queued.job.requestId])).rows[0].row;
      await db.client!.query("DELETE FROM browser_worker_queue_jobs WHERE id=$1", [queued.job.requestId]);
      await db.client!.query("INSERT INTO browser_worker_queue_jobs SELECT (jsonb_populate_record(NULL::browser_worker_queue_jobs,$1::jsonb)).*", [JSON.stringify({ ...row, ...patch })]);
      return queued.job.requestId;
    }
    async function clean(ids: string[], run: () => Promise<void>) {
      try { await run(); } finally {
        db.afterSelection = null;
        await db.client!.query("DELETE FROM browser_worker_queue_handoffs WHERE application_id=ANY($1::uuid[])", [ids]);
        await db.client!.query("DELETE FROM browser_worker_queue_routing_events WHERE application_id=ANY($1::uuid[])", [ids]);
        await db.client!.query("DELETE FROM browser_worker_queue_jobs WHERE application_id=ANY($1::uuid[])", [ids]);
      }
    }

    const GREENHOUSE="https://boards.greenhouse.io";
    const WORKDAY="https://example.wd5.myworkdayjobs.com";
    const shadowPolicy=(w:World,tickets:string[],patch:Record<string,unknown>={})=>({schema:1,mode:"shadow",model:"freefall-local-text-v1",
      workerId:w.workerId,validFrom:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+3600000).toISOString(),
      handlers:["greenhouse_school_v1","workday_menu_v1"],scope:{kind:"tickets",applicationIds:tickets},...patch});
    async function shadowScope(w:World, ids:string[], run:()=>Promise<void>, portal:"greenhouse"|"workday"|"lever"="greenhouse") {
      await clean(ids,()=>scope(w,async()=>{
        const origin=portal==="greenhouse"?GREENHOUSE:portal==="workday"?WORKDAY:LEVER;
        const policy=shadowPolicy(w,ids);
        const saved=process.env.AI_APPLY_FREEFALL_SHADOW_POLICY;
        try {
          process.env.AI_APPLY_FREEFALL_SHADOW_POLICY=JSON.stringify(policy);
          process.env.AI_APPLY_ATS_PREPARATION_SITES=JSON.stringify([{origin,portal}]);
          await db.client!.query("UPDATE browser_worker_queue_workers SET ats_preparation_origins=ARRAY[$2]::text[] WHERE id=$1",[w.workerId,origin]);
          await run();
        } finally {
          if(saved===undefined)delete process.env.AI_APPLY_FREEFALL_SHADOW_POLICY;else process.env.AI_APPLY_FREEFALL_SHADOW_POLICY=saved;
        }
      }));
    }
    async function shadowClaim(w:World, t:Awaited<ReturnType<typeof ticket>>, portal:"greenhouse"|"workday"|"lever"="greenhouse",maxConcurrentJobs=1,optIn=true) {
      const url=portal==="greenhouse"?GREENHOUSE+"/fixture/jobs/"+Math.floor(Math.random()*1e8):
        portal==="workday"?WORKDAY+"/en-US/fixture/job/Role_"+randomUUID():LEVER+"/fixture/"+randomUUID();
      const origin=new URL(url).origin;
      await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1",[t.job,url]);
      expect(await routeAiApplyTicket(t.app,actor,"shadow-fixture:"+randomUUID())).toMatchObject({status:"queued"});
      const body=input(w,{browserSubmissionOrigins:[],atsPreparationOrigins:[origin],maxConcurrentJobs});
      const request=post(w,body); if(optIn)request.headers.set("X-TalentOS-Freefall-Shadow","1");
      const response=await publicClaim(request);expect(response.status).toBe(200);
      return response.json();
    }
    function shadowCall(w:World,lease:{requestId:string;leaseToken:string},body:unknown,token=lease.leaseToken){
      return publicFreefallShadow(new Request("http://127.0.0.1/freefall-shadow",{method:"POST",headers:{Authorization:"Bearer "+w.key,
        "X-Browser-Worker-Lease":token,"Content-Type":"application/json"},body:JSON.stringify(body)}),{params:{id:lease.requestId}});
    }
    it("holds a ticket whose posting left the board and releases it when an AE says it is still open", async () => {
      const w = await world(), t = await ticket(w), next = await ticket(w, { applicationStage: "review", aeStage: "review" });
      await clean([t.app, next.app], () => scope(w, async () => {
        vi.stubEnv("AI_APPLY_AGENTS_ENABLED", "true");
        await db.client!.query("INSERT INTO ai_automations(id,group_label) VALUES($1,'AI Apply Agents') ON CONFLICT DO NOTHING", [POSTING_LIVENESS_ID]);
        try {
          await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [t.job, LEVER + "/fixture/" + randomUUID()]);
          expect(await routeAiApplyTicket(t.app, actor, "posting:" + randomUUID())).toMatchObject({ status: "queued" });
          await db.client!.query("ALTER TABLE applications ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now()");
          // Tickets left by earlier tests can be swept too, so look for this one.
          await runPostingLivenessSweep(10, async () => new Response("{}", { status: 404 }));
          expect((await db.client!.query("SELECT kind,status FROM ai_apply_agent_suggestions WHERE application_id=$1", [t.app])).rows).toEqual([{ kind: "posting_closed", status: "proposed" }]);
          const claim = () => publicClaim(post(w, input(w, { browserSubmissionOrigins: [] })));
          expect((await claim()).status).toBe(204);
          const held = async () => (await db.client!.query("SELECT status,result FROM browser_worker_queue_jobs WHERE application_id=$1", [t.app])).rows;
          expect(await held()).toEqual([{ status: "queued", result: null }]);
          // The held row does not keep the PC from finding the candidate's next ticket.
          await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [next.job, LEVER + "/fixture/" + randomUUID()]);
          await db.client!.query("UPDATE applications SET application_stage='ready_for_application',ae_stage='ready_for_application' WHERE id=$1", [next.app]);
          const other = await claim();
          expect(other.status).toBe(200);
          expect((await other.json()).requestId).toBe((await db.client!.query("SELECT id FROM browser_worker_queue_jobs WHERE application_id=$1", [next.app])).rows[0].id);
          await db.client!.query("DELETE FROM browser_worker_queue_jobs WHERE application_id=$1", [next.app]);
          await db.client!.query("UPDATE applications SET applied_at=now() WHERE id=$1", [next.app]);
          // The same link is not checked or raised again within the day.
          expect(await runPostingLivenessSweep(10, async () => new Response("{}", { status: 404 }))).toMatchObject({ checked: 0 });
          const { rows: [finding] } = await db.client!.query("UPDATE ai_apply_agent_suggestions SET status='rejected' WHERE application_id=$1 RETURNING id", [t.app]);
          await db.client!.query("UPDATE browser_worker_queue_jobs SET pickup_after=now()-interval '1 hour' WHERE application_id=$1", [t.app]);
          await releasePostingHold(finding.id);
          expect((await claim()).status).toBe(200);
        } finally {
          await db.client!.query("DELETE FROM ai_automations WHERE id=$1", [POSTING_LIVENESS_ID]);
          vi.stubEnv("AI_APPLY_AGENTS_ENABLED", "false");
        }
      }));
    });
    it.each([[undefined, undefined], ["1", true]])("asks only a worker that says it can for stop records: header %s", async (header, expected) => {
      const w = await world(), t = await ticket(w);
      await clean([t.app], () => scope(w, async () => {
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [t.job, LEVER + "/fixture/" + randomUUID()]);
        expect(await routeAiApplyTicket(t.app, actor, "stops:" + randomUUID())).toMatchObject({ status: "queued" });
        const request = post(w, input(w, { browserSubmissionOrigins: [] }));
        if (header) request.headers.set("X-TalentOS-Stop-Sites", header);
        const response = await publicClaim(request);
        expect(response.status).toBe(200);
        const offer = await response.json();
        expect([offer.stopSites, offer.stopSiteDetail]).toEqual([expected, expected]);
      }));
    });
    it.each([[undefined, false], ["2", true]])("lists remedies only for a worker that asked: header %s", async (header, listed) => {
      const w = await world(), t = await ticket(w);
      await clean([t.app], () => scope(w, async () => {
        await db.client!.query("ALTER TABLE ai_apply_agent_settings ADD COLUMN IF NOT EXISTS max_calls_per_hour int NOT NULL DEFAULT 60");
        await db.client!.query("INSERT INTO ai_automations(id,group_label) VALUES('ai_apply_freefall','AI Apply Agents') ON CONFLICT DO NOTHING");
        await db.client!.query("INSERT INTO ai_apply_agent_settings(automation_id,mode) VALUES('ai_apply_freefall','suggest') ON CONFLICT (automation_id) DO UPDATE SET mode='suggest'");
        try {
          await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [t.job, LEVER + "/fixture/" + randomUUID()]);
          expect(await routeAiApplyTicket(t.app, actor, "remedies:" + randomUUID())).toMatchObject({ status: "queued" });
          const request = post(w, input(w, { browserSubmissionOrigins: [] }));
          if (header) request.headers.set("X-TalentOS-Stuck-Steps", header);
          const response = await publicClaim(request);
          expect(response.status).toBe(200);
          const { stuckSteps } = await response.json();
          expect(stuckSteps).toMatchObject({ mode: "suggest", maxRestarts: 2 });
          expect(Object.keys(stuckSteps).includes("remedies")).toBe(listed);
        } finally {
          await db.client!.query("DELETE FROM ai_automations WHERE id='ai_apply_freefall'");
        }
      }));
    });
    it.each(["greenhouse","workday","lever"] as const)("authorizes a bounded live recovery on %s and prevents duplicate actions",async portal=>{
      const w=await world(),t=await ticket(w);
      await shadowScope(w,[t.app],async()=>{
        const previous=process.env.AI_APPLY_FREEFALL_RECOVERY_POLICY;
        const p={...shadowPolicy(w,[t.app]),mode:"recover",handlers:["form_refresh_v1"]};
        process.env.AI_APPLY_FREEFALL_RECOVERY_POLICY=JSON.stringify(p);
        try {
          const origin=portal==="greenhouse"?GREENHOUSE:portal==="workday"?WORKDAY:LEVER;
          const url=origin+(portal==="greenhouse"?"/fixture/jobs/123456":portal==="workday"?"/en-US/fixture/job/Role_JR123":"/fixture/"+randomUUID());
          await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1",[t.job,url]);
          expect(await routeAiApplyTicket(t.app,actor,"recovery:"+randomUUID())).toMatchObject({status:"queued"});
          const req=post(w,input(w,{browserSubmissionOrigins:[],atsPreparationOrigins:[origin],maxConcurrentJobs:1}));
          req.headers.set("X-TalentOS-Freefall-Recovery","1");
          const res=await publicClaim(req);expect(res.status).toBe(200);
          const lease=await res.json(),g=lease.freefallRecoveryGrant;
          expect(g).toMatchObject({handler:"form_refresh_v1",mode:"recover",candidateId:w.candidate,portal,roundLimit:1});
          const call=(body:object)=>publicFreefallRecovery(new Request("http://127.0.0.1/freefall-recovery",{
            method:"POST",headers:{Authorization:"Bearer "+w.key,"X-Browser-Worker-Lease":lease.leaseToken,"Content-Type":"application/json"},
            body:JSON.stringify({grantId:g.id,...body})}),{params:{id:lease.requestId}});
          const fingerprint="c".repeat(64);
          expect((await call({phase:"authorize",fingerprint})).status).toBe(409);
          expect((await call({phase:"reserve",fingerprint})).status).toBe(200);
          expect((await call({phase:"reserve",fingerprint})).status).toBe(409);
          expect((await call({phase:"record",decision:"ready",elapsedMs:110})).status).toBe(200);
          expect((await call({phase:"authorize",fingerprint:"d".repeat(64)})).status).toBe(409);
          expect((await call({phase:"authorize",fingerprint})).status).toBe(200);
          expect((await call({phase:"authorize",fingerprint})).status).toBe(409);
          delete process.env.AI_APPLY_FREEFALL_RECOVERY_POLICY;
          expect((await call({phase:"outcome",outcome:"verified"})).status).toBe(200);
          expect((await call({phase:"outcome",outcome:"verified"})).status).toBe(200);
          expect((await call({phase:"outcome",outcome:"unchanged"})).status).toBe(409);
          const audit=await readFreefallRecoveryAudit(lease.requestId);
          expect(audit.events.map(e=>e.event)).toEqual(["freefall_recovery_granted","freefall_recovery_reserve","freefall_recovery_record","freefall_recovery_authorize","freefall_recovery_outcome"]);
          expect(JSON.stringify(audit)).not.toContain(fingerprint);
          expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_submission_attempts WHERE application_id=$1",[t.app])).rows[0].n).toBe(0);
        } finally {if(previous===undefined)delete process.env.AI_APPLY_FREEFALL_RECOVERY_POLICY;else process.env.AI_APPLY_FREEFALL_RECOVERY_POLICY=previous;}
      },portal);
    });
    it.each(["greenhouse","workday"] as const)("grants a real text-only shadow reservation on the exact %s preparation lease",async portal=>{
      const w=await world(),other=await world(),t=await ticket(w);
      await shadowScope(w,[t.app],async()=>{
        const lease=await shadowClaim(w,t,portal);
        const grant=lease.freefallShadowGrant;
        expect(grant).toMatchObject({schema:1,requestId:lease.requestId,attempt:lease.attempt,applicationId:t.app,candidateId:w.candidate,
          jobId:t.job,profileVersion:"gate-profile",workerId:w.workerId,portal,handler:portal==="greenhouse"?"greenhouse_school_v1":"workday_menu_v1",
          model:"freefall-local-text-v1",mode:"shadow",roundLimit:1});
        expect(Date.parse(grant.expiresAt)).toBeLessThanOrEqual(Date.parse(lease.leaseExpiresAt));
        const reserve={grantId:grant.id,phase:"reserve"};
        expect((await shadowCall(other,lease,reserve)).status).toBe(409);
        expect((await shadowCall(w,lease,reserve,"tblq_"+"e".repeat(64))).status).toBe(409);
        expect((await shadowCall(w,lease,{...reserve,selector:"never accepted"})).status).toBe(400);
        expect((await shadowCall(w,lease,{...reserve,grantId:randomUUID()})).status).toBe(409);
        const record={grantId:grant.id,phase:"record",observation:"menu_stale",decision:"unknown",elapsedMs:120};
        expect((await shadowCall(w,lease,record)).status).toBe(409);
        const reserved=await shadowCall(w,lease,reserve);expect(reserved.status).toBe(200);
        const receipt=await reserved.json();expect(receipt).toMatchObject({reserved:true,duplicate:false});
        expect(await (await shadowCall(w,lease,reserve)).json()).toEqual({...receipt,duplicate:true});
        expect((await shadowCall(w,lease,{...record,elapsedMs:3001})).status).toBe(400);
        expect((await shadowCall(w,lease,{...record,decision:"click"})).status).toBe(400);
        expect((await shadowCall(w,lease,{...record,pageText:"never accepted"})).status).toBe(400);
        expect(await (await shadowCall(w,lease,record)).json()).toEqual({recorded:true,duplicate:false});
        expect(await (await shadowCall(w,lease,record)).json()).toEqual({recorded:true,duplicate:true});
        expect((await shadowCall(w,lease,{...record,decision:"loading"})).status).toBe(409);
        expect((await shadowCall(w,lease,reserve)).status).toBe(409);
        const events=(await db.client!.query(`SELECT event_type,payload FROM ai_apply_ticket_events WHERE request_id=$1 AND event_type LIKE 'freefall_shadow_%' ORDER BY event_type`,[lease.requestId])).rows;
        expect(events).toHaveLength(3);
        expect(events.find(e=>e.event_type==="freefall_shadow_recorded")?.payload).toEqual({schema:1,model:"freefall-local-text-v1",
          handler:grant.handler,portal,observation:"menu_stale",decision:"unknown",elapsedMs:120});
        expect(JSON.stringify(events)).not.toContain(grant.id);
        expect(JSON.stringify(events)).not.toContain("policyHash");
        expect((await db.client!.query("SELECT count(*)::int AS count FROM browser_worker_submission_attempts WHERE application_id=$1",[t.app])).rows[0].count).toBe(0);
        expect((await db.client!.query("SELECT status FROM browser_worker_queue_jobs WHERE id=$1",[lease.requestId])).rows[0].status).toBe("leased");
        await manualReview(w,lease); // Ordinary preparation still completes independently.
        const audit=await readFreefallShadowAudit(lease.requestId);
        expect(audit).toMatchObject({available:true,observations:[{attempt:lease.attempt,model:"freefall-local-text-v1",portal,
          handler:grant.handler,state:"recorded",observation:"menu_stale",decision:"unknown",elapsedMs:120}]});
        expect(Object.keys(audit.observations[0]).sort()).toEqual(["attempt","portal","handler","model","state","grantedAt","reservedAt","recordedAt","observation","decision","elapsedMs"].sort());
        expect(JSON.stringify(audit)).not.toContain(grant.id);
      },portal);
    });
    it.each(["absent","wrong_ticket","wrong_worker","wrong_handler","expired","two_slots","no_offer","lever","events_off"])("keeps ordinary preparation available with shadow %s",async kind=>{
      const w=await world(),t=await ticket(w);
      await shadowScope(w,[t.app],async()=>{
        const priorEvents=process.env.AI_APPLY_TICKET_EVENTS_ENABLED;
        const p=shadowPolicy(w,[t.app]);
        if(kind==="absent")delete process.env.AI_APPLY_FREEFALL_SHADOW_POLICY;
        if(kind==="wrong_ticket")process.env.AI_APPLY_FREEFALL_SHADOW_POLICY=JSON.stringify({...p,scope:{kind:"tickets",applicationIds:[randomUUID()]}});
        if(kind==="wrong_worker")process.env.AI_APPLY_FREEFALL_SHADOW_POLICY=JSON.stringify({...p,workerId:randomUUID()});
        if(kind==="wrong_handler")process.env.AI_APPLY_FREEFALL_SHADOW_POLICY=JSON.stringify({...p,handlers:["workday_menu_v1"]});
        if(kind==="expired")process.env.AI_APPLY_FREEFALL_SHADOW_POLICY=JSON.stringify({...p,expiresAt:p.validFrom});
        if(kind==="events_off")process.env.AI_APPLY_TICKET_EVENTS_ENABLED="false";
        try {
          const lease=await shadowClaim(w,t,kind==="lever"?"lever":"greenhouse",kind==="two_slots"?2:1,kind!=="no_offer");
          expect(lease.freefallShadowGrant).toBeUndefined();
          expect((await db.client!.query("SELECT count(*)::int AS count FROM ai_apply_ticket_events WHERE request_id=$1 AND event_type LIKE 'freefall_shadow_%'",[lease.requestId])).rows[0].count).toBe(0);
        }finally{if(priorEvents===undefined)delete process.env.AI_APPLY_TICKET_EVENTS_ENABLED;else process.env.AI_APPLY_TICKET_EVENTS_ENABLED=priorEvents;}
      },kind==="lever"?"lever":"greenhouse");
    });
    it.each(["paused","policy_removed","applied","pdf_changed"])("rechecks the live shadow reservation when %s",async kind=>{
      const w=await world(),t=await ticket(w);
      await shadowScope(w,[t.app],async()=>{
        const lease=await shadowClaim(w,t);
        expect(lease.freefallShadowGrant).toBeTruthy();
        if(kind==="paused")vi.mocked(isAiApplyPaused).mockResolvedValueOnce(true);
        if(kind==="policy_removed")delete process.env.AI_APPLY_FREEFALL_SHADOW_POLICY;
        if(kind==="applied")await db.client!.query("UPDATE applications SET applied_at=now() WHERE id=$1",[t.app]);
        if(kind==="pdf_changed")await db.client!.query("UPDATE application_resume_exports SET content_sha256=repeat('d',64) WHERE application_id=$1",[t.app]);
        expect((await shadowCall(w,lease,{grantId:lease.freefallShadowGrant.id,phase:"reserve"})).status).toBe(409);
        expect((await db.client!.query("SELECT count(*)::int AS count FROM ai_apply_ticket_events WHERE request_id=$1 AND event_type LIKE 'freefall_shadow_%'",[lease.requestId])).rows[0].count).toBe(1);
      });
    });
    it("supports a reviewed future candidate scope and preserves the coded audit after policy removal",async()=>{
      const w=await world(),t=await ticket(w);
      await shadowScope(w,[t.app],async()=>{
        process.env.AI_APPLY_FREEFALL_SHADOW_POLICY=JSON.stringify(shadowPolicy(w,[t.app],{scope:{kind:"eligible_candidates",candidateIds:[w.candidate]}}));
        const lease=await shadowClaim(w,t);
        const grant=lease.freefallShadowGrant;expect(grant).toBeTruthy();
        expect((await shadowCall(w,lease,{grantId:grant.id,phase:"reserve"})).status).toBe(200);
        delete process.env.AI_APPLY_FREEFALL_SHADOW_POLICY;
        const outcome=await shadowCall(w,lease,{grantId:grant.id,phase:"record",observation:"control_baseline",decision:"paused",elapsedMs:0});
        expect(await outcome.json()).toEqual({recorded:true,duplicate:false});
        expect(await readFreefallShadowAudit(lease.requestId)).toMatchObject({available:true,observations:[{state:"recorded",decision:"paused"}]});
        expect((await shadowCall(w,lease,{grantId:grant.id,phase:"reserve"})).status).toBe(409);
      });
    });
    it("parses only a bounded, explicitly authorized shadow policy",async()=>{
      const w=await world();const ids=[randomUUID(),randomUUID(),randomUUID()];const p=shadowPolicy(w,ids);
      expect(freefallShadowPolicy(JSON.stringify(p))).toEqual(p);
      expect(freefallShadowPolicy(JSON.stringify({...p,mode:"recover"}))).toBeNull();
      expect(freefallShadowPolicy(JSON.stringify({...p,scope:{kind:"tickets",applicationIds:[...ids,randomUUID()]}}))).toBeNull();
      expect(freefallShadowPolicy(JSON.stringify({...p,expiresAt:new Date(Date.now()+2*24*3600000).toISOString()}))).toBeNull();
      expect(freefallShadowPolicy(JSON.stringify({...p,scope:{kind:"eligible_candidates",candidateIds:[w.candidate]}}))).toBeTruthy();
      expect(freefallShadowPolicy(JSON.stringify({...p,scope:{kind:"all"}}))).toBeNull();
    });
    it("records the opted-in worker capability during availability and clears it when omitted", async () => {
      const w = await world();
      await scope(w, async () => {
        const availability = (extra: Record<string, unknown> = {}) => new Request("http://127.0.0.1/api/browser-worker/v3/availability", {
          method: "POST", headers: { Authorization: "Bearer " + w.key, "Content-Type": "application/json" },
          body: JSON.stringify({ ...input(w), timeZone: "UTC", acceptingClaims: true, nextOpenAt: null, ...extra }),
        });
        expect((await publicAvailability(availability({ portalPlaybookSupport: 1 }))).status).toBe(204);
        expect((await db.client!.query("SELECT portal_playbook_support FROM browser_worker_queue_workers WHERE id=$1", [w.workerId])).rows[0])
          .toMatchObject({ portal_playbook_support: true });
        expect((await publicAvailability(availability())).status).toBe(204);
        expect((await db.client!.query("SELECT portal_playbook_support FROM browser_worker_queue_workers WHERE id=$1", [w.workerId])).rows[0])
          .toMatchObject({ portal_playbook_support: false });
      }, true);
    });
    it("pins an approved exact route for a capable worker and rechecks revocation on resource lease", async () => {
      const w = await world(), t = await ticket(w), routePrefix = `/fixture-${randomUUID().replaceAll("-", "")}`,
        posting = `${LEVER}${routePrefix}/${randomUUID()}`;
      await clean([t.app], () => scope(w, async () => {
        const enrolled = await managedPortal(w, LEVER, routePrefix, "approved");
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [t.job, posting]);
        expect(await routeAiApplyTicket(t.app, actor, "portal-approved:" + randomUUID())).toMatchObject({ status: "queued" });
        const queueId = (await db.client!.query("SELECT id FROM browser_worker_queue_jobs WHERE application_id=$1", [t.app])).rows[0].id as string;
        const optedIn = input(w, { portalPlaybookSupport: 1 });
        expect((await publicAvailability(post(w, { ...optedIn, timeZone: "UTC", acceptingClaims: true, nextOpenAt: null }))).status).toBe(204);
        expect((await db.client!.query("SELECT portal_playbook_support FROM browser_worker_queue_workers WHERE id=$1", [w.workerId])).rows[0])
          .toMatchObject({ portal_playbook_support: true });
        const claim = await claimBrowserQueueJob(post(w, optedIn), optedIn);
        expect(claim).toBeTruthy();
        expect(claim).toMatchObject({ portalProfile: { profileKey: enrolled.profileKey, playbookVersion: 1,
          routePrefix, behaviors: ["lever_apply_v1"], stepFormFingerprints: [enrolled.fingerprint], accountPolicy: "human_only" },
          playbookRequired: true });
        const pinned = (await db.client!.query("SELECT portal_profile_id,portal_playbook_id,portal_playbook_version,portal_playbook_required FROM browser_worker_queue_jobs WHERE id=$1", [queueId])).rows[0];
        expect(pinned).toMatchObject({ portal_profile_id: enrolled.profileId, portal_playbook_id: enrolled.playbookId,
          portal_playbook_version: 1, portal_playbook_required: true });
        await db.client!.query(`UPDATE browser_worker_queue_jobs SET status='queued',lease_token_hash=NULL,lease_expires_at=NULL
          WHERE id=$1`, [queueId]);
        const retry = await claimBrowserQueueJob(post(w, input(w, { portalPlaybookSupport: 1 })), input(w, { portalPlaybookSupport: 1 }));
        expect(retry).toBeTruthy();
        expect(retry).toMatchObject({ portalProfile: { profileKey: enrolled.profileKey, playbookId: enrolled.playbookId, playbookVersion: 1 }, playbookRequired: true });
        await db.client!.query("UPDATE portal_playbook_versions SET status='retired' WHERE id=$1", [enrolled.playbookId]);
        const request = new Request("http://127.0.0.1/api/browser-worker/v3/artifact", { headers: {
          Authorization: "Bearer " + w.key, "X-Browser-Worker-Lease": retry!.leaseToken,
        } });
        await expect(withQueueLease(request, retry!.requestId, async () => true)).rejects.toMatchObject({ status: 409 });
      }, true));
    });

    it("carries accountPolicy bot_account_v1 on the claim of an approved bot playbook", async () => {
      const w = await world(), t = await ticket(w), routePrefix = `/fixture-${randomUUID().replaceAll("-", "")}`,
        posting = `${LEVER}${routePrefix}/${randomUUID()}`;
      await clean([t.app], () => scope(w, async () => {
        const enrolled = await managedPortal(w, LEVER, routePrefix, "approved", "bot_account_v1");
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [t.job, posting]);
        expect(await routeAiApplyTicket(t.app, actor, "portal-bot-policy:" + randomUUID())).toMatchObject({ status: "queued" });
        const optedIn = input(w, { portalPlaybookSupport: 1 });
        const claim = await claimBrowserQueueJob(post(w, optedIn), optedIn);
        expect(claim).toBeTruthy();
        expect(claim).toMatchObject({ portalProfile: { profileKey: enrolled.profileKey, playbookVersion: 1, accountPolicy: "bot_account_v1" }, playbookRequired: true });
      }, true));
    });
    const embeddedCases=["formlabs","lucid","unmanaged","unmanaged-old-worker","unmanaged-disabled","generic","pending","mismatch","bot","wrong-employer","unsupported-worker"];
    it.each(embeddedCases)(
      "keeps the embedded public route bound to explicit reviewed behavior: %s", async kind=>{
      const w=await world(), t=await ticket(w);
      const id=String(123450+embeddedCases.indexOf(kind));
      const origin=kind==="lucid"?"https://lucidmotors.com":kind==="wrong-employer"?"https://careers.formlabs.net":"https://careers.formlabs.com";
      const prefix=kind==="lucid"?`/careers/search/${id}`:`/job/${id}/apply`;
      const posting=origin+prefix+(kind==="lucid"?"":"/")+`?gh_jid=${kind==="mismatch"?id+"1":id}`;
      const embedded=["generic_form_inspect_v1","greenhouse_embedded_apply_v1"];
      await clean([t.app],()=>scope(w,async()=>{
        const previous=process.env.AI_APPLY_PUBLIC_HTTPS_PREPARATION;
        process.env.AI_APPLY_PUBLIC_HTTPS_PREPARATION="true";
        try {
          await db.client!.query(`UPDATE browser_worker_queue_workers SET ats_preparation_origins=ARRAY['public-https']::text[] WHERE id=$1`,[w.workerId]);
          if(!kind.startsWith("unmanaged"))await managedPortal(w,origin,prefix,kind==="pending"?"pending":"approved",kind==="bot"?"bot_account_v1":"human_only",
            kind==="generic"?["generic_form_inspect_v1"]:embedded);
          await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1",[t.job,posting]);
          const routed=await routeAiApplyTicket(t.app,actor,"embedded-profile:"+randomUUID());
          expect(routed).toMatchObject({status:"queued"});
          const optedIn=input(w,{atsPreparationOrigins:["public-https"],...(!["unsupported-worker","unmanaged-old-worker"].includes(kind)?{portalPlaybookSupport:1}:{})});
          const claim=await claimBrowserQueueJob(post(w,optedIn),optedIn);
          if (["formlabs","lucid","generic"].includes(kind)||kind.startsWith("unmanaged")) {
            expect(claim).toMatchObject({browserPolicy:{kind:"ats_preparation",portal:"public",jobUrl:posting}});
            if(kind.startsWith("unmanaged"))expect(claim?.portalProfile).toBeUndefined();
            else expect(claim).toMatchObject({playbookRequired:true,portalProfile:{behaviors:kind==="generic"?["generic_form_inspect_v1"]:embedded,
              accountPolicy:"human_only",stepFormFingerprints:["a".repeat(64)]}});
            expect(claim?.embeddedGreenhouseDiscoverySupport).toBe(["formlabs","lucid","unmanaged"].includes(kind)?true:undefined);
            if(kind==="unmanaged-disabled")expect(claim?.portalCaseReporting).toBe(false);
          } else {
            expect(claim).toBeNull();
            const result=(await db.client!.query("SELECT status,result FROM browser_worker_queue_jobs WHERE application_id=$1",[t.app])).rows[0];
            expect(result).toMatchObject({status:"needs_human",result:{reason:kind==="pending"?"portal_profile_not_approved":kind==="bot"?"portal_playbook_account_policy_unsupported":
              kind==="unsupported-worker"?"portal_playbook_required":"portal_playbook_behavior_unsupported"}});
          }
        } finally {
          if(previous===undefined)delete process.env.AI_APPLY_PUBLIC_HTTPS_PREPARATION;
          else process.env.AI_APPLY_PUBLIC_HTTPS_PREPARATION=previous;
        }
      },kind!=="unmanaged-disabled"));
    });
    describe("approval delivery and employer terms authorization in worker facts", () => {
      const FLAG = "AI_APPLY_BOT_TERMS_ACCEPTANCE_ENABLED";
      async function leasedFacts(w: World, flag: string | undefined, setup: (candidate: string) => Promise<void>) {
        const t = await ticket(w);
        let result: Record<string, unknown> | undefined;
        await clean([t.app], () => scope(w, async () => {
          await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [t.job, LEVER + "/fixture/" + randomUUID()]);
          expect(await routeAiApplyTicket(t.app, actor, "terms:" + randomUUID())).toMatchObject({ status: "queued" });
          const claim = await claimBrowserQueueJob(post(w), input(w));
          expect(claim).toBeTruthy();
          await setup(w.candidate);
          const previous = process.env[FLAG];
          if (flag === undefined) delete process.env[FLAG]; else process.env[FLAG] = flag;
          try {
            result = await getBrowserQueueFacts(new Request("http://127.0.0.1/api/browser-worker/v3/jobs/" + claim!.requestId + "/facts", {
              headers: { Authorization: "Bearer " + w.key, "X-Browser-Worker-Lease": claim!.leaseToken } }), claim!.requestId) as Record<string, unknown>;
          } finally { if (previous === undefined) delete process.env[FLAG]; else process.env[FLAG] = previous; }
        }));
        return result!;
      }
      const authorize = (candidate: string) => db.client!.query(`INSERT INTO candidate_employer_terms_authorizations(candidate_id,authorized,authorization_version,authorized_by)
        VALUES($1,true,'employer-terms-v1',$2) ON CONFLICT (candidate_id) DO UPDATE SET authorized=true,revoked_at=NULL`, [candidate, actor]);

      it.each([["true", true], [undefined, false], ["false", false]] as const)(
        "grants Workday account automation on the leased tenant only when the server switch is %j", async (flag, granted) => {
          const w = await world(), t = await ticket(w);
          const origin = "https://example.wd5.myworkdayjobs.com";
          await clean([t.app], () => scope(w, async () => {
            const names = ["ACCOUNT_RECOVERY_ENABLED", "AI_APPLY_WORKDAY_ACCOUNTS_ENABLED"] as const;
            const previous = names.map(name => process.env[name]);
            process.env.ACCOUNT_RECOVERY_ENABLED = "true";
            if (flag === undefined) delete process.env.AI_APPLY_WORKDAY_ACCOUNTS_ENABLED;
            else process.env.AI_APPLY_WORKDAY_ACCOUNTS_ENABLED = flag;
            try {
              process.env.AI_APPLY_ATS_PREPARATION_SITES = JSON.stringify([{ origin, portal: "workday" }]);
              await db.client!.query("UPDATE browser_worker_queue_workers SET ats_preparation_origins=ARRAY[$2]::text[] WHERE id=$1", [w.workerId, origin]);
              await db.client!.query("UPDATE candidates SET account_email='person@candidate.example.test' WHERE id=$1", [w.candidate]);
              await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [t.job, origin + "/en-US/fixture/job/Role_" + randomUUID()]);
              expect(await routeAiApplyTicket(t.app, actor, "workday-account:" + randomUUID())).toMatchObject({ status: "queued" });
              const body = input(w, { browserSubmissionOrigins: [], atsPreparationOrigins: [origin] });
              const claim = await claimBrowserQueueJob(post(w, body), body);
              expect(claim).toBeTruthy();
              const facts = await getBrowserQueueFacts(new Request("http://127.0.0.1/api/browser-worker/v3/jobs/" + claim!.requestId + "/facts", {
                headers: { Authorization: "Bearer " + w.key, "X-Browser-Worker-Lease": claim!.leaseToken } }), claim!.requestId) as Record<string, unknown>;
              expect(facts.accountEmail).toBe("person@candidate.example.test");
              if (granted) expect(facts.workdayAccountAutomation).toBe(true);
              else expect(facts).not.toHaveProperty("workdayAccountAutomation");
              expect(facts).not.toHaveProperty("employerTermsAuthorized");
            } finally {
              names.forEach((name, index) => {
                if (previous[index] === undefined) delete process.env[name]; else process.env[name] = previous[index];
              });
            }
          }));
        });

      it("delivers candidate approvals through the lease and worker parser without splitting names or inferring jurisdiction", async () => {
        const w = await world();
        const question = "Will you now or in the future require sponsorship?";
        const facts = await leasedFacts(w, undefined, async candidate => {
          await db.client!.query("UPDATE candidates SET phone=$2 WHERE id=$1", [candidate, "+1 (219) 555-0123"]);
          for (const [label, value, kind] of [
            ["First Name", "Verified", "text"],
            ["Phone", "2195550123", "text"],
            ["Location (City)", "Fixture City", "text"],
            ["Will you now or in the future require sponsorship ?", "No", "option"],
            ["Do you have experience with React?", true, "boolean"],
            ["Do you have experience with React?", "Yes", "option"],
            ["Do you have experience with Vue?", false, "boolean"],
            ["Do you have experience with Vue?", "Yes", "option"],
          ] as const) {
            await db.client!.query(`INSERT INTO candidate_application_facts(candidate_id,section,question,question_key,value_kind,disposition,answer_value,source_kind,source_ref,review_state,created_by_user_id,reviewed_by_user_id,reviewed_at)
              VALUES($1,'Screening',$2,$3,$4,'known',$5::jsonb,'candidate_attested','fixture','approved',$6,$6,clock_timestamp())`,
            [candidate, label, label.toLowerCase(), kind, JSON.stringify(value), actor]);
          }
        });
        const root = process.env.AI_APPLY_WORKER_TEST_ROOT;
        const parsed = root ? createRequire(resolve(root, "package.json"))("./dist/applications/browser-worker-facts").parseFacts(facts) : facts;
        expect(parsed.answers).toMatchObject({ "First Name": "Verified", Location: "Fixture City", [question]: "No",
          "Do you have experience with React?": "Yes" });
        expect(parsed.evidence[question]).toMatchObject({ sourceRef: "candidate_attested:fixture" });
        expect(parsed.answers["Phone number"]).toBe("2195550123");
        expect(parsed.evidence["Phone number"]).toMatchObject({ sourceRef: "candidate_attested:fixture" });
        expect(parsed.answers).not.toHaveProperty("Phone");
        expect(parsed.answers).not.toHaveProperty("Country Code");
        expect(parsed.answers).not.toHaveProperty("Last Name");
        expect(parsed.answers).not.toHaveProperty("Country");
        expect(parsed.blocked).toContainEqual({ question: "Do you have experience with Vue?", reason: "conflict" });
      });
      it.each(["matching", "changed", "missing"])("scopes the approved imported phone proof to a %s profile", async kind => {
        const source = "Candidates Details (1).docx, Word paragraph 340";
        const facts = await leasedFacts(await world(), undefined, async candidate => {
          const current = kind === "matching" ? "+1 (219) 555-0123" : kind === "changed" ? "2195550124" : null;
          await db.client!.query("UPDATE candidates SET phone=$2 WHERE id=$1", [candidate, current]);
          await db.client!.query(`INSERT INTO candidate_application_facts(candidate_id,section,question,question_key,
            value_kind,disposition,answer_value,source_kind,source_ref,review_state,created_by_user_id,reviewed_by_user_id,reviewed_at)
            VALUES($1,'Contact','Phone number','phone number','text','known','"2195550123"','document',$2,'approved',$3,$3,clock_timestamp())`,
          [candidate, source, actor]);
        });
        const proof = (facts.evidence as Record<string, { profilePhoneVerified?: true }>)["Phone number"];
        if (kind === "matching") {
          expect(facts.answers).toMatchObject({ "Phone number": "2195550123" });
          expect(proof).toMatchObject({ sourceRef: "document:" + source, profilePhoneVerified: true });
        } else expect(proof?.profilePhoneVerified).toBeUndefined();
      });
      it("adds employerTermsAuthorized: true only when the switch is on and the candidate is currently authorized", async () => {
        const facts = await leasedFacts(await world(), "true", async candidate => { await authorize(candidate); });
        expect(facts.employerTermsAuthorized).toBe(true);
        expect(facts).toHaveProperty("answers");
        expect(facts).toHaveProperty("evidence");
      });
      it("omits the field after revocation", async () => {
        const facts = await leasedFacts(await world(), "true", async candidate => {
          await authorize(candidate);
          await db.client!.query("UPDATE candidate_employer_terms_authorizations SET authorized=false,revoked_at=now() WHERE candidate_id=$1", [candidate]);
        });
        expect(facts).not.toHaveProperty("employerTermsAuthorized");
      });
      it("omits the field for a candidate who was never authorized", async () => {
        expect(await leasedFacts(await world(), "true", async () => undefined)).not.toHaveProperty("employerTermsAuthorized");
      });
      it.each([undefined, "false", "TRUE", "1", ""])("omits the field when the server switch is %j", async flag => {
        const facts = await leasedFacts(await world(), flag, async candidate => { await authorize(candidate); });
        expect(facts).not.toHaveProperty("employerTermsAuthorized");
      });
      it("never reports authorization for a LinkedIn or Indeed origin, even with the switch on", async () => {
        const w = await world();
        await authorize(w.candidate);
        const previous = process.env[FLAG];
        process.env[FLAG] = "true";
        try {
          const ask = (jobUrl: string, extra: Record<string, string> = {}) => isEmployerTermsAuthorizedForTicket({ candidateId: w.candidate, jobUrl, ...extra });
          expect(await ask(LEVER + "/fixture/1")).toBe(true);
          expect(await ask("https://www.linkedin.com/jobs/view/123456789")).toBe(false);
          expect(await ask("https://www.indeed.com/viewjob?jk=fixture")).toBe(false);
          expect(await ask("https://uk.indeed.com/viewjob?jk=fixture")).toBe(false);
          expect(await ask(LEVER + "/fixture/1", { policyPortal: "linkedin" })).toBe(false);
          expect(await ask(LEVER + "/fixture/1", { policyOrigin: "https://www.linkedin.com" })).toBe(false);
          expect(await ask(LEVER + "/fixture/1", { routeDestinationUrl: "https://www.indeed.com/apply" })).toBe(false);
          expect(await ask("not a url")).toBe(false);
        } finally { if (previous === undefined) delete process.env[FLAG]; else process.env[FLAG] = previous; }
      });
    });

    it("records an unapproved enrolled route as a needs-human case before returning a claim", async () => {
      const w = await world(), t = await ticket(w), routePrefix = `/fixture-${randomUUID().replaceAll("-", "")}`,
        posting = `${LEVER}${routePrefix}/${randomUUID()}`;
      await clean([t.app], () => scope(w, async () => {
        const enrolled = await managedPortal(w, LEVER, routePrefix, "pending");
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [t.job, posting]);
        expect(await routeAiApplyTicket(t.app, actor, "portal-pending:" + randomUUID())).toMatchObject({ status: "queued" });
        const queueId = (await db.client!.query("SELECT id FROM browser_worker_queue_jobs WHERE application_id=$1", [t.app])).rows[0].id as string;
        const held = await claimBrowserQueueJob(post(w, input(w, { portalPlaybookSupport: 1 })), input(w, { portalPlaybookSupport: 1 }));
        expect(held).toBeNull();
        expect((await db.client!.query("SELECT status,result FROM browser_worker_queue_jobs WHERE id=$1", [queueId])).rows[0])
          .toMatchObject({ status: "needs_human", result: { status: "needs_human", reason: "portal_profile_not_approved" } });
        expect((await db.client!.query("SELECT origin,route_prefix,profile_id,profile_key,evidence->>'reasonCode' AS reason FROM portal_discovery_cases WHERE profile_id=$1", [enrolled.profileId])).rows[0])
          .toMatchObject({ origin: LEVER, route_prefix: routePrefix, profile_id: enrolled.profileId, profile_key: enrolled.profileKey, reason: "portal_profile_not_approved" });
      }, true));
    });

    it("holds an approved managed route for an older worker that did not advertise playbook support", async () => {
      const w = await world(), t = await ticket(w), routePrefix = `/fixture-${randomUUID().replaceAll("-", "")}`,
        posting = `${LEVER}${routePrefix}/${randomUUID()}`;
      await clean([t.app], () => scope(w, async () => {
        const enrolled = await managedPortal(w, LEVER, routePrefix, "approved");
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [t.job, posting]);
        expect(await routeAiApplyTicket(t.app, actor, "portal-legacy-worker:" + randomUUID())).toMatchObject({ status: "queued" });
        const queueId = (await db.client!.query("SELECT id FROM browser_worker_queue_jobs WHERE application_id=$1", [t.app])).rows[0].id as string;
        expect(await claimBrowserQueueJob(post(w), input(w))).toBeNull();
        expect((await db.client!.query("SELECT status,result FROM browser_worker_queue_jobs WHERE id=$1", [queueId])).rows[0])
          .toMatchObject({ status: "needs_human", result: { status: "needs_human", reason: "portal_playbook_required" } });
        expect((await db.client!.query("SELECT profile_id,profile_key,evidence->>'reasonCode' AS reason FROM portal_discovery_cases WHERE profile_id=$1", [enrolled.profileId])).rows[0])
          .toMatchObject({ profile_id: enrolled.profileId, profile_key: enrolled.profileKey, reason: "portal_playbook_required" });
      }, true));
    });

    it("keeps an un-enrolled route on legacy dispatch while managed playbooks are enabled", async () => {
      const w = await world(), t = await ticket(w), posting = `${LEVER}/unmanaged/${randomUUID()}`;
      await clean([t.app], () => scope(w, async () => {
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [t.job, posting]);
        expect(await routeAiApplyTicket(t.app, actor, "portal-unmanaged:" + randomUUID())).toMatchObject({ status: "queued" });
        const queueId = (await db.client!.query("SELECT id FROM browser_worker_queue_jobs WHERE application_id=$1", [t.app])).rows[0].id as string;
        const response = await publicClaim(post(w));
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ requestId: queueId, browserPolicy: { kind: "ats_preparation", jobUrl: posting } });
        expect((await db.client!.query("SELECT portal_playbook_required,portal_profile_id FROM browser_worker_queue_jobs WHERE id=$1", [queueId])).rows[0])
          .toMatchObject({ portal_playbook_required: false, portal_profile_id: null });
      }, true));
    });

    const EXCLUDED = [
      { name: "manual NULL-policy", patch: { queue_lane: "manual", browser_policy: null } },
      { name: "legacy AI NULL-policy", patch: { queue_lane: "ai_apply", browser_policy: null } },
      { name: "LinkedIn policy", patch: { queue_lane: "ai_apply", browser_policy: { kind: "linkedin_easy_apply", origin: LINKEDIN, receiptUrl: LINKEDIN + "/jobs/view/123", submitLabel: "Submit application" } } },
      { name: "employer submission policy", patch: { queue_lane: "ai_apply", browser_policy: employerPolicy } },
      { name: "forged Indeed ATS policy", patch: { queue_lane: "ai_apply", browser_policy: { kind: "ats_preparation", origin: "https://www.indeed.com", portal: "lever", jobUrl: "https://www.indeed.com/viewjob?jk=fixture" } } },
      { name: "unadvertised ATS origin", patch: { queue_lane: "ai_apply", browser_policy: { kind: "ats_preparation", origin: "https://jobs.ashbyhq.com", portal: "ashby", jobUrl: "https://jobs.ashbyhq.com/fixture/role" } } },
      { name: "manual lane with ATS policy", patch: { queue_lane: "manual", browser_policy: { kind: "ats_preparation", origin: LEVER, portal: "lever", jobUrl: LEVER + "/fixture/role" } } },
    ];

    it.each(EXCLUDED)("bypasses queued $name without mutation and claims an allowed ATS request", async ({ patch }) => {
      const w = await world(), excluded = await ticket(w), ats = await ticket(w);
      await clean([excluded.app, ats.app], () => scope(w, async () => {
        const id = await oldQueue(w, excluded, patch);
        const posting = LEVER + "/fixture/" + randomUUID();
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [ats.job, posting]);
        expect(await routeAiApplyTicket(ats.app, actor, "scope:" + randomUUID())).toMatchObject({ status: "queued" });
        const before = (await db.client!.query("SELECT to_jsonb(q) AS row FROM browser_worker_queue_jobs q WHERE id=$1", [id])).rows;
        const response = await publicClaim(post(w));
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ manifest: { applicationId: ats.app }, browserPolicy: { kind: "ats_preparation", origin: LEVER, jobUrl: posting } });
        expect((await db.client!.query("SELECT to_jsonb(q) AS row FROM browser_worker_queue_jobs q WHERE id=$1", [id])).rows).toEqual(before);
      }));
    });

    it.each(EXCLUDED)("leaves an expired $name lease untouched and preserves single-lease ownership", async ({ patch }) => {
      const w = await world(), t = await ticket(w);
      await clean([t.app], () => scope(w, async () => {
        await oldQueue(w, t, { ...patch, status: "leased", attempt: 1, profile_version: "gate-profile", lease_token_hash: "d".repeat(64), lease_expires_at: new Date(Date.now() - 60_000).toISOString() });
        const before = await snapshot();
        expect((await publicClaim(post(w))).status).toBe(204);
        expect(await snapshot()).toEqual(before);
      }));
    });

    it.each([undefined, false])("preserves legacy manual pickup with atsPreparationOnly=%s", async value => {
      const w = await world(), t = await ticket(w);
      await clean([t.app], () => scope(w, async () => {
        const id = await oldQueue(w, t, {});
        const response = await publicClaim(post(w, input(w, { atsPreparationOnly: value })));
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ requestId: id, manifest: { applicationId: t.app } });
      }));
    });

    it("does not reset, discover, diagnose or globally reroute excluded tickets during an opted-in poll", async () => {
      const w = await world(), other = await world();
      const reset = await ticket(w), linkedin = await ticket(w), indeed = await ticket(w), employer = await ticket(w), global = await ticket(other);
      await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [indeed.job, "https://www.indeed.com/viewjob?jk=fixture"]);
      await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [employer.job, EMPLOYER + "/fixture/role"]);
      const ids = [reset.app, linkedin.app, indeed.app, employer.app, global.app];
      await clean(ids, () => scope(w, async () => {
        for (const [app, reason] of [[reset.app, "staff_reset_waiting_worker"], [linkedin.app, "review_handoff_pending"], [employer.app, "review_handoff_pending"], [global.app, "review_handoff_pending"]]) {
          await db.client!.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason) VALUES($1,$2,$3)", [app, actor, reason]);
        }
        await db.client!.query("INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason,created_at) SELECT application_id,requested_by,'scope-reset','staff_reset_waiting_worker',created_at FROM browser_worker_queue_handoffs WHERE application_id=$1", [reset.app]);
        const before = await snapshot();
        expect((await publicClaim(post(w))).status).toBe(204);
        expect(await snapshot()).toEqual(before);
      }));
    });

    it.each(["profile", "approved_answer"])("does not resume excluded work from new %s evidence", async reason => {
      const w = await world(), t = await ticket(w);
      await clean([t.app], () => scope(w, async () => {
        const posting = (await db.client!.query("SELECT apply_url FROM jobs WHERE id=$1", [t.job])).rows[0].apply_url.replace(/\/$/, "");
        const policy = { kind: "linkedin_easy_apply", origin: LINKEDIN, receiptUrl: posting, submitLabel: "Submit application" };
        const id = await oldQueue(w, t, { queue_lane: "ai_apply", browser_policy: policy, status: "needs_human", attempt: 1,
          profile_version: "old-profile", completed_at: new Date(Date.now() - 60_000).toISOString(),
          result: { status: "needs_human", reason: reason === "profile" ? "chrome_connection_required" : "missing_required_answers", missingQuestions: ["Work onsite?"] }, result_hash: "d".repeat(64) });
        if (reason === "approved_answer") {
          await db.client!.query(`INSERT INTO candidate_application_facts(candidate_id,section,question,question_key,value_kind,disposition,answer_value,source_kind,source_ref,review_state,created_by_user_id,reviewed_by_user_id,reviewed_at)
            VALUES($1,'Work','Work onsite?','work onsite','boolean','known','true','candidate_attested','fixture','approved',$2,$2,now())`, [w.candidate, actor]);
        }
        expect(id).toBeTruthy();
        const before = await snapshot();
        expect((await publicClaim(post(w))).status).toBe(204);
        expect(await snapshot()).toEqual(before);
      }));
    });

    const scopeHeader = "X-TalentOS-Preparation-Scope";
    it("rejects invalid or non-preparation application scopes before queue changes", async () => {
      const w = await world(), item = await ticket(w);
      await clean([item.app], () => scope(w,async()=>{
        const before=await snapshot();
        const upper="ABCDEF00-0000-4000-8000-000000000001";
        for(const bad of ["","answers:","answers:bad","answers:"+item.app+","+item.app,upper,item.app+",",item.app+","+item.app,item.app+", "+randomUUID(),"invalid",
          Array.from({length:101},()=>randomUUID()).join(",")]){
          const request=post(w);
          request.headers.set(scopeHeader,bad);
          expect((await publicClaim(request)).status).toBe(400);
        }
        const wrongMode=post(w,input(w,{atsPreparationOnly:false}));
        wrongMode.headers.set(scopeHeader,item.app);
        expect((await publicClaim(wrongMode)).status).toBe(400);
        const badAvailability=post(w,{...input(w),timeZone:"UTC",acceptingClaims:true,nextOpenAt:null});
        badAvailability.headers.set(scopeHeader,"bad");
        expect((await publicAvailability(badAvailability)).status).toBe(400);
        expect(await snapshot()).toEqual(before);
      }));
    });
    it.each(["already_approved","later_profile_edit","additional_question","unrelated_stop",
      "expired_answer","stale_answer","expired_reset","stale_reset"])(
      "limits scoped contact repair to a single resolved original report (%s)",async kind=>{
      const w=await world(), held=await ticket(w);
      await clean([held.app],()=>scope(w,async()=>{
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1",[held.job,LEVER+"/fixture/"+randomUUID()]);
        const add=async()=>db.client!.query(`INSERT INTO candidate_application_facts(candidate_id,section,question,question_key,value_kind,disposition,answer_value,source_kind,source_ref,review_state,created_by_user_id,reviewed_by_user_id,reviewed_at)
          VALUES($1,'Contact','First Name','first name','text','known','"Example"','candidate_attested','fixture','approved',$2,$2,clock_timestamp())`,[w.candidate,actor]);
        if(kind!=="later_profile_edit")await add();
        await db.client!.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason) VALUES($1,$2,'staff_reset_waiting_worker')",[held.app,actor]);
        await db.client!.query("INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason,created_at) SELECT application_id,requested_by,application_id::text,'staff_reset_waiting_worker',created_at FROM browser_worker_queue_handoffs WHERE application_id=$1",[held.app]);
        const poll=(prefix:string)=>{
          const req=post(w);
          req.headers.set(scopeHeader,prefix+held.app);
          return publicClaim(req);
        };
        const report=(lease:{leaseToken:string;requestId:string})=>recordBrowserQueueResult(new Request("http://127.0.0.1/result",{headers:{
          Authorization:"Bearer "+w.key,"X-Browser-Worker-Lease":lease.leaseToken
        }}),lease.requestId,{status:"needs_human",reason:"missing_required_answers",missingQuestions:
          kind==="additional_question"?["First Name","Work onsite?"]:kind==="unrelated_stop"?["Work onsite?"]:["First Name"]});
        const initial=await poll("");
        expect(initial.status).toBe(200);
        const first=await initial.json();
        const checkCleanup=async(id:string,answered:boolean)=>{
          const expired=kind.startsWith("expired_");
          const current=async()=> (await db.client!.query("SELECT to_jsonb(q) AS row FROM browser_worker_queue_jobs q WHERE id=$1",[id])).rows[0].row;
          const live=await current();
          expect((await poll("answers:")).status).toBe(204);
          expect(await current()).toEqual(live);
          if(expired)await db.client!.query("UPDATE browser_worker_queue_jobs SET lease_expires_at=now()-interval '1 minute' WHERE id=$1",[id]);
          else {
            await db.client!.query(`UPDATE browser_worker_queue_jobs SET status='queued',lease_token_hash=NULL,
              lease_expires_at=NULL WHERE id=$1`,[id]);
            await db.client!.query("UPDATE browser_worker_queue_jobs SET pickup_after=now()-interval '16 minutes' WHERE id=$1",[id]);
          }
          const before=await current();
          const unrelated=post(w);
          unrelated.headers.set(scopeHeader,"answers:"+randomUUID());
          expect((await publicClaim(unrelated)).status).toBe(204);
          expect(await current()).toEqual(before);
          const cleanup=await poll("answers:");
          expect(cleanup.status).toBe(204);
          expect(cleanup.headers.get(scopeHeader)).toBe("answers");
          const after=await current();
          if(answered)expect(after).toMatchObject({status:"failed",attempt:before.attempt,lease_token_hash:before.lease_token_hash,
            result:{reason:expired?"worker_lease_expired":"worker_pickup_timed_out"}});
          else expect(after).toEqual(before);
          expect((await poll("answers:")).status).toBe(204);
          expect(await current()).toEqual(after);
        };
        if(kind.endsWith("_reset"))return checkCleanup(first.requestId,false);
        await report(first);
        if(kind==="later_profile_edit")await add();
        expect((await poll("")).status).toBe(204);
        const retry=await poll("answers:");
        expect(retry.status).toBe(kind==="already_approved"||kind.endsWith("_answer")?200:204);
        if(retry.status===200){
          const next=await retry.json();
          if(kind.endsWith("_answer"))return checkCleanup(next.requestId,true);
          await report(next);
          expect((await poll("answers:")).status).toBe(204);
        }
      }));
    });
    it.each(["direct","uppercase","short","unverified","later_phone"])(
      "requires an exact staff reset before recovering a sole approved Location (City) (%s)", async kind => {
        const w = await world(), held = await ticket(w);
        await clean([held.app], () => scope(w, async () => {
          await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [held.job, LEVER + "/fixture/" + randomUUID()]);
          const add = (label: string, value: string) => db.client!.query(`INSERT INTO candidate_application_facts(
            candidate_id,section,question,question_key,value_kind,disposition,answer_value,source_kind,source_ref,
            review_state,created_by_user_id,reviewed_by_user_id,reviewed_at)
            VALUES($1,'Contact',$3,lower($3),'text','known',$4::jsonb,'candidate_attested','fixture','approved',$2,$2,clock_timestamp())`,
          [w.candidate, actor, label, JSON.stringify(value)]);
          await add("Location", "Fixture City");
          const hash = createHash("sha256").update(held.app).digest("hex");
          const key = "reset:" + (kind === "uppercase" ? hash.toUpperCase() : kind === "short" ? hash.slice(1) : hash);
          const queued = await routeAiApplyTicket(held.app, actor, key, w.workerId);
          expect(queued.status).toBe("queued");
          if (kind !== "unverified") await db.client!.query(`INSERT INTO browser_worker_queue_routing_events(
            application_id,requested_by,idempotency_key,reason,created_at)
            SELECT application_id,requested_by,idempotency_key,'staff_reset',clock_timestamp()
            FROM browser_worker_queue_jobs WHERE id=$1`, [queued.requestId]);
          const poll = (prefix: string) => {
            const req = post(w);
            req.headers.set(scopeHeader, prefix + held.app);
            return publicClaim(req);
          };
          const initial = await poll("");
          expect(initial.status).toBe(200);
          const lease = await initial.json();
          await recordBrowserQueueResult(new Request("http://127.0.0.1/result", { headers: {
            Authorization: "Bearer " + w.key, "X-Browser-Worker-Lease": lease.leaseToken,
          } }), lease.requestId, { status: "needs_human", reason: "missing_required_answers", missingQuestions: ["Location (City)"] });
          if (kind === "later_phone") await add("Phone", "2195550123");
          expect((await poll("")).status).toBe(204);
          const retry = await poll("answers:");
          expect(retry.status).toBe(kind === "direct" ? 200 : 204);
          if (kind === "direct") expect(await retry.json()).toMatchObject({ manifest: { applicationId: held.app } });
        }));
      });
    it.each(["answers","active"])("prioritizes the in-scope answered ticket in %s polling, even with older queued work",async(mode)=>{
      const w=await world(), held=await ticket(w), ordinary=await ticket(w), outside=await ticket(w);
      await clean([held.app,ordinary.app,outside.app],()=>scope(w,async()=>{
        for(const item of [outside,held,ordinary]){
          await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1",[item.job,LEVER+"/fixture/"+randomUUID()]);
          expect(await routeAiApplyTicket(item.app,actor,"scope:"+randomUUID())).toMatchObject({status:"queued"});
          if(item===ordinary)continue;
          const lease=await claimBrowserQueueJob(post(w),input(w));
          expect(lease?.manifest.applicationId).toBe(item.app);
          await recordBrowserQueueResult(new Request("http://127.0.0.1/result",{headers:{
            Authorization:"Bearer "+w.key,"X-Browser-Worker-Lease":lease!.leaseToken
          }}),lease!.requestId,{status:"needs_human",reason:"missing_required_answers",missingQuestions:[item===outside?"Work weekends?":"Work onsite?"]});
          const question=item===outside?"Work weekends":"Work onsite";
          await db.client!.query(`INSERT INTO candidate_application_facts(candidate_id,section,question,question_key,value_kind,disposition,answer_value,source_kind,source_ref,review_state,created_by_user_id,reviewed_by_user_id,reviewed_at)
            VALUES($1,'Work',$4,$5,'boolean','known','true','document',$3,'approved',$2,$2,clock_timestamp()+interval '1 second')`,
            [w.candidate,actor,`staff-entry:${actor}:worker-request:${lease!.requestId}`,question+"?",question.toLowerCase()]);
        }
        const poll=(availability=false)=>{
          const req=post(w,availability?{...input(w),timeZone:"UTC",acceptingClaims:true,nextOpenAt:null}:input(w));
          req.headers.set(scopeHeader,(mode === "answers" ? "answers:" : "")+[held.app,ordinary.app].join(","));
          return availability?publicAvailability(req):publicClaim(req);
        };
        // Availability may reschedule ordinary in-scope work in active mode.
        // No other value may change on that request or on the excluded ticket.
        const excluded=async()=> (await db.client!.query(`SELECT CASE WHEN application_id=$2 AND $3::boolean
          THEN to_jsonb(q)-'pickup_after' ELSE to_jsonb(q) END AS row FROM browser_worker_queue_jobs q
          WHERE application_id<>$1 ORDER BY q.id`,[held.app,ordinary.app,mode==="active"])).rows;
        const before=await excluded();
        const available=await poll(true);
        expect(available.status).toBe(204);
        expect(available.headers.get(scopeHeader)).toBe(mode);
        const scheduled=async()=> (await db.client!.query("SELECT pickup_after FROM browser_worker_queue_jobs WHERE application_id=$1",[ordinary.app])).rows[0];
        const schedule=await scheduled();
        expect(schedule.pickup_after!=null).toBe(mode==="active");
        const response=await poll();
        expect(response.status).toBe(200);
        expect(response.headers.get(scopeHeader)).toBe(mode);
        expect(await response.json()).toMatchObject({manifest:{applicationId:held.app}});
        expect((await poll()).status).toBe(204);
        expect(await scheduled()).toEqual(schedule);
        expect(await excluded()).toEqual(before);
      }));
    });
    it.each(["active", "answers", "capacity", "expired", "attempted", "pdf_changed", "profile_changed", "paused", "handoff",
      "heartbeat", "heartbeat_expired", "heartbeat_attempted", "heartbeat_pdf_changed", "heartbeat_profile_changed",
      "heartbeat_paused", "heartbeat_handoff"])(
      "refreshes only a current, never-leased answer restart waiting for a scoped slot (%s)", async kind => {
        const heartbeat = kind.startsWith("heartbeat");
        kind = kind.replace(/^heartbeat_/, "");
        const w = await world(), held = await ticket(w), ordinary = await ticket(w);
        await clean([held.app, ordinary.app], () => scope(w, async () => {
          for (const item of [held, ordinary]) {
            await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [item.job, LEVER + "/fixture/" + randomUUID()]);
            expect(await routeAiApplyTicket(item.app, actor, "scope:" + randomUUID())).toMatchObject({ status: "queued" });
          }
          const request = (ids: string[], busy = false, answers = false, version = "gate-profile", availability = false) => {
            const req = post(w, input(w, {
              profiles: [{ candidateId: w.candidate, profileRef: w.candidate, profileVersion: version, busy }],
              ...(availability && { timeZone: "UTC", acceptingClaims: true, nextOpenAt: null }),
            }));
            req.headers.set(scopeHeader, (answers ? "answers:" : "") + ids.join(","));
            return req;
          };
          const initial = await publicClaim(request([held.app]));
          expect(initial.status).toBe(200);
          const lease = await initial.json();
          await recordBrowserQueueResult(new Request("http://127.0.0.1/result", { headers: {
            Authorization: "Bearer " + w.key, "X-Browser-Worker-Lease": lease.leaseToken,
          } }), lease.requestId, { status: "needs_human", reason: "missing_required_answers", missingQuestions: ["Work onsite?"] });
          await db.client!.query(`INSERT INTO candidate_application_facts(candidate_id,section,question,question_key,value_kind,
            disposition,answer_value,source_kind,source_ref,review_state,created_by_user_id,reviewed_by_user_id,reviewed_at)
            VALUES($1,'Work','Work onsite?','work onsite','boolean','known','true','document',$3,'approved',$2,$2,clock_timestamp())`,
          [w.candidate, actor, `staff-entry:${actor}:worker-request:${lease.requestId}`]);
          expect(await recoverAnswersForPollingPc(request([held.app]), input(w))).toBe(true);
          if (kind === "capacity") expect((await publicClaim(request([ordinary.app]))).status).toBe(200);
          await db.client!.query(`UPDATE browser_worker_queue_jobs SET pickup_after=now()-interval '10 minutes'
            WHERE worker_id=$1 AND status='queued'`, [w.workerId]);
          if (kind === "expired") await db.client!.query("UPDATE browser_worker_queue_jobs SET pickup_after=now()-interval '16 minutes' WHERE application_id=$1 AND status='queued'", [held.app]);
          if (kind === "attempted") await db.client!.query("UPDATE browser_worker_queue_jobs SET attempt=1 WHERE application_id=$1 AND status='queued'", [held.app]);
          if (kind === "pdf_changed") await db.client!.query("UPDATE application_resume_exports SET content_sha256=repeat('b',64) WHERE application_id=$1", [held.app]);
          if (kind === "handoff") await db.client!.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason) VALUES($1,$2,'manual_takeover')", [held.app, actor]);
          const row = async (id: string) => (await db.client!.query(`SELECT to_jsonb(q) AS row FROM browser_worker_queue_jobs q
            WHERE application_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1`, [id])).rows[0].row;
          const other = await row(ordinary.app), before = await row(held.app);
          const endpoint = heartbeat ? publicAvailability : publicClaim;
          expect((await endpoint(request([ordinary.app], true, true, "gate-profile", heartbeat))).status).toBe(204);
          expect(await row(held.app)).toEqual(before);
          if (kind === "paused") vi.mocked(isAiApplyPaused).mockResolvedValueOnce(true);
          const both = [held.app, ordinary.app];
          const poll = () => endpoint(request(both, kind !== "capacity", heartbeat || kind === "answers",
            kind === "profile_changed" ? "new-profile" : "gate-profile", heartbeat));
          const response = await poll();
          expect(response.status).toBe(204);
          expect(response.headers.get(scopeHeader)).toBe(heartbeat || kind === "answers" ? "answers" : "active");
          const refreshed = await row(held.app);
          expect(await row(ordinary.app)).toEqual(other);
          if (!["active", "answers", "capacity", "heartbeat"].includes(kind)) {
            expect(refreshed).toEqual(before);
            return;
          }
          expect(refreshed).toEqual({ ...before, pickup_after: expect.any(String) });
          expect(Date.parse(refreshed.pickup_after)).toBeGreaterThan(Date.parse(before.pickup_after));
          expect((await poll()).status).toBe(204);
          expect(await row(held.app)).toEqual(refreshed);
          if (kind === "capacity") return;
          const ready = await publicClaim(request(both));
          expect(ready.status).toBe(200);
          expect(await ready.json()).toMatchObject({ requestId: before.id, attempt: 1, manifest: { applicationId: held.app } });
        }));
      });

    it.each(["queued","staff_reset"])("limits scoped %s pickup and scheduling to listed applications only",async kind=>{
      const w=await world(), older=await ticket(w), listed=await ticket(w), untouched=await ticket(w);
      await clean([older.app,listed.app,untouched.app],()=>scope(w,async()=>{
        for(const item of [older,listed,untouched]){
          await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1",[item.job,LEVER+"/fixture/"+randomUUID()]);
          if(item===untouched) continue;
          if(kind==="staff_reset"){
            await db.client!.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason) VALUES($1,$2,'staff_reset_waiting_worker')",[item.app,actor]);
            await db.client!.query("INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason,created_at) SELECT application_id,requested_by,application_id::text,'staff_reset_waiting_worker',created_at FROM browser_worker_queue_handoffs WHERE application_id=$1",[item.app]);
          } else expect(await routeAiApplyTicket(item.app,actor,"scope:"+randomUUID())).toMatchObject({status:"queued"});
        }
        const excluded=async()=> (await db.client!.query(`SELECT to_jsonb(q) AS row FROM browser_worker_queue_jobs q WHERE q.application_id<>$1
          UNION ALL SELECT to_jsonb(h) FROM browser_worker_queue_handoffs h WHERE h.application_id<>$1 ORDER BY 1`,[listed.app])).rows;
        const before=await excluded();
        const request=post(w);
        request.headers.set(scopeHeader,untouched.app);
        const idle=await publicClaim(request);
        expect(idle.status).toBe(204);
        expect(idle.headers.get(scopeHeader)).toBe("active");
        const roster=Array.from({length:99},()=>randomUUID()).concat(listed.app).join(",");
        const check=post(w,{...input(w),timeZone:"UTC",acceptingClaims:true,nextOpenAt:null});
        check.headers.set(scopeHeader,roster);
        const available=await publicAvailability(check);
        expect(available.status).toBe(204);
        expect(available.headers.get(scopeHeader)).toBe("active");
        const allowed=post(w);
        allowed.headers.set(scopeHeader,roster);
        const result=await publicClaim(allowed);
        expect(result.status).toBe(200);
        expect(result.headers.get(scopeHeader)).toBe("active");
        expect(await result.json()).toMatchObject({manifest:{applicationId:listed.app}});
        expect(await excluded()).toEqual(before);
      }));
    });

    it.each(["discovery", "staff_reset"])("fills three independent profile slots via %s without touching a busy candidate", async kind => {
      const w = await world();
      const owners = [w.candidate,randomUUID(),randomUUID(),randomUUID()];
      for(const id of owners.slice(1)) await db.client!.query(
        "INSERT INTO candidates(id,status,pipeline_stage,name) VALUES($1,'active','applying','Additional candidate')",[id]);
      const tickets = [];
      for(const candidate of [owners[0],...owners]) {
        const t=await ticket({...w,candidate});
        tickets.push(t);
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [t.job,LEVER + "/fixture/" + randomUUID()]);
        if(kind==="staff_reset"){
          await db.client!.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason) VALUES($1,$2,'staff_reset_waiting_worker')",[t.app,actor]);
          await db.client!.query("INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason,created_at) SELECT application_id,requested_by,application_id::text,'staff_reset_waiting_worker',created_at FROM browser_worker_queue_handoffs WHERE application_id=$1",[t.app]);
        }
      }
      await clean(tickets.map(t=>t.app),()=>scope(w,async()=>{
        const poll = (busy:string[],maxConcurrentJobs=3) => publicClaim(post(w,input(w,{
          maxConcurrentJobs, profiles:owners.map(candidateId=>({candidateId,profileRef:candidateId,
            profileVersion:"gate-profile",busy:busy.includes(candidateId)})),
        })));
        const claimed:string[]=[];
        expect((await poll(owners)).status).toBe(204);
        for(let i=0;i<3;i++){
          const res=await poll([owners[3],...(i===1 ? [] : claimed)]);
          expect(res.status).toBe(200);
          const {manifest}=await res.json();
          expect(owners.slice(0,3)).toContain(manifest.candidateId);
          expect(claimed).not.toContain(manifest.candidateId);
          claimed.push(manifest.candidateId);
          if(i===0) expect((await poll([],1)).status).toBe(204);
        }
        expect((await poll([])).status).toBe(204);
        const jobs=await db.client!.query("SELECT status,candidate_id FROM browser_worker_queue_jobs WHERE worker_id=$1",[w.workerId]);
        expect(jobs.rows).toHaveLength(3);
        expect(jobs.rows.every(job=>job.status==='leased')).toBe(true);
        expect(jobs.rows.map(job=>job.candidate_id).sort()).toEqual(owners.slice(0,3).sort());
      }));
    });

    it.each(["discovery", "staff_reset"])("creates and claims allowed ATS work through %s while excluding queued manual work", async kind => {
      const w = await world(), excluded = await ticket(w), ats = await ticket(w);
      await clean([excluded.app, ats.app], () => scope(w, async () => {
        const id = await oldQueue(w, excluded, {});
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [ats.job, LEVER + "/fixture/" + randomUUID()]);
        if (kind === "staff_reset") {
          await db.client!.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason) VALUES($1,$2,'staff_reset_waiting_worker')", [ats.app, actor]);
          await db.client!.query("INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason,created_at) SELECT application_id,requested_by,'allowed-reset','staff_reset_waiting_worker',created_at FROM browser_worker_queue_handoffs WHERE application_id=$1", [ats.app]);
        }
        const before = (await db.client!.query("SELECT to_jsonb(q) AS row FROM browser_worker_queue_jobs q WHERE id=$1", [id])).rows;
        const response = await publicClaim(post(w));
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ manifest: { applicationId: ats.app }, browserPolicy: { kind: "ats_preparation", origin: LEVER } });
        expect((await db.client!.query("SELECT to_jsonb(q) AS row FROM browser_worker_queue_jobs q WHERE id=$1", [id])).rows).toEqual(before);
      }));
    });

    it.each(["chrome_window_not_ready","resume_not_verified"])("retries %s once on the same ATS application without a profile change", async reason => {
      const w = await world(), ats = await ticket(w);
      await clean([ats.app], () => scope(w, async () => {
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [ats.job, LEVER + "/fixture/" + randomUUID()]);
        expect(await routeAiApplyTicket(ats.app, actor, "scope:" + randomUUID())).toMatchObject({ status: "queued" });
        const claim = (await claimBrowserQueueJob(post(w), input(w)))!;
        await recordBrowserQueueResult(new Request("http://127.0.0.1/result", { headers: {
          Authorization: "Bearer " + w.key, "X-Browser-Worker-Lease": claim.leaseToken,
        } }), claim.requestId, { status: "needs_human", reason, missingQuestions: [] });
        const retry = () => completeAiApplyHandoff(claim.requestId, actor, "prerequisite_completed");
        vi.mocked(isAiApplyPaused).mockResolvedValueOnce(true);
        await expect(retry()).rejects.toMatchObject({status:409});
        const result = await retry();
        expect(result.status).toBe("queued");
        expect(result.requestId).not.toBe(claim.requestId);
        await expect(retry()).rejects.toMatchObject({status:409});
        const rows = await db.client!.query("SELECT id, worker_id FROM browser_worker_queue_jobs WHERE application_id=$1 AND status='queued'", [ats.app]);
        expect(rows.rows).toEqual([{id:result.requestId, worker_id:w.workerId}]);
        const proof = await db.client!.query(`SELECT q.export_id=old.export_id AND q.content_sha256=old.content_sha256 AS same_pdf
          FROM browser_worker_queue_jobs q JOIN browser_worker_queue_jobs old ON old.id=$1 WHERE q.id=$2`, [claim.requestId,result.requestId]);
        expect(proof.rows).toEqual([{same_pdf:true}]);
      }));
    });

    async function manualReview(w: World, lease: NonNullable<Awaited<ReturnType<typeof claimBrowserQueueJob>>>) {
      return recordBrowserQueueResult(new Request("http://127.0.0.1/result", {headers:{
        Authorization:"Bearer "+w.key, "X-Browser-Worker-Lease":lease.leaseToken,
      }}), lease.requestId, {status:"prepared", reason:"final_review_ready", manualReview:true,
        reviewSnapshot:[{label:"Name", displayedValue:"Gate fixture"},{label:"Résumé",displayedValue:"gate.pdf"}]});
    }
    async function reviewLoss(w: World, lease: NonNullable<Awaited<ReturnType<typeof claimBrowserQueueJob>>>,
      changes:Record<string,unknown>={}) {
      const {manifest} = lease;
      return publicReviewLoss(new Request("http://127.0.0.1/review-draft-loss", {method:"POST",headers:{
        Authorization:"Bearer "+w.key,"Content-Type":"application/json",
      },body:JSON.stringify({applicationId:manifest.applicationId,candidateId:manifest.candidateId,jobId:manifest.jobId,
        profileVersion:manifest.profileVersion,resumeVersionId:manifest.artifact.resumeVersionId,exportId:manifest.artifact.exportId,
        contentSha256:manifest.artifact.sha256,reason:"review_draft_lost",...changes})}),{params:{id:lease.requestId}});
    }
    it("moves only the reviewed ticket to Applied once after its own confirmation page",async()=>{
      await db.client!.query(`ALTER TABLE applications ${["completed_at timestamptz","ae_stage_updated_at timestamptz","ae_stage_updated_by_user_id uuid",
        "ae_stage_updated_by_name text","application_stage_changed_at timestamptz","application_stage_changed_by_user_id uuid",
        "application_stage_changed_by_name text","ae_applied_by_user_id uuid","ae_applied_by_name text","follow_up_at timestamptz",
        "next_action text","follow_up_source text","follow_up_created_at timestamptz","follow_up_completed_at timestamptz"]
        .map(column=>"ADD COLUMN IF NOT EXISTS "+column).join(",")};
        CREATE TABLE IF NOT EXISTS application_events(application_id uuid,from_status text,to_status text,note text);
        CREATE TABLE IF NOT EXISTS application_stage_history(application_id uuid,from_stage text,to_stage text,changed_at timestamptz,
          changed_by_name text,reason text,source text);
        CREATE TABLE IF NOT EXISTS audit_logs(action text,entity_type text,entity_id text,metadata jsonb)`);
      const w=await world(),other=await world(),ats=await ticket(w),held=await ticket(w);
      await clean([ats.app,held.app],()=>scope(w,async()=>{
        const prepare=async(t:typeof ats)=>{
          const posting=LEVER+"/fixture/"+randomUUID();
          await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1",[t.job,posting]);
          expect(await routeAiApplyTicket(t.app,actor,"scope:"+randomUUID())).toMatchObject({status:"queued"});
          return {posting,lease:(await claimBrowserQueueJob(post(w),input(w)))!};
        };
        const submitted=(worker:World,lease:NonNullable<Awaited<ReturnType<typeof claimBrowserQueueJob>>>,confirmationUrl:string,
          changes:Record<string,unknown>={})=>publicReviewSubmitted(new Request("http://127.0.0.1/review-submitted",{method:"POST",headers:{
          Authorization:"Bearer "+worker.key,"Content-Type":"application/json",
        },body:JSON.stringify({applicationId:lease.manifest.applicationId,candidateId:lease.manifest.candidateId,jobId:lease.manifest.jobId,
          profileVersion:lease.manifest.profileVersion,resumeVersionId:lease.manifest.artifact.resumeVersionId,
          exportId:lease.manifest.artifact.exportId,contentSha256:lease.manifest.artifact.sha256,confirmationUrl,...changes})}),{params:{id:lease.requestId}});
        const {posting,lease}=await prepare(ats);
        expect((await submitted(w,lease,posting+"/thanks")).status).toBe(409);
        await manualReview(w,lease);
        const before=await snapshot();
        expect((await submitted(other,lease,posting+"/thanks")).status).toBe(409);
        expect((await submitted(w,lease,posting+"/thanks",{applicationId:held.app})).status).toBe(409);
        for(const url of [posting,posting+"/apply",LEVER+"/fixture/"+randomUUID()+"/thanks","https://evil.example/thanks"])
          expect((await submitted(w,lease,url)).status).toBe(400);
        expect(await snapshot()).toEqual(before);
        // A tab reported as lost first can still turn out to have been submitted.
        expect((await reviewLoss(w,lease,{reason:"review_draft_unverified"})).status).toBe(200);
        const first=await submitted(w,lease,posting+"/thanks");
        expect(first.status).toBe(200);
        expect(await first.json()).toEqual({requestId:lease.requestId,status:"applied",duplicate:false});
        expect(await (await submitted(w,lease,posting+"/thanks")).json()).toMatchObject({status:"applied",duplicate:true});
        const row=(await db.client!.query("SELECT status,application_stage,ae_stage,applied_at IS NOT NULL AS applied,ae_applied_by_name FROM applications WHERE id=$1",[ats.app])).rows[0];
        expect(row).toEqual({status:"applied",application_stage:"applied",ae_stage:"applied",applied:true,ae_applied_by_name:"AI Apply worker"});
        for(const [table,column] of [["application_events","application_id"],["application_stage_history","application_id"],["audit_logs","entity_id"]])
          expect((await db.client!.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${column}::text=$1`,[ats.app])).rows[0].n).toBe(1);

        const second=await prepare(held);
        await manualReview(w,second.lease);
        await db.client!.query("INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason) VALUES($1,$2,'staff-owned','manual_takeover')",[held.app,actor]);
        expect((await submitted(w,second.lease,second.posting+"/thanks")).status).toBe(409);
        expect((await db.client!.query("SELECT applied_at FROM applications WHERE id=$1",[held.app])).rows[0].applied_at).toBeNull();
      }));
    });
    it("distinguishes live green proof from historical Review and reconciles a worker restart without creating an automatic duplicate",async()=>{
      const w=await world(),other=await world(),ats=await ticket(w);
      await clean([ats.app],()=>scope(w,async()=>{
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1",[ats.job,LEVER+"/fixture/"+randomUUID()]);
        expect(await routeAiApplyTicket(ats.app,actor,"scope:"+randomUUID())).toMatchObject({status:"queued"});
        const lease=(await claimBrowserQueueJob(post(w),input(w)))!;
        await manualReview(w,lease);
        const sessionId=randomUUID(),restarted=randomUUID();
        const profile={candidateId:w.candidate,profileRef:w.candidate,profileVersion:lease.manifest.profileVersion};
        const inventory=(worker:World,session=sessionId,changes:Record<string,unknown>={})=>publicReviewInventory(
          new Request("http://127.0.0.1/review-inventory",{method:"POST",headers:{Authorization:"Bearer "+worker.key,
            "Content-Type":"application/json"},body:JSON.stringify({profiles:[profile],sessionId:session,tracked:[],ready:[],...changes})}));
        const current=async()=> (await db.client!.query(`SELECT ${aiCurrentRunReasonSql} AS reason FROM applications a ${aiApplyStateJoins()} WHERE a.id=$1`,[ats.app])).rows[0].reason;
        expect(await current()).toBe("review_draft_unverified");
        expect(await (await inventory(other)).json()).toEqual({untracked:[]});
        const missing=await (await inventory(w)).json();
        expect(missing.untracked).toEqual([{requestId:lease.requestId,applicationId:ats.app,candidateId:w.candidate,jobId:ats.job,
          profileVersion:profile.profileVersion,resumeVersionId:lease.manifest.artifact.resumeVersionId,
          exportId:lease.manifest.artifact.exportId,contentSha256:lease.manifest.artifact.sha256}]);
        expect((await inventory(w,restarted)).status).toBe(409);
        expect((await reviewLoss(w,lease,{reason:"review_draft_unverified",reviewSession:restarted})).status).toBe(409);
        expect((await inventory(w,sessionId,{ready:[lease.requestId]})).status).toBe(400);
        expect(await (await inventory(w,sessionId,{tracked:[lease.requestId],ready:[lease.requestId]})).json()).toEqual({untracked:[]});
        expect(await current()).toBe("manual_final_review_ready");
        await db.client!.query("UPDATE browser_worker_queue_workers SET lab_controls=jsonb_set(lab_controls,'{reviewPresence,checkedAt}',to_jsonb(now()-interval '91 seconds')) WHERE id=$1",[w.workerId]);
        expect(await current()).toBe("review_draft_unverified");
        expect(await (await inventory(w,restarted,{profiles:[{...profile,profileVersion:"other"}]})).json()).toEqual({untracked:[]});
        expect((await inventory(w,restarted)).status).toBe(200);
        expect((await reviewLoss(w,lease,{reason:"review_draft_unverified",reviewSession:sessionId})).status).toBe(409);
        const response=await reviewLoss(w,lease,{reason:"review_draft_unverified",reviewSession:restarted});
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({status:"needs_human",duplicate:false});
        expect(await (await inventory(w,restarted)).json()).toEqual({untracked:[]});
        expect(await current()).toBe("review_draft_unverified");
        expect((await db.client!.query("SELECT status,result->>'reason' AS reason FROM browser_worker_queue_jobs WHERE id=$1",[lease.requestId])).rows[0])
          .toEqual({status:"prepared",reason:"final_review_ready"});
        expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_submission_attempts WHERE application_id=$1",[ats.app])).rows[0].n).toBe(0);
        expect((await inventory(w,restarted,{closed:true})).status).toBe(200);
        expect((await inventory(w,sessionId)).status).toBe(200);
      }));
    });
    it("preserves the original Review, restores its exact scope before ordinary tickets and stops repeated loss", async()=>{
      const w=await world(),other=await world(),ats=await ticket(w), ordinary=await ticket(w);
      await clean([ats.app,ordinary.app],()=>scope(w,async()=>{
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1",[ats.job,LEVER+"/fixture/"+randomUUID()]);
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1",[ordinary.job,LEVER+"/fixture/"+randomUUID()]);
        expect(await routeAiApplyTicket(ats.app,actor,"scope:"+randomUUID())).toMatchObject({status:"queued"});
        const lease=(await claimBrowserQueueJob(post(w),input(w)))!;
        await manualReview(w,lease);
        const projected=async()=> (await db.client!.query(`SELECT ai_state.status,(${aiRunReasonSql}) AS reason
          FROM applications a ${aiApplyStateJoins()} WHERE a.id=$1`,[ats.app])).rows[0];
        expect(await projected()).toEqual({status:"needs_human",reason:"manual_final_review_ready"});
        expect(await routeAiApplyTicket(ordinary.app,actor,"scope:"+randomUUID())).toMatchObject({status:"queued"});
        const before=await snapshot();
        expect((await reviewLoss(other,lease)).status).toBe(409);
        for(const changes of [{applicationId:ordinary.app},{candidateId:other.candidate},{jobId:ordinary.job},{profileVersion:"other"},
          {exportId:randomUUID()},{contentSha256:"d".repeat(64)},{resumeVersionId:randomUUID()}]) {
          expect((await reviewLoss(w,lease,changes)).status).toBe(409);
        }
        expect(await snapshot()).toEqual(before);
        const loss=await reviewLoss(w,lease);
        expect(loss.status).toBe(200);
        const successor=await loss.json();
        expect(successor).toMatchObject({status:"queued",duplicate:false});
        expect(await projected()).toEqual({status:"queued",reason:null});
        expect(successor.requestId).not.toBe(lease.requestId);
        expect(await (await reviewLoss(w,lease)).json()).toEqual({...successor,duplicate:true});
        expect((await reviewLoss(w,lease,{reason:"review_draft_unverified"})).status).toBe(409);
        const pollOutside=post(w);pollOutside.headers.set(scopeHeader,"answers:"+ordinary.app);
        expect((await publicClaim(pollOutside)).status).toBe(204);
        const poll=()=>{const request=post(w);request.headers.set(scopeHeader,"answers:"+[ordinary.app,ats.app].join(","));return publicClaim(request);};
        const claimed=await poll(); expect(claimed.status).toBe(200);
        const retry=await claimed.json() as typeof lease;
        expect(retry).toMatchObject({requestId:successor.requestId,reviewRecoveryFrom:lease.requestId,manifest:lease.manifest});
        const stored=(await db.client!.query("SELECT result FROM browser_worker_queue_jobs WHERE id=$1",[lease.requestId])).rows[0].result;
        expect(stored).toMatchObject({status:"prepared",manualReview:true,reviewSnapshot:[{label:"Name",displayedValue:"Gate fixture"},{label:"Résumé",displayedValue:"gate.pdf"}]});
        await manualReview(w,retry);
        expect(await (await reviewLoss(w,retry)).json()).toMatchObject({status:"needs_human",duplicate:false});
        expect(await projected()).toEqual({status:"needs_human",reason:"review_draft_recovery_unavailable"});
        expect((await poll()).status).toBe(204);
      }));
    });
    it("inherits only the exact staff-selected ticket's existing pilot override",async()=>{
      const w=await world(),ats=await ticket(w);
      await clean([ats.app],()=>scope(w,async()=>{
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1",[ats.job,LEVER+"/fixture/"+randomUUID()]);
        const flags={AI_APPLY_ROLLOUT:"pilot",AI_APPLY_PILOT_CANDIDATE_IDS:w.candidate,AI_APPLY_PILOT_APPLICATION_IDS:randomUUID()};
        const previous=Object.fromEntries(Object.keys(flags).map(key=>[key,process.env[key]]));
        try{
          for(const [key,value] of Object.entries(flags))process.env[key]=value;
          expect(await routeAiApplyTicket(ats.app,actor,"manual:"+randomUUID(),null,false,false,undefined,undefined,"ae",undefined,{manualSelection:true}))
            .toMatchObject({status:"queued"});
          const lease=(await claimBrowserQueueJob(post(w),input(w)))!;
          await manualReview(w,lease);
          const outcome=await reviewLoss(w,lease); expect(outcome.status).toBe(200);
          const successor=await outcome.json(); expect(successor).toMatchObject({status:"queued"});
          expect((await db.client!.query("SELECT idempotency_key FROM browser_worker_queue_jobs WHERE id=$1",[successor.requestId])).rows[0])
            .toEqual({idempotency_key:"ai:manual:review-recovery:"+lease.requestId});
          const poll=post(w);poll.headers.set(scopeHeader,"answers:"+ats.app);
          const claimed=await publicClaim(poll);expect(claimed.status).toBe(200);
          expect(await claimed.json()).toMatchObject({requestId:successor.requestId,reviewRecoveryFrom:lease.requestId,manifest:lease.manifest});
        }finally{for(const [key,value] of Object.entries(previous)){
          if(value===undefined)delete process.env[key];else process.env[key]=value;
        }}
      }));
    });
    it.each(["unverified","paused","scoped_access","reapproved","applied","takeover","pdf_changed"])("keeps loss reports safe when %s",async kind=>{
      const w=await world(),ats=await ticket(w);
      await clean([ats.app],()=>scope(w,async()=>{
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1",[ats.job,LEVER+"/fixture/"+randomUUID()]);
        expect(await routeAiApplyTicket(ats.app,actor,"scope:"+randomUUID())).toMatchObject({status:"queued"});
        const lease=(await claimBrowserQueueJob(post(w),input(w)))!;
        await manualReview(w,lease);
        if(kind==="applied")await db.client!.query("UPDATE applications SET applied_at=now() WHERE id=$1",[ats.app]);
        if(kind==="reapproved")await db.client!.query("UPDATE applications SET ae_reviewed_at=clock_timestamp()+interval '1 second' WHERE id=$1",[ats.app]);
        if(kind==="takeover")await db.client!.query("INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason) VALUES($1,$2,$3,'manual_takeover')",[ats.app,actor,randomUUID()]);
        if(kind==="pdf_changed")await db.client!.query("UPDATE application_resume_exports SET content_sha256=repeat('d',64) WHERE application_id=$1",[ats.app]);
        const before=await snapshot();
        if(kind==="paused")vi.mocked(isAiApplyPaused).mockResolvedValueOnce(true);
        const previousAccess=process.env.AI_APPLY_PORTAL_ACCESS_V1;
        if(kind==="scoped_access")process.env.AI_APPLY_PORTAL_ACCESS_V1="true";
        const response=await reviewLoss(w,lease,kind==="unverified"?{reason:"review_draft_unverified"}:{}).finally(()=>{
          if(previousAccess===undefined)delete process.env.AI_APPLY_PORTAL_ACCESS_V1;else process.env.AI_APPLY_PORTAL_ACCESS_V1=previousAccess;
        });
        if(kind==="unverified"||kind==="paused"||kind==="scoped_access"){
          expect(response.status).toBe(200);
          expect(await response.json()).toMatchObject({status:"needs_human",duplicate:false});
          const poll=post(w);poll.headers.set(scopeHeader,"answers:"+ats.app);
          expect((await publicClaim(poll)).status).toBe(204);
        }else{
          expect(response.status).toBe(409);
          expect(await snapshot()).toEqual(before);
        }
      }));
    });

    it.each(["profile", "approved_answer"])("still recovers allowed ATS work from new %s evidence", async kind => {
      const w = await world(), ats = await ticket(w);
      await clean([ats.app], () => scope(w, async () => {
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [ats.job, LEVER + "/fixture/" + randomUUID()]);
        expect(await routeAiApplyTicket(ats.app, actor, "scope:" + randomUUID())).toMatchObject({ status: "queued" });
        const claim = await claimBrowserQueueJob(post(w), input(w));
        expect(claim).toBeTruthy();
        await recordBrowserQueueResult(new Request("http://127.0.0.1/result", { headers: {
          Authorization: "Bearer " + w.key, "X-Browser-Worker-Lease": claim!.leaseToken,
        } }), claim!.requestId, { status: "needs_human", reason: kind === "profile" ? "chrome_connection_required" : "missing_required_answers", missingQuestions: kind === "profile" ? [] : ["Work onsite?"] });
        if (kind === "approved_answer") {
          await db.client!.query(`INSERT INTO candidate_application_facts(candidate_id,section,question,question_key,value_kind,disposition,answer_value,source_kind,source_ref,review_state,created_by_user_id,reviewed_by_user_id,reviewed_at)
            VALUES($1,'Work','Work onsite?','work onsite','boolean','known','true','document',$3,'approved',$2,$2,clock_timestamp()+interval '1 second')`,
          [w.candidate, actor, `staff-entry:${actor}:worker-request:${claim!.requestId}`]);
        }
        const body = input(w);
        if (kind === "profile") body.profiles[0].profileVersion = "gate-profile-new";
        const response = await publicClaim(post(w, body));
        expect(response.status).toBe(200);
        const next = await response.json();
        expect(next).toMatchObject({ manifest: { applicationId: ats.app }, browserPolicy: { kind: "ats_preparation", origin: LEVER } });
        expect(next.requestId).not.toBe(claim!.requestId);
      }));
    });

    it("scopes availability pickup scheduling to allowed ATS jobs", async () => {
      const w = await world(), excluded = await ticket(w), ats = await ticket(w);
      await clean([excluded.app, ats.app], () => scope(w, async () => {
        const id = await oldQueue(w, excluded, { queue_lane: "ai_apply" });
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [ats.job, LEVER + "/fixture/" + randomUUID()]);
        expect(await routeAiApplyTicket(ats.app, actor, "scope:" + randomUUID())).toMatchObject({ status: "queued" });
        const before = (await db.client!.query("SELECT to_jsonb(q) AS row FROM browser_worker_queue_jobs q WHERE id=$1", [id])).rows;
        const nextOpenAt = new Date(Math.ceil(Date.now() / 60_000) * 60_000 + 60_000).toISOString();
        expect((await publicAvailability(post(w, { ...input(w), timeZone: "UTC", acceptingClaims: false, nextOpenAt }))).status).toBe(204);
        expect((await db.client!.query("SELECT to_jsonb(q) AS row FROM browser_worker_queue_jobs q WHERE id=$1", [id])).rows).toEqual(before);
        expect((await db.client!.query("SELECT pickup_after=$2::timestamptz AS scheduled FROM browser_worker_queue_jobs WHERE application_id=$1", [ats.app, nextOpenAt])).rows).toEqual([{ scheduled: true }]);
      }));
    });

    it.each([
      { name: "backlog discovery becomes Indeed", kind: "discovery", posting: "https://www.indeed.com/viewjob?jk=fixture" },
      { name: "staff reset becomes LinkedIn", kind: "reset", posting: LINKEDIN + "/jobs/view/123456789" },
      { name: "stale ATS reset becomes employer submission", kind: "stale_reset", posting: EMPLOYER + "/fixture/role" },
    ])("rechecks per-poll scope before canonical writes when $name after selection", async ({ kind, posting }) => {
      const w = await world(), ats = await ticket(w);
      await clean([ats.app], () => scope(w, async () => {
        await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [ats.job, LEVER + "/fixture/" + randomUUID()]);
        if (kind === "stale_reset") {
          const queued = await routeAiApplyTicket(ats.app, actor, "scope:" + randomUUID());
          expect(queued).toMatchObject({ status: "queued" });
          await db.client!.query("UPDATE browser_worker_queue_jobs SET pickup_after=now()-interval '16 minutes' WHERE id=$1", [queued.requestId]);
        }
        const reason = kind === "discovery" ? "review_handoff_pending" : "staff_reset_waiting_worker";
        await db.client!.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason) VALUES($1,$2,$3)", [ats.app, actor, reason]);
        if (kind !== "discovery") {
          await db.client!.query("INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason,created_at) SELECT application_id,requested_by,'race-reset','staff_reset_waiting_worker',created_at FROM browser_worker_queue_handoffs WHERE application_id=$1", [ats.app]);
        }
        let afterChange: Record<string, string[]> | undefined;
        let intercepted = 0;
        db.afterSelection = async (statement, rows) => {
          const selected = kind === "discovery" ? statement.includes("AS reported_ids") && rows[0]?.application_id === ats.app
            : statement.includes('e.id AS "runId"') && rows[0]?.applicationId === ats.app;
          if (!selected) return;
          db.afterSelection = null;
          intercepted++;
          // Deterministic selection-to-transaction barrier, representing an external posting edit.
          await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [ats.job, posting]);
          afterChange = await snapshot();
        };
        if (kind === "discovery") expect.soft((await publicClaim(post(w))).status).toBe(204);
        else expect.soft(await dispatchPendingAiReset(post(w), input(w))).toBe(false);
        expect(intercepted).toBe(1);
        expect(afterChange).toBeDefined();
        expect(await snapshot()).toEqual(afterChange);
      }));
    });

    it.each([null, "true", 1, {}, []])("rejects a nonboolean option %j before queue or availability writes", async value => {
      const w = await world();
      await scope(w, async () => {
        const before = await snapshot();
        expect((await publicClaim(post(w, input(w, { atsPreparationOnly: value })))).status).toBe(400);
        const availability = { ...input(w, { atsPreparationOnly: value }), timeZone: "UTC", acceptingClaims: true, nextOpenAt: null };
        expect((await publicAvailability(post(w, availability))).status).toBe(400);
        expect(await snapshot()).toEqual(before);
      });
    });

    it("requires a nonempty advertised ATS list for opt-in claims and availability", async () => {
      const w = await world();
      await scope(w, async () => {
        const body = input(w, { atsPreparationOrigins: [] });
        expect((await publicClaim(post(w, body))).status).toBe(400);
        expect((await publicAvailability(post(w, { ...body, timeZone: "UTC", acceptingClaims: true, nextOpenAt: null }))).status).toBe(400);
      });
    });

    it("accepts the boolean option on availability and persists only existing capability arrays", async () => {
      const w = await world();
      await scope(w, async () => {
        const response = await publicAvailability(post(w, { ...input(w), timeZone: "UTC", acceptingClaims: true, nextOpenAt: null }));
        expect(response.status).toBe(204);
        expect((await db.client!.query("SELECT ats_preparation_origins FROM browser_worker_queue_workers WHERE id=$1", [w.workerId])).rows)
          .toEqual([{ ats_preparation_origins: [LEVER] }]);
      });
    });
  });
});
