import { createRequire } from "node:module";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { AsyncLocalStorage } from "node:async_hooks";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
// The automation controls default off; these tests exercise the feature itself, so turn the dial on.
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
import { browserQueueSnapshotSql, claimBrowserQueueJob, getBrowserQueueFacts, recordBrowserQueueResult, updateBrowserWorkerAvailability, withQueueLease } from "@/server/services/browserWorkerQueueService";
import { dispatchReviewedAiTicket, listAiApplyCandidateWorkers, resetAiApplyActivity, resetAllAiApplyActivities, resumePdfHandoff, routeAiApplyTicket } from "@/server/services/aiApplyRoutingService";
import { applicationUpdateStatement, APPROVED_RESUME_PDF_JOIN, updateApplication } from "@/server/repositories/applicationsRepository";
import { aiApplyDetails, aiApplyDetailsJoins, aiApplyHistoryVisible, aiApplyOwnsTicket, aiApplyStateJoins, manualApplyBlockedFor } from "@/server/repositories/aiApplyQueueProjection";
import { readAiApplySiteSummary } from "@/server/services/aiApplySiteSummary";
import { aiNoticeMembership, syncAiApplyStaffNotices } from "@/server/services/aiApplyStaffNotifications";
import { aiApplyAnswerHref, aiApplyRunHref } from "@/lib/aiApplyQueueDisplay";
import { aiApplyEnrollmentSql, aiApplyQueueEnrollmentSql } from "@/server/services/aiApplyEnrollment";
import { parseAiApplyQueueFilters } from "@/lib/aiApplyQueueFilters";
import { applicationQuestionKey } from "@/lib/candidateApplicationFacts";
import { approveAiTicketAnswer, getAiTicketQuestions } from "@/server/services/aiApplyTicketAnswers";
import { createApplicationFactDraft, getApprovedApplicationAnswers, listCandidateApplicationFacts, listMissingApplicationQuestions } from "@/server/services/candidateApplicationFactsService";
import { completeAiApplyHandoff, recoverForPollingPc, resumeAnsweredAiRuns } from "@/server/services/aiApplyStaffRecovery";
import { answerEvidenceSql } from '@/server/services/aiApplyRecoveryEvidence';
import { getAiApplyRun } from "@/server/repositories/aiApplyRun";
import { getWorkerResultQuestions } from "@/server/services/aiApplyAgents/ticketContext";
import { applyAiApplyDestinationSuggestionForViewer, batchReadyDestinations } from "@/server/services/aiApplyAgents/aiApplySuggestionDesk";
import * as auth from "@/lib/auth";
import * as extensionAuth from "@/lib/extensionAuth";
import * as jobRepository from "@/server/repositories/jobsRepository";
import * as extensionActivity from "@/server/services/extensionActivityService";
import { POST as captureExtensionJob } from "@/app/api/extension/v1/capture-job/route";
import { POST as approveAiApplyAnswer } from "@/app/api/applications/[id]/ai-apply-answer/route";
import { GET as readApplicationQueue } from "@/app/api/application-queue/route";
import { GET as listNotifications } from "@/app/api/notifications/route";
import { POST as claimQueueRoute } from "@/app/api/browser-worker/v3/claims/route";
import { NextRequest, NextResponse } from "next/server";

type Statement = { text: string; values: unknown[] };
const connectionContext = new AsyncLocalStorage<Client>();
const db = vi.hoisted(() => ({
  client: null as Client | null,
  beforeNoticeWrite: null as (() => Promise<void>) | null,
}));
vi.mock("@/server/db/neon", () => ({
  query: async (s: string, v: unknown[]) => {
    if (s.startsWith("INSERT INTO notifications AS existing") && db.beforeNoticeWrite) {
      const beforeWrite = db.beforeNoticeWrite;
      db.beforeNoticeWrite = null;
      await beforeWrite();
    }
    return (await (connectionContext.getStore() ?? db.client!).query(s,v)).rows;
  },
  queryOne: async (s: string, v: unknown[]) => (await (connectionContext.getStore() ?? db.client!).query(s,v)).rows[0] ?? null,
  execute: async (s: string, v: unknown[]) => (connectionContext.getStore() ?? db.client!).query(s,v),
  sql: () => ({
    query: (text: string, values: unknown[]) => ({text,values}),
    transaction: async (input: Statement[] | ((tx:{query:(text:string,values:unknown[])=>Statement})=>Statement[])) => {
      const statements = typeof input === "function" ? input({query:(text,values)=>({text,values})}) : input;
      const client = connectionContext.getStore() ?? db.client!;
      await client.query("BEGIN");
      try {
        const out = [];
        for (const s of statements) out.push((await client.query(s.text,s.values)).rows);
        await client.query("COMMIT");
        return out;
      } catch (error) { await client.query("ROLLBACK"); throw error; }
    },
  }),
}));

const url = process.env.AI_APPLY_TICKET_TEST_DB;
describe.skipIf(!url)("review handoff and exclusive queue ownership in PostgreSQL", () => {
  const candidate=randomUUID(),job=randomUUID(),app=randomUUID(),actor=randomUUID(),worker=randomUUID(),resume=randomUUID(),target=randomUUID(),pdf=randomUUID();
  const key="tbwq_"+"b".repeat(64);
  const schema="routing_fixture_"+randomUUID().replaceAll("-","");
  const read = async (ticket:string=app) => (await db.client!.query(`SELECT ${aiApplyDetails} AS details,${aiApplyOwnsTicket} AS owned,${aiApplyHistoryVisible} AS activity_visible
    FROM applications a ${aiApplyStateJoins()} ${aiApplyDetailsJoins} WHERE a.id=$1`,[ticket])).rows[0];
  // These projection fixtures model a current worker acknowledgement. The
  // preparation-only integration suite verifies admission through the real API.
  const currentReviewPresence = (requestId:string) => db.client!.query(`UPDATE browser_worker_queue_workers w
    SET lab_controls=jsonb_set(w.lab_controls,'{reviewPresence}',jsonb_build_object(
      'sessionId',$2::uuid,'checkedAt',clock_timestamp(),'ready',jsonb_build_array(q.id)))
    FROM browser_worker_queue_jobs q WHERE q.id=$1 AND w.id=q.worker_id`,[requestId,randomUUID()]);
  const pollRequest = () => new Request("http://127.0.0.1/claims",{headers:{Authorization:"Bearer "+key}});
  const pollBody = (profileVersion='test') => ({profiles:[{candidateId:candidate,profileRef:candidate,profileVersion}],browserSubmissionOrigins:["https://www.linkedin.com"]});
  const poll = (version='test') => claimBrowserQueueJob(pollRequest(),pollBody(version));
  const nextOpening = () => new Date((Math.floor(Date.now()/60_000)+720)*60_000).toISOString();
  const availability = (nextOpenAt:string|null, bearer=key) =>
    updateBrowserWorkerAvailability(new Request("http://127.0.0.1/availability",{headers:{Authorization:"Bearer "+bearer}}),
    {profiles:[{candidateId:candidate,profileRef:candidate,profileVersion:"test"}],browserSubmissionOrigins:["https://www.linkedin.com"],timeZone:"Asia/Dhaka",
        acceptingClaims:nextOpenAt===null,nextOpenAt});
  beforeAll(async () => {
    if (!url || new URL(url).hostname!=="127.0.0.1") throw new Error("Use a disposable loopback PostgreSQL database");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true"); vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
    vi.stubEnv("AI_APPLY_TICKET_EVENTS_ENABLED","true");
    vi.stubEnv("AI_APPLY_ROLLOUT","all");
    vi.stubEnv("AI_APPLY_SUBMISSION_ENABLED","true");
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true");
    vi.stubEnv("AI_APPLY_LINKEDIN_PLATFORM_AUTHORIZED","true");
    db.client=new Client({connectionString:url}); await db.client.connect();
    await db.client.query(`CREATE SCHEMA ${schema}; SET search_path=${schema};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY,display_name text,role text,role_variant text,is_active boolean DEFAULT true);
      CREATE TABLE candidates(id uuid PRIMARY KEY,status text,pipeline_stage text,name text,email text,phone text,linkedin_url text,github_url text,portfolio_url text,candidate_number bigint,account_email text);
      CREATE TABLE notifications(id uuid PRIMARY KEY,user_id text,type text,title text,body text,link text,entity_type text,entity_id uuid,created_at timestamptz,read_at timestamptz);
      CREATE TABLE jobs(id uuid PRIMARY KEY,company text,title text,apply_url text,source_url text,source text,is_active boolean,posted_at date,location text,job_number bigint,
        company_website text,updated_at timestamptz DEFAULT now());
      CREATE TABLE applications(id uuid PRIMARY KEY,candidate_id uuid,job_id uuid,application_stage text,ae_stage text,status text,
        applied_at timestamptz,completed_at timestamptz,ae_applied_at timestamptz,ae_applied_by_user_id uuid,ae_applied_by_name text,
        ae_stage_updated_at timestamptz,ae_stage_updated_by_user_id uuid,ae_stage_updated_by_name text,
        application_stage_changed_at timestamptz,application_stage_changed_by_user_id uuid,application_stage_changed_by_name text,
        next_action text,follow_up_at timestamptz,follow_up_source text,follow_up_created_at timestamptz,follow_up_completed_at timestamptz,
        review_status text,ae_reviewed_at timestamptz,ae_reviewed_by_user_id uuid,reviewed_by_user_id uuid,
        ai_workflow_id uuid,tailored_resume_version_id uuid,source_type text,app_number bigint,assigned_to_user_id uuid,assigned_to text);
      CREATE TABLE application_ai_workflows(id uuid PRIMARY KEY,config_snapshot jsonb);
      CREATE TABLE application_resume_versions(id uuid PRIMARY KEY,candidate_id uuid,application_id uuid,job_id uuid,target_job_id uuid,workflow_id uuid,status text);
      CREATE TABLE application_resume_exports(id uuid PRIMARY KEY,application_id uuid,resume_version_id uuid,status text,export_type text,
        content_sha256 text,file_size_bytes int,storage_provider text,storage_url text,file_path text,created_at timestamptz,updated_at timestamptz);
      CREATE TABLE target_jobs(id uuid PRIMARY KEY,candidate_id uuid,job_id uuid);
      CREATE TABLE application_stage_history(application_id uuid,from_stage text,to_stage text,changed_at timestamptz DEFAULT now(),
        changed_by_user_id uuid,changed_by_name text,reason text,source text);
      CREATE TABLE application_events(application_id uuid,from_status text,to_status text,note text);
      CREATE TABLE audit_logs(action text,entity_type text,entity_id uuid,metadata jsonb);`);
    for (const file of ["013_notification_dedup","136_candidate_application_facts","145_browser_worker_queue","152_ai_apply_queue_routing","153_browser_worker_submission_attempts","154_browser_worker_working_hours","155_browser_worker_employer_receipts","165_ae_live_browser_handoff","167_ats_preparation_worker_origins","156_candidate_application_team","159_job_easy_apply_checks","169_global_application_answers","170_parked_browser_handoffs"]) {
      await db.client.query(await readFile("sql/neon_fixes/"+file+".sql","utf8"));
    }
    const originalAgeMigration = await readFile("sql/neon_fixes/160_easy_apply_original_posting_age.sql", "utf8");
    await db.client.query(originalAgeMigration.replaceAll("public.job_easy_apply_checks", `${schema}.job_easy_apply_checks`));
    await db.client.query(`CREATE TABLE ai_automations(id text PRIMARY KEY,group_label text);
      INSERT INTO ai_automations(id,group_label) VALUES
        ('ai_apply_answer_matcher','AI Apply Agents'),('ai_apply_blocker_triage','AI Apply Agents'),
        ('ai_apply_destination_resolver','AI Apply Agents')`);
    await db.client.query(await readFile("sql/neon_fixes/174_ai_apply_agent_runtime.sql", "utf8"));
    await db.client.query(await readFile("sql/neon_fixes/175_ai_apply_ticket_timeline_outbox.sql", "utf8"));
    await db.client.query(await readFile("sql/neon_fixes/180_ai_apply_ticket_event_idempotency.sql", "utf8"));
    await db.client.query(await readFile("sql/neon_fixes/181_ai_apply_answer_match_decisions.sql", "utf8"));
    await db.client.query(await readFile("sql/neon_fixes/189_job_platform_registry.sql", "utf8"));
    await db.client.query(await readFile("sql/neon_fixes/190_portal_coverage.sql","utf8"));
    await db.client.query(await readFile("sql/neon_fixes/191_job_application_routes.sql", "utf8"));
    await db.client.query(await readFile("sql/neon_fixes/192_application_route_queue_binding.sql", "utf8"));
    await db.client.query(await readFile("sql/neon_fixes/200_worker_ai_apply_concurrency.sql", "utf8"));
    await db.client.query(`CREATE TABLE application_proofs(id uuid PRIMARY KEY,application_id uuid REFERENCES applications(id),
      file_type text,file_url text,uploaded_by uuid,uploaded_at timestamptz DEFAULT now())`);
    // Exercise ordered installation and full replay, keeping downstream
    // wrappers and holds intact when earlier migrations are run again.
    for(let pass=0; pass<2; pass++){
      for(const migration of [
        "201_lab_worker_controls","202_ai_apply_interventions",
        "203_ai_apply_portal_grants","204_ai_apply_route_identity",
        "205_ai_apply_manual_packets","206_ai_apply_portal_inspection",
        "207_ai_apply_generic_permissions","208_ai_apply_question_links",
        "209_ai_apply_resumed_evidence","210_ai_apply_visual_policies",
        "211_ai_apply_visual_rounds","212_ai_apply_visual_reviews",
        "213_ai_apply_visual_cases","214_ai_apply_visual_controls",
        "215_ai_apply_review_proof","216_ai_apply_proof_evidence",
      ]) await db.client.query(await readFile("sql/neon_fixes/"+migration+".sql","utf8"));
    }
    await db.client.query("INSERT INTO candidates VALUES($1,'active','applying','Synthetic')",[candidate]);
    await db.client.query("INSERT INTO profiles(user_id,display_name,role,is_active) VALUES($1,'Fixture staff','manager',true)",[actor]);
    await db.client.query("INSERT INTO jobs(id,company,title,apply_url,source_url,is_active) VALUES($1,'Test company','Role','https://www.linkedin.com/jobs/view/12345/',null,true)",[job]);
    await db.client.query("INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,tailored_resume_version_id) VALUES($1,$2,$3,'ready_for_review','ready_for_review','in_progress','not_required',$4)",[app,candidate,job,resume]);
    await db.client.query("INSERT INTO target_jobs VALUES($1,$2,$3)",[target,candidate,job]);
    await db.client.query("INSERT INTO application_resume_versions VALUES($1,$2,$3,$4,$5,NULL,'approved')",[resume,candidate,app,job,target]);
    await db.client.query("INSERT INTO application_resume_exports VALUES($1,$2,$3,'created','pdf',$4,60,'r2',null,'fixture.pdf',now(),now())",[pdf,app,resume,"c".repeat(64)]);
    await db.client.query("INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by) VALUES($1,'Test PC',$2,$3)",[worker,createHash("sha256").update(key).digest("hex"),actor]);
  });

  it("restricts ticket explanations to staff, honors pause and keeps responses private", async () => {
    const { GET } = await import("@/app/api/ai-apply-queue/[id]/readiness/route");
    const readTicket = (id:string) => GET(new Request("http://127.0.0.1/"),{params:{id}});
    const login = vi.spyOn(auth,"requireCurrentUser").mockResolvedValue({
      context: null, response: new NextResponse(null,{status:403}),
    });
    const controls = await import("@/server/services/automationControls");
    const paused = vi.spyOn(controls,"isAiApplyPaused").mockResolvedValue(true);
    try {
      expect((await readTicket("invalid")).status).toBe(403);
      expect(login).toHaveBeenCalledWith(auth.APPLICATION_WORKER_ROLES);
      login.mockResolvedValue({context:{profile:{user_id:actor,role:"manager"}} as NonNullable<Awaited<ReturnType<typeof auth.requireCurrentUser>>["context"]>,response:null});
      expect((await readTicket("invalid")).status).toBe(400);
      expect((await readTicket(randomUUID())).status).toBe(404);
      const result = await readTicket(app);
      expect(result.headers.get("cache-control")).toContain("no-store");
      expect(await result.json()).toMatchObject({reason:"automation_paused",owner:"Automation manager",source:"www.linkedin.com"});
      vi.stubEnv("AI_APPLY_QUEUE_ENABLED","false");
      expect((await readTicket(app)).status).toBe(404);
    } finally {
      vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true");
      login.mockRestore();
      paused.mockRestore();
    }
  });

  it("explains Ready without dispatch, rendering, repairs or handoff writes", async () => {
    const client = db.client!;
    const { explainPreparation } = await import("@/server/services/aiApplyRoutingService");
    await client.query("BEGIN READ ONLY");
    try {
      expect(await explainPreparation(app)).toMatchObject({reason:"ticket_not_ready"});
    } finally { await client.query("ROLLBACK"); }

    await client.query("BEGIN");
    try {
      await client.query("UPDATE applications SET application_stage='ready_for_application',ae_reviewed_at=now(),ae_reviewed_by_user_id=$1 WHERE id=$2",[actor,app]);
      await client.query(`UPDATE browser_worker_queue_workers SET advertised_candidate_ids=ARRAY[$1::uuid],
        browser_submission_origins=ARRAY['https://www.linkedin.com'],last_seen_at=now() WHERE id=$2`,[candidate,worker]);
      expect(await explainPreparation(app)).toMatchObject({reason:null, owner:"Lab worker", checks:{pdf:true,review:true,workers:1}});
      const cases = [
        ["applications SET status='applied'","ticket_not_ready"],
        ["applications SET applied_at=now()","ticket_not_ready"],
        ["applications SET ae_applied_at=now()","ticket_not_ready"],
        ["applications SET source_type='custom_interview'","ticket_not_ready"],
        ["applications SET ae_reviewed_at=null","review_incomplete"],
        ["applications SET review_status='pending'","review_incomplete"],
        ["applications SET ae_reviewed_by_user_id=null","reviewer_unavailable"],
        ["candidates SET status='inactive'","candidate_inactive"],
        ["candidates SET pipeline_stage='new'","candidate_not_applying"],
        ["jobs SET is_active=false","posting_closed"],
        ["jobs SET company=''","posting_company_unverified"],
        ["jobs SET apply_url=null","posting_url_missing"],
        ["jobs SET apply_url='https://example.org/new'","unsupported_platform"],
        ["application_resume_versions SET status='draft'","approved_pdf_unavailable"],
        ["application_resume_versions SET candidate_id=null","approved_pdf_unavailable"],
        ["application_resume_exports SET file_path=null","approved_pdf_unavailable"],
        ["browser_worker_queue_workers SET revoked_at=now()","linkedin_submit_worker_unavailable"],
        ["browser_worker_queue_workers SET next_claim_at=now()+interval '1 hour'","worker_scheduled"],
      ];
      for (const [change,reason] of cases) {
        await client.query("SAVEPOINT scenario");
        await client.query("UPDATE "+change);
        expect((await explainPreparation(app)).reason, change).toBe(reason);
        await client.query("ROLLBACK TO scenario");
      }
      vi.stubEnv("AI_APPLY_ROLLOUT","off");
      expect((await explainPreparation(app)).reason).toBe("pilot_not_enrolled");
      vi.stubEnv("AI_APPLY_ROLLOUT","all");
      vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED","true");
      expect((await explainPreparation(app)).reason).toBe("application_route_unresolved");
      vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED","false");
      await client.query(`INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason)
        VALUES($1,$2,'fixture:manual','manual_takeover')`,[app,actor]);
      expect(await explainPreparation(app)).toMatchObject({reason:"manual_takeover",owner:"AE"});
      for (const table of ["browser_worker_queue_jobs","browser_worker_queue_handoffs","browser_worker_submission_attempts"]) {
        expect((await client.query("SELECT * FROM "+table)).rows).toHaveLength(0);
      }
    } finally {
      await client.query("ROLLBACK");
      vi.stubEnv("AI_APPLY_ROLLOUT","all");
      vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED","false");
    }
  });

  it("shows live capacity and the existing request without revealing another candidate", async () => {
    const { explainPreparation } = await import("@/server/services/aiApplyRoutingService");
    const f = await resetFixture("unused",false);
    const client = db.client!;
    await client.query("BEGIN");
    try {
      await client.query(`UPDATE browser_worker_queue_jobs SET status='leased',attempt=1,profile_version='reset-test',
        lease_token_hash=repeat('a',64),lease_expires_at=now()+interval '5 minutes' WHERE id=$1`,[f.run]);
      await client.query("UPDATE applications SET application_stage='ready_for_application',ae_reviewed_at=now(),ae_reviewed_by_user_id=$1 WHERE id=$2",[actor,app]);
      await client.query("UPDATE browser_worker_queue_workers SET advertised_candidate_ids=array_append(advertised_candidate_ids,$1::uuid),last_seen_at=now() WHERE id=$2",[candidate,f.pc]);
      const busy = await explainPreparation(app);
      expect(busy).toMatchObject({reason:"worker_busy",owner:"Lab worker"});
      for (const id of [f.owner,f.pc,f.ticket,f.workerKey,f.exportId]) expect(JSON.stringify(busy)).not.toContain(id);
      expect((await explainPreparation(f.ticket)).reason).toBe("existing_worker_request");
      await client.query("UPDATE browser_worker_queue_workers SET max_ai_apply_concurrent_jobs=2 WHERE id=$1",[f.pc]);
      expect((await explainPreparation(app)).reason).toBeNull();
    } finally {
      await client.query("ROLLBACK");
      // resetFixture routes in its own committed transaction. Remove only that fixture.
      await client.query("DELETE FROM applications WHERE id=$1",[f.ticket]);
      await client.query("DELETE FROM application_resume_exports WHERE id=$1",[f.exportId]);
      await client.query("DELETE FROM application_resume_versions WHERE id=$1",[f.version]);
      await client.query("DELETE FROM target_jobs WHERE id=$1",[f.lane]);
      await client.query("DELETE FROM jobs WHERE id=$1",[f.posting]);
      await client.query("DELETE FROM candidates WHERE id=$1",[f.owner]);
      await client.query("DELETE FROM browser_worker_queue_workers WHERE id=$1",[f.pc]);
    }
  });

  it("keeps route, worker-result, and review writes working when event migrations are missing", async () => {
    const client = db.client!;
    const previousDatabaseUrl = process.env.DATABASE_URL;
    const isolatedUrl = new URL(url!);
    isolatedUrl.searchParams.set("options", `-c search_path=${schema}, public`);
    vi.stubEnv("DATABASE_URL", isolatedUrl.toString());
    await client.query("DROP TABLE ai_apply_outbox CASCADE; DROP TABLE ai_apply_ticket_events CASCADE; DROP TABLE ai_apply_agent_settings CASCADE");
    let fixtureIds: { owner: string; posting: string; ticket: string; version: string; exportId: string; lane: string } | null = null;
    try {
      const f = await resetFixture("unsupported_open_control", false);
      fixtureIds = { owner: f.owner, posting: f.posting, ticket: f.ticket, version: f.version, exportId: f.exportId, lane: f.lane };
      expect(f.run).toBeTruthy();
      const claim = await pollResetPool(f.workerKey, f.owner);
      expect(claim?.requestId).toBe(f.run);
      const result = await recordBrowserQueueResult(new Request("http://127.0.0.1/result", { headers: {
        Authorization: "Bearer " + f.workerKey, "x-browser-worker-lease": claim!.leaseToken,
      } }), claim!.requestId, { status: "needs_human", reason: "captcha_required" });
      expect(result).toMatchObject({ requestId: f.run, duplicate: false });
      expect((await client.query("SELECT status FROM browser_worker_queue_jobs WHERE id=$1", [f.run])).rows[0].status).toBe("needs_human");

      const reviewed = await updateApplication(f.ticket, {
        review_status: "not_required",
        ae_reviewed_at: new Date().toISOString(), ae_reviewed_by_user_id: actor,
      });
      expect(reviewed.ae_reviewed_by_user_id).toBe(actor);
      expect((await client.query(`SELECT requested_by,reason FROM browser_worker_queue_handoffs WHERE application_id=$1`, [f.ticket])).rows)
        .toEqual([{ requested_by: actor, reason: "review_handoff_pending" }]);
      expect((await client.query(`SELECT to_regclass('ai_apply_ticket_events') AS events,
        to_regclass('ai_apply_outbox') AS outbox, to_regclass('ai_apply_agent_settings') AS settings`)).rows[0])
        .toEqual({ events: null, outbox: null, settings: null });
    } finally {
      try {
        if (fixtureIds) {
          const ids = fixtureIds;
          await client.query("DELETE FROM browser_worker_queue_jobs WHERE application_id=$1", [ids.ticket]);
          await client.query("DELETE FROM browser_worker_queue_handoffs WHERE application_id=$1", [ids.ticket]);
          await client.query("DELETE FROM browser_worker_queue_routing_events WHERE application_id=$1", [ids.ticket]);
          await client.query("DELETE FROM application_resume_exports WHERE application_id=$1", [ids.ticket]);
          await client.query("DELETE FROM application_resume_versions WHERE id=$1", [ids.version]);
          await client.query("DELETE FROM target_jobs WHERE id=$1", [ids.lane]);
          await client.query("DELETE FROM applications WHERE id=$1", [ids.ticket]);
          await client.query("DELETE FROM jobs WHERE id=$1", [ids.posting]);
          await client.query("DELETE FROM candidates WHERE id=$1", [ids.owner]);
        }
      } finally {
        await client.query(`CREATE TABLE ai_apply_agent_settings(automation_id text PRIMARY KEY REFERENCES ai_automations(id), mode text NOT NULL);
          INSERT INTO ai_apply_agent_settings(automation_id,mode) VALUES ('ai_apply_answer_matcher','shadow'),('ai_apply_blocker_triage','shadow')
          ON CONFLICT(automation_id) DO NOTHING`);
        await client.query(await readFile("sql/neon_fixes/175_ai_apply_ticket_timeline_outbox.sql", "utf8"));
        await client.query(await readFile("sql/neon_fixes/180_ai_apply_ticket_event_idempotency.sql", "utf8"));
        await client.query(await readFile("sql/neon_fixes/181_ai_apply_answer_match_decisions.sql", "utf8"));
        if (previousDatabaseUrl === undefined) vi.stubEnv("DATABASE_URL", undefined);
        else vi.stubEnv("DATABASE_URL", previousDatabaseUrl);
      }
    }
  });

  it("fails open when event tables exist but migration 180's idempotency index is missing", async () => {
    const client = db.client!;
    const previousDatabaseUrl = process.env.DATABASE_URL;
    const isolatedUrl = new URL(url!);
    isolatedUrl.searchParams.set("options", `-c search_path=${schema}, public`);
    isolatedUrl.searchParams.set("application_name", "ai-apply-without-migration-180");
    vi.stubEnv("DATABASE_URL", isolatedUrl.toString());
    await client.query("DROP INDEX ai_apply_ticket_events_idempotency_key_idx");
    let fixtureIds: { owner: string; posting: string; ticket: string; version: string; exportId: string; lane: string } | null = null;
    try {
      const f = await resetFixture("unsupported_open_control", false);
      fixtureIds = { owner: f.owner, posting: f.posting, ticket: f.ticket, version: f.version, exportId: f.exportId, lane: f.lane };
      expect(f.run).toBeTruthy();
      const claim = await pollResetPool(f.workerKey, f.owner);
      expect(claim?.requestId).toBe(f.run);
      const result = await recordBrowserQueueResult(new Request("http://127.0.0.1/result", { headers: {
        Authorization: "Bearer " + f.workerKey, "x-browser-worker-lease": claim!.leaseToken,
      } }), claim!.requestId, { status: "needs_human", reason: "captcha_required" });
      expect(result).toMatchObject({ requestId: f.run, duplicate: false });
      const reviewed = await updateApplication(f.ticket, {
        review_status: "not_required", ae_reviewed_at: new Date().toISOString(), ae_reviewed_by_user_id: actor,
      });
      expect(reviewed.ae_reviewed_by_user_id).toBe(actor);
      expect((await client.query("SELECT count(*)::int AS count FROM ai_apply_ticket_events")).rows[0].count).toBe(0);
      expect((await client.query("SELECT status FROM browser_worker_queue_jobs WHERE id=$1", [f.run])).rows[0].status).toBe("needs_human");
    } finally {
      try {
        if (fixtureIds) {
          const ids = fixtureIds;
          await client.query("DELETE FROM browser_worker_queue_jobs WHERE application_id=$1", [ids.ticket]);
          await client.query("DELETE FROM browser_worker_queue_handoffs WHERE application_id=$1", [ids.ticket]);
          await client.query("DELETE FROM browser_worker_queue_routing_events WHERE application_id=$1", [ids.ticket]);
          await client.query("DELETE FROM application_resume_exports WHERE application_id=$1", [ids.ticket]);
          await client.query("DELETE FROM application_resume_versions WHERE id=$1", [ids.version]);
          await client.query("DELETE FROM target_jobs WHERE id=$1", [ids.lane]);
          await client.query("DELETE FROM applications WHERE id=$1", [ids.ticket]);
          await client.query("DELETE FROM jobs WHERE id=$1", [ids.posting]);
          await client.query("DELETE FROM candidates WHERE id=$1", [ids.owner]);
        }
      } finally {
        await client.query(await readFile("sql/neon_fixes/180_ai_apply_ticket_event_idempotency.sql", "utf8"));
        await client.query(await readFile("sql/neon_fixes/181_ai_apply_answer_match_decisions.sql", "utf8"));
        if (previousDatabaseUrl === undefined) vi.stubEnv("DATABASE_URL", undefined);
        else vi.stubEnv("DATABASE_URL", previousDatabaseUrl);
      }
    }
  });

  it("shows exact native extension captures of any posting age with AI activity across all four supported platforms", async () => {
    const client = db.client!;
    const fixtures = [
      { name: "LinkedIn", platform: "linkedin", url: "https://www.linkedin.com/jobs/view/81234567/", mode: "native", reason: "staff_reset_waiting_worker" },
      { name: "Indeed", platform: "indeed", url: "https://www.indeed.com/viewjob?jk=0123456789abcdef", mode: "native", reason: "unsupported_platform" },
      { name: "Glassdoor", platform: "glassdoor", url: "https://www.glassdoor.com/job-listing/analyst?jl=8123456789", mode: "native", reason: "unsupported_platform" },
      { name: "SimplyHired", platform: "simplyhired", url: `https://www.simplyhired.com/job/Sh-${"b".repeat(51)}`, mode: "native", reason: "unsupported_platform" },
      { name: "Legacy capture without a date", platform: "linkedin", url: "https://www.linkedin.com/jobs/view/81234573/",
        mode: "native", originalAge: "1 day ago", reason: "staff_reset_waiting_worker" },
      { name: "External", url: "https://www.linkedin.com/jobs/view/81234568/", mode: "external", reason: "unsupported_platform" },
      { name: "Old listing", platform: "linkedin", url: "https://www.linkedin.com/jobs/view/81234569/", mode: "native", old: true, reason: "staff_reset_waiting_worker" },
      { name: "Wrong ID", url: "https://www.linkedin.com/jobs/view/81234570/", observedUrl: "https://www.linkedin.com/jobs/view/81234571/", mode: "native", reason: "unsupported_platform" },
      { name: "No activity", url: "https://www.linkedin.com/jobs/view/81234572/", mode: "native" },
      { name: "Undated listing", url: "https://www.linkedin.com/jobs/view/81234574/", mode: "native", undated: true },
    ];
    vi.stubEnv("EASY_APPLY_TAGS_ENABLED", "true");
    const extensionLogin = vi.spyOn(extensionAuth, "authenticateExtension").mockResolvedValue({
      key: { id: randomUUID(), label: "Test extension", scopes: [extensionAuth.EXTENSION_SCOPES.jobCapture], candidate_id: null, owner_user_id: actor },
    });
    const applicationLogin = vi.spyOn(auth, "requireCurrentUser").mockResolvedValue({
      context: { profile: { user_id: actor, role: "manager" } } as NonNullable<Awaited<ReturnType<typeof auth.requireCurrentUser>>["context"]>,
      response: null,
    });
    const activity = vi.spyOn(extensionActivity, "recordExtensionActivity").mockResolvedValue(undefined);
    // Use the real capture endpoint and tag write. Stub the unrelated job deduplication and enrichment pipeline.
    const creation = vi.spyOn(jobRepository, "createJob").mockImplementation(async (input) => {
      const result = await client.query<jobRepository.JobRow>(`INSERT INTO jobs(id,title,company,posted_at,apply_url,source_url,is_active)
        VALUES($1,$2,$3,$4,$5,$6,true) RETURNING *`, [randomUUID(), input.title, input.company, input.posted_at, input.apply_url, input.source_url]);
      return { status: "created", job: result.rows[0] };
    });

    await client.query("BEGIN");
    try {
      // Supply only the ordinary queue read columns, taking worker/route tables from migrations.
      await client.query(`ALTER TABLE candidates ADD COLUMN resume_url text, ADD COLUMN resume_filename text,
        ADD COLUMN avatar_url text;
        ALTER TABLE jobs ADD COLUMN work_mode text,
        ADD COLUMN job_category text, ADD COLUMN category_relevance_score numeric, ADD COLUMN eligibility_restricted boolean,
        ADD COLUMN requires_citizenship boolean, ADD COLUMN citizenship_countries text[], ADD COLUMN export_control_restricted boolean,
        ADD COLUMN eligibility_restriction_evidence jsonb;
        ALTER TABLE applications ADD COLUMN priority text, ADD COLUMN assigned_by text, ADD COLUMN assigned_by_user_id uuid,
        ADD COLUMN assignment_note text, ADD COLUMN assignment_due_at date, ADD COLUMN review_note text,
        ADD COLUMN reviewed_at timestamptz, ADD COLUMN IF NOT EXISTS next_action text, ADD COLUMN notes text, ADD COLUMN proof_url text,
        ADD COLUMN proof_filename text, ADD COLUMN proof_uploaded_at timestamptz, ADD COLUMN IF NOT EXISTS ae_stage_updated_at timestamptz,
        ADD COLUMN IF NOT EXISTS ae_stage_updated_by_user_id uuid, ADD COLUMN IF NOT EXISTS ae_stage_updated_by_name text, ADD COLUMN ae_reviewed_by_name text,
        ADD COLUMN IF NOT EXISTS ae_applied_by_user_id uuid, ADD COLUMN IF NOT EXISTS ae_applied_by_name text, ADD COLUMN IF NOT EXISTS application_stage_changed_at timestamptz,
        ADD COLUMN resume_generation_status text, ADD COLUMN created_at timestamptz DEFAULT now();
        ALTER TABLE application_ai_workflows ADD COLUMN application_id uuid, ADD COLUMN status text, ADD COLUMN current_stage text,
        ADD COLUMN updated_at timestamptz, ADD COLUMN created_at timestamptz;
        ALTER TABLE application_resume_versions ADD COLUMN title text, ADD COLUMN base_resume_id uuid, ADD COLUMN one_page_fit_score numeric,
        ADD COLUMN page_fit_metrics jsonb, ADD COLUMN updated_at timestamptz;
        CREATE TABLE application_ai_artifacts(id uuid, workflow_id uuid, automation_id text, created_at timestamptz, data jsonb);`);
      await client.query(await readFile("sql/neon_fixes/137_application_resume_qc.sql", "utf8"));
      const [dates] = (await client.query("SELECT (current_date-2)::text AS recent, (current_date-90)::text AS old")).rows;
      const unrelatedBefore = (await client.query("SELECT to_jsonb(a) AS value FROM applications a WHERE id=$1", [app])).rows;
      const anotherCandidate = randomUUID();
      await client.query("INSERT INTO candidates(id,status,pipeline_stage,name) VALUES($1,'active','applying','Another candidate')", [anotherCandidate]);
      const newTicketIds: string[] = [];
      for (const [index, fixture] of fixtures.entries()) {
        const request = new NextRequest("http://127.0.0.1/api/extension/v1/capture-job", {
          method: "POST",
          headers: { "content-type": "application/json", "x-talentos-client": "easy-apply-fixture", "idempotency-key": randomUUID() },
          body: JSON.stringify({ title: fixture.name, company: "Fixture company", jdText: "Test role description.",
            applyUrl: fixture.url, sourceUrl: fixture.url,
            postedAt: fixture.originalAge || fixture.undated ? null : fixture.old ? dates.old : dates.recent,
            applyRoute: { postingUrl: fixture.observedUrl ?? fixture.url, mode: fixture.mode, originalAge: fixture.originalAge } }),
        });
        const response = await captureExtensionJob(request);
        const captured = await response.json();
        expect(response.status, JSON.stringify(captured)).toBe(201);
        expect(captured.applyRouteRecorded).toBe(!fixture.observedUrl);
        await client.query("UPDATE jobs SET job_number=$2 WHERE id=$1", [captured.jobId, 90000 + index]);
        if (fixture.originalAge || fixture.undated) {
          const stored = await client.query("SELECT posted_at FROM jobs WHERE id=$1", [captured.jobId]);
          expect(stored.rows[0].posted_at).toBeNull();
        }
        const ticket = randomUUID();
        newTicketIds.push(ticket);
        await client.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status)
          VALUES($1,$2,$3,'ready_for_application','ready_for_application','assigned','approved')`,
        [ticket, fixture.originalAge ? anotherCandidate : candidate, captured.jobId]);
        if (fixture.reason) await client.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason) VALUES($1,$2,$3)", [ticket, actor, fixture.reason]);
      }

      const visible = await Promise.all([1, 2, 3].map(async (page) => {
        const res = await readApplicationQueue(new NextRequest(`http://127.0.0.1/api/application-queue?view=ai_apply_easy&pageSize=2&page=${page}`));
        const body = await res.json();
        expect(res.status, JSON.stringify(body)).toBe(200);
        expect(body).toMatchObject({ total: 6, easyApplyTagsEnabled: true });
        return body.items;
      }));
      expect(visible.flat()).toHaveLength(6);
      expect(visible.flat()[0].ai_apply).not.toHaveProperty("handoff");
      const previousView=process.env.AI_APPLY_HANDOFF_VIEW_V1;
      try{
        vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1","true");
        const extra=await readApplicationQueue(new NextRequest("http://127.0.0.1/api/application-queue?view=ai_apply_easy&pageSize=10"));
        const summary=await extra.json();
        expect(extra.status,JSON.stringify(summary)).toBe(200);
        expect(summary).toMatchObject({total:6,handoffViewEnabled:true});
        expect(summary.items.map((i:{id:string})=>i.id)).toEqual(visible.flat().map(i=>i.id));
        for(const item of summary.items) expect(item.ai_apply.handoff.stage).toBeTruthy();
        const byStage=()=>readApplicationQueue(new NextRequest("http://127.0.0.1/api/application-queue?view=ai_apply_easy&action=portal_review&pageSize=1"));
        const filtered=await (await byStage()).json();
        expect(filtered.total).toBe(3);
        expect(filtered.items).toHaveLength(1);
        expect(filtered.items[0].ai_apply.handoff.stage).toBe("portal_review");
        vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1",undefined);
        expect(await (await byStage()).json()).toMatchObject({items:[],total:0});
      }finally{vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1",previousView);}
      for (const { name, platform, reason } of fixtures.filter(fixture => fixture.platform)) {
        expect(visible.flat()).toContainEqual(expect.objectContaining({
          jobs: expect.objectContaining({ title: name, easy_apply: expect.objectContaining({ platform, mode: "native" }) }),
          ai_apply: expect.objectContaining({ reason, status: reason === "staff_reset_waiting_worker" ? "queued" : "routing_blocked" }),
        }));
      }
      const linkedIn = await readApplicationQueue(new NextRequest(
        "http://127.0.0.1/api/application-queue?view=ai_apply_easy&timeline=7d&source=linkedin&pageSize=1",
      ));
      const linkedInRows = await linkedIn.json();
      expect(linkedIn.status, JSON.stringify(linkedInRows)).toBe(200);
      expect(linkedInRows.total).toBe(fixtures.filter(fixture => fixture.platform === "linkedin").length);
      expect(linkedInRows.items).toMatchObject([{ jobs: { source: "linkedin", source_url: expect.stringContaining("linkedin.com/jobs/view/") } }]);
      const candidateRows = await readApplicationQueue(new NextRequest(
        `http://127.0.0.1/api/application-queue?view=ai_apply_easy&source=linkedin&candidateId=${anotherCandidate}`,
      ));
      expect(await candidateRows.json()).toMatchObject({
        total: 1,
        items: [{ candidate_id: anotherCandidate, jobs: { title: "Legacy capture without a date" } }],
      });
      const ordinaryQueue = await readApplicationQueue(new NextRequest("http://127.0.0.1/api/application-queue?search=No+activity"));
      expect(await ordinaryQueue.json()).toMatchObject({ total: 1, items: [{ jobs: { easy_apply: { mode: "native" } }, ai_apply: null }] });
      const undatedJobNumber = 90000 + fixtures.findIndex(fixture => fixture.undated);
      const jobLookup = await readApplicationQueue(new NextRequest(`http://127.0.0.1/api/application-queue?search=J%23${undatedJobNumber}`));
      expect(await jobLookup.json()).toMatchObject({
        total: 1,
        items: [{ jobs: { job_number: undatedJobNumber, easy_apply: { mode: "native", platform: "linkedin" } } }],
      });
      expect((await client.query("SELECT to_jsonb(a) AS value FROM applications a WHERE id=$1", [app])).rows).toEqual(unrelatedBefore);
      expect((await client.query(`SELECT count(*)::int AS count FROM applications a WHERE a.id=ANY($1::uuid[])
        AND (a.application_stage<>'ready_for_application' OR a.applied_at IS NOT NULL OR a.ae_applied_at IS NOT NULL
          OR EXISTS (SELECT FROM browser_worker_submission_attempts s WHERE s.application_id=a.id))`, [newTicketIds])).rows[0].count).toBe(0);
    } finally {
      await client.query("ROLLBACK");
      creation.mockRestore();
      activity.mockRestore();
      applicationLogin.mockRestore();
      extensionLogin.mockRestore();
      vi.stubEnv("EASY_APPLY_TAGS_ENABLED", undefined);
    }
  });

  it("accepts an answer matcher suggestion through the API, persists the fact, and requeues the held ticket exactly once", async () => {
    const client = db.client!;
    const f = await resetFixture("missing_required_answers", false);
    const suggestionRun = randomUUID();
    const sourceFactId = randomUUID();
    try {
    const question = "Can you work the posted schedule?";
    const claim = await pollResetPool(f.workerKey, f.owner);
    expect(claim?.requestId).toBe(f.run);
    await recordBrowserQueueResult(new Request("http://127.0.0.1/result", { headers: {
      Authorization: "Bearer " + f.workerKey, "x-browser-worker-lease": claim!.leaseToken,
    }}), f.run, { status: "needs_human", reason: "missing_required_answers", missingQuestions: [question] });
    await client.query("UPDATE applications SET assigned_to_user_id=$2 WHERE id=$1", [f.ticket, actor]);
    await client.query(`INSERT INTO candidate_application_facts(id,revision,candidate_id,section,question,question_key,
      value_kind,disposition,answer_value,source_kind,source_ref,created_by_user_id,review_state,reviewed_by_user_id,reviewed_at)
      VALUES($1,1,$2,'Screening','Available for posted schedule?','available for posted schedule?',
        'boolean','known','true'::jsonb,'document','fixture-approved-answer',$3,'approved',$3,now())`, [sourceFactId, f.owner, actor]);
    const suggestionId = randomUUID();
    await client.query(`INSERT INTO ai_apply_agent_runs(id,automation_id,application_id,candidate_id,mode,prompt_version,outcome,summary)
      VALUES($1,'ai_apply_answer_matcher',$2,$3,'shadow','fixture','ok','{}')`, [suggestionRun, f.ticket, f.owner]);
    await client.query(`INSERT INTO ai_apply_agent_suggestions(id,run_id,automation_id,application_id,candidate_id,kind,payload,evidence,status)
      VALUES($1,$2,'ai_apply_answer_matcher',$3,$4,'answer_match',$5,'{}','proposed')`,
      [suggestionId, suggestionRun, f.ticket, f.owner, JSON.stringify({ matches: [`0|${sourceFactId}||1|0.99`] })]);

    const login = vi.spyOn(auth, "requireCurrentUser").mockResolvedValue({
      context: { user: { id: actor }, profile: { user_id: actor, role: "application_engineer", role_variant: "application_engineer_grunter", is_active: true } },
      response: null,
    } as any);
    const send = () => approveAiApplyAnswer(new Request(`http://127.0.0.1/api/applications/${f.ticket}/ai-apply-answer`, {
      method: "POST", headers: { Origin: "http://127.0.0.1", "Content-Type": "application/json" },
      body: JSON.stringify({ question, valueType: "boolean", answer: true, runId: f.run, answerMatchRunId: suggestionRun,
        applyGlobally: false, answerMatchSuggestionId: suggestionId, answerMatchIndex: 0,
        answerMatchSourceType: "candidate_fact", answerMatchSourceId: sourceFactId }),
    }), { params: { id: f.ticket } });

    try {
      const tampered = await approveAiApplyAnswer(new Request(`http://127.0.0.1/api/applications/${f.ticket}/ai-apply-answer`, {
        method: "POST", headers: { Origin: "http://127.0.0.1", "Content-Type": "application/json" },
        body: JSON.stringify({ question, valueType: "boolean", answer: false, runId: f.run, answerMatchRunId: suggestionRun,
          applyGlobally: false, answerMatchSuggestionId: suggestionId, answerMatchIndex: 0,
          answerMatchSourceType: "candidate_fact", answerMatchSourceId: sourceFactId }),
      }), { params: { id: f.ticket } });
      expect(tampered.status).toBe(409);
      expect((await client.query("SELECT count(*)::int AS n FROM candidate_application_facts WHERE candidate_id=$1 AND question=$2",
        [f.owner, question])).rows[0].n).toBe(0);

      const first = await send();
      expect(first.status, await first.clone().text()).toBe(200);
      expect(await first.json()).toMatchObject({ approved: true });
      expect((await client.query(`SELECT answer_value,review_state,reviewed_by_user_id FROM candidate_application_facts
        WHERE candidate_id=$1 AND question=$2`, [f.owner, question])).rows)
        .toEqual([{ answer_value: true, review_state: "approved", reviewed_by_user_id: actor }]);
      expect((await client.query("SELECT status,decided_by FROM ai_apply_agent_suggestions WHERE id=$1", [suggestionId])).rows)
        .toEqual([{ status: "accepted", decided_by: actor }]);
      expect((await client.query("SELECT suggestion_id,match_index,source_type,source_id,decided_by FROM ai_apply_answer_match_decisions WHERE suggestion_id=$1",
        [suggestionId])).rows).toEqual([{ suggestion_id: suggestionId, match_index: 0, source_type: "candidate_fact",
          source_id: sourceFactId, decided_by: actor }]);

      const firstReplacement = (await client.query(`SELECT id,status FROM browser_worker_queue_jobs
        WHERE application_id=$1 AND id<>$2 ORDER BY created_at DESC,id DESC LIMIT 1`, [f.ticket, f.run])).rows[0];
      expect(firstReplacement).toMatchObject({ status: "queued" });
      expect(firstReplacement.id).toBeTruthy();
      const totalRuns = (await client.query("SELECT count(*)::int AS n FROM browser_worker_queue_jobs WHERE application_id=$1", [f.ticket])).rows[0].n;

      const retry = await send();
      expect(retry.status).toBe(200);
      expect(await retry.json()).toMatchObject({ approved: true, idempotent: true });
      expect((await client.query("SELECT count(*)::int AS n FROM browser_worker_queue_jobs WHERE application_id=$1", [f.ticket])).rows[0].n)
        .toBe(totalRuns);
      expect((await client.query("SELECT count(*)::int AS n FROM candidate_application_facts WHERE candidate_id=$1 AND question=$2", [f.owner, question])).rows[0].n)
        .toBe(1);

      const unassignedAe = randomUUID();
      await client.query("UPDATE applications SET assigned_to_user_id=NULL WHERE id=$1", [f.ticket]);
      login.mockResolvedValue({
        context: { user: { id: unassignedAe }, profile: { user_id: unassignedAe, role: "application_engineer", role_variant: "application_engineer_grunter", is_active: true } },
        response: null,
      } as any);
      const forbidden = await send();
      expect(forbidden.status).toBe(403);
      expect((await client.query("SELECT count(*)::int AS n FROM browser_worker_queue_jobs WHERE application_id=$1", [f.ticket])).rows[0].n)
        .toBe(totalRuns);
    } finally {
      login.mockRestore();
    }
    } finally {
      await client.query("DELETE FROM browser_worker_queue_jobs WHERE application_id=$1", [f.ticket]);
      await client.query("DELETE FROM browser_worker_queue_handoffs WHERE application_id=$1", [f.ticket]);
      await client.query("DELETE FROM browser_worker_queue_routing_events WHERE application_id=$1", [f.ticket]);
      await client.query("DELETE FROM notifications WHERE entity_id=$1", [f.ticket]);
      await client.query("DELETE FROM candidate_application_facts WHERE candidate_id=$1", [f.owner]);
      await client.query("DELETE FROM ai_apply_agent_runs WHERE id=$1", [suggestionRun]);
      await client.query("DELETE FROM application_resume_exports WHERE application_id=$1", [f.ticket]);
      await client.query("DELETE FROM application_resume_versions WHERE id=$1", [f.version]);
      await client.query("DELETE FROM target_jobs WHERE id=$1", [f.lane]);
      await client.query("DELETE FROM applications WHERE id=$1", [f.ticket]);
      await client.query("DELETE FROM browser_worker_queue_workers WHERE id=$1", [f.pc]);
      await client.query("DELETE FROM jobs WHERE id=$1", [f.posting]);
      await client.query("DELETE FROM candidates WHERE id=$1", [f.owner]);
    }
  });
  afterAll(async () => {
    try { if (db.client) await db.client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
    finally { await db.client?.end(); vi.unstubAllEnvs(); }
  });

  it.each([
    { feature: "true", expected: "Old exact posting" },
    { feature: "false", expected: "Different posting" },
  ])("picks $expected first when Easy Apply tags are $feature", async ({ feature, expected }) => {
    const client = db.client!;
    const owner = randomUUID();
    const pcKey = "tbwq_" + createHash("sha256").update(randomUUID()).digest("hex");
    const fixtures = [
      { title: "Old exact posting", postingId: "12350", observedId: "12350", daysOld: 90, hoursSinceReview: 2 },
      { title: "Different posting", postingId: "12351", observedId: "12352", daysOld: 1, hoursSinceReview: 3 },
      { title: "Current exact posting", postingId: "12353", observedId: "12353", daysOld: 1, hoursSinceReview: 1 },
    ];
    await client.query("INSERT INTO candidates VALUES($1,'active','applying','Backlog fixture')", [owner]);
    await client.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,advertised_candidate_ids,browser_submission_origins)
      VALUES($1,'Backlog PC',$2,$3,ARRAY[$4::uuid],ARRAY['https://www.linkedin.com'])`,
    [randomUUID(), createHash("sha256").update(pcKey).digest("hex"), actor, owner]);
    for (const { title, postingId, observedId, daysOld, hoursSinceReview } of fixtures) {
      const jobId = randomUUID(), ticket = randomUUID(), version = randomUUID(), targetJob = randomUUID();
      await client.query(`INSERT INTO jobs(id,company,title,apply_url,source_url,is_active,posted_at) VALUES($1,'Test company',$2,$3,null,true,current_date-$4::int)`,
        [jobId, title, `https://www.linkedin.com/jobs/view/${postingId}/`, daysOld]);
      await client.query(`INSERT INTO job_easy_apply_checks(job_id,posting_key,mode,checked_by_user_id) VALUES($1,$2,'native',$3)`,
        [jobId, `linkedin:${observedId}`, actor]);
      await client.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,
        ae_reviewed_at,ae_reviewed_by_user_id,tailored_resume_version_id)
        VALUES($1,$2,$3,'ready_for_application','ready_for_application','assigned','approved',now()-$4::int*interval '1 hour',$5,$6)`,
      [ticket, owner, jobId, hoursSinceReview, actor, version]);
      await client.query("INSERT INTO target_jobs VALUES($1,$2,$3)", [targetJob, owner, jobId]);
      await client.query("INSERT INTO application_resume_versions VALUES($1,$2,$3,$4,$5,NULL,'approved')", [version, owner, ticket, jobId, targetJob]);
      await client.query(`INSERT INTO application_resume_exports VALUES($1,$2,$3,'created','pdf',repeat('c',64),60,'r2',null,'backlog.pdf',now(),now())`,
        [randomUUID(), ticket, version]);
    }
    vi.stubEnv("EASY_APPLY_TAGS_ENABLED", feature);
    try {
      const request = new Request("http://127.0.0.1/claims", { headers: { Authorization: `Bearer ${pcKey}` } });
      expect(await discoverReviewedTicket(request, { profiles: [{ candidateId: owner }] })).toBe(true);
      expect((await client.query(`SELECT j.title,q.status,a.application_stage,a.applied_at,
        NOT EXISTS (SELECT FROM browser_worker_submission_attempts s WHERE s.application_id=a.id) AS no_submission
        FROM browser_worker_queue_jobs q
        JOIN applications a ON a.id=q.application_id JOIN jobs j ON j.id=a.job_id WHERE a.candidate_id=$1`, [owner])).rows)
        .toEqual([{ title: expected, status: "queued", application_stage: "ready_for_application", applied_at: null, no_submission: true }]);
    } finally {
      vi.stubEnv("EASY_APPLY_TAGS_ENABLED", undefined);
      await client.query("DELETE FROM applications WHERE candidate_id=$1", [owner]);
    }
  });

  it("counts reviewed ready tickets by public hostname, reports posting-only and unknown links, and limits the ranked response", async () => {
    const client=db.client!;
    await client.query("BEGIN");
    try {
      await client.query(`CREATE TEMP TABLE site_samples ON COMMIT DROP AS SELECT n,gen_random_uuid() AS job,
        gen_random_uuid() AS app,gen_random_uuid() AS resume FROM generate_series(1,30) n;
        INSERT INTO jobs(id,company,title,is_active,apply_url,source_url)
        SELECT job,'Test','Role',n<>6,
          CASE WHEN n IN (1,2) THEN 'HTTPS://Careers.Example.Org:443/work?account=private-token'
               WHEN n=3 THEN 'https://user:password@wrong.example.org/value'
               WHEN n=4 THEN 'private-token'
               ELSE 'https://jobs'||n||'.example.org/jobs/1' END,
          CASE WHEN n=4 THEN 'mailto:person@example.org' WHEN n=3 THEN 'https://careers.example.org/posting'
               ELSE 'https://wrong.example.org/source' END FROM site_samples`);
      await client.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,status,review_status,ae_reviewed_at,
          applied_at,tailored_resume_version_id,source_type)
        SELECT app,$1,job,'ready_for_application','assigned',CASE WHEN n=5 THEN 'pending' ELSE 'approved' END,now(),
          CASE WHEN n=7 THEN now() END,resume,CASE WHEN n=9 THEN 'custom_interview' END FROM site_samples`,[candidate]);
      await client.query(`INSERT INTO application_resume_versions(id,candidate_id,application_id,job_id,target_job_id,status)
        SELECT resume,$1,app,job,job,'approved' FROM site_samples`,[candidate]);
      await client.query(`INSERT INTO application_resume_exports(id,application_id,resume_version_id,status,export_type,
          content_sha256,file_size_bytes,storage_provider,file_path,created_at)
        SELECT gen_random_uuid(),app,resume,'created','pdf',repeat('b',64),55,'r2','synthetic.pdf',now()
        FROM site_samples WHERE n<>8`);
      const report=await readAiApplySiteSummary();
      expect(report).toMatchObject({eligibleTickets:25,unknownTickets:1,siteCount:22});
      expect(report.sites).toHaveLength(20);
      expect(report.sites[0]).toEqual({host:"careers.example.org",tickets:3,fromApply:2,fromPosting:1});
      expect(JSON.stringify(report)).not.toMatch(/wrong\.example|private-token|password|person@|\/work/);
    } finally { await client.query("ROLLBACK"); }
  });

  it("records the routing event without dispatching an unsupported handler", async () => {
    const fixture = await resetFixture("unsupported_open_control", false);
    const event = (await db.client!.query(`SELECT id,event_type FROM ai_apply_ticket_events
      WHERE application_id=$1 AND request_id=$2`, [fixture.ticket, fixture.run])).rows[0];
    expect(event?.event_type).toBe("ticket_routed");
    expect((await db.client!.query(`SELECT automation_id,status FROM ai_apply_outbox WHERE event_id=$1`, [event.id])).rows)
      .toEqual([]);
  });

  it("keeps a reviewed ticket visible when no PC has offered its candidate, then isolates a retried ticket and restores a real blocker", async () => {
    const manager=randomUUID(), grunter=randomUUID(), secondGrunter=randomUUID(), other=randomUUID(), inactive=randomUUID();
    await db.client!.query("INSERT INTO profiles(user_id,role,role_variant,is_active) VALUES($1,'manager',null,true),($2,'application_engineer','application_engineer_grunter',true),($3,'application_engineer','application_engineer_grunter',true),($4,'admin',null,true),($5,'application_engineer','application_engineer_grunter',false)",[manager,grunter,secondGrunter,other,inactive]);
    await db.client!.query("INSERT INTO candidate_application_team(candidate_id,user_id,assignment_role) VALUES($1,$2,'manager'),($1,$3,'grunter'),($1,$4,'grunter'),($1,$5,'grunter')",[candidate,manager,grunter,secondGrunter,inactive]);
    const notices=async (link:string)=>(await db.client!.query("SELECT user_id,body,read_at FROM notifications WHERE link=$1 ORDER BY user_id",[link])).rows;
    const {statement,values}=applicationUpdateStatement(app,{ae_stage:"ready_for_application",application_stage:"ready_for_application",
      ae_reviewed_at:new Date().toISOString(),ae_reviewed_by_user_id:actor}, undefined, true);
    await db.client!.query(statement,values);
    expect((await db.client!.query("SELECT event_type FROM ai_apply_ticket_events WHERE application_id=$1",[app])).rows)
      .toEqual([{ event_type: "review_ready" }]);
    expect((await db.client!.query("SELECT count(*)::int AS count FROM ai_apply_outbox WHERE event_id IN (SELECT id FROM ai_apply_ticket_events WHERE application_id=$1)",[app])).rows[0].count).toBe(0);
    expect((await read()).details.reason).toBe("review_handoff_pending");
    await dispatchReviewedAiTicket(app);
    expect(await read()).toMatchObject({owned:false,details:{reason:"linkedin_submit_worker_unavailable",workerLabel:null}});
    const routingEvent=(await db.client!.query("SELECT id FROM browser_worker_queue_routing_events WHERE application_id=$1 AND reason='linkedin_submit_worker_unavailable'",[app])).rows[0].id;
    const runLink=aiApplyRunHref(routingEvent);
    const recipients=[manager,grunter,secondGrunter].sort();
    expect((await notices(runLink)).map(row=>row.user_id)).toEqual(recipients);
    expect((await notices(runLink))[0].body).toContain("LinkedIn submission enabled");
    await db.client!.query("UPDATE notifications SET read_at=now() WHERE user_id=$1",[manager]);
    await syncAiApplyStaffNotices({applications:[app]});
    expect((await notices(runLink)).map(row=>row.user_id)).toEqual(recipients);
    expect((await notices(runLink)).find(row=>row.user_id===manager).read_at).toBeTruthy();
    expect(await aiNoticeMembership(other)).toEqual([]);
    const event = (await db.client!.query("SELECT id FROM browser_worker_queue_routing_events WHERE application_id=$1 AND reason='linkedin_submit_worker_unavailable'", [app])).rows[0].id;
    expect(await getAiApplyRun(event)).toMatchObject({current:true, id:app, candidates:{id:candidate}, jobs:{id:job},
      ai_apply:{status:"routing_blocked", reason:"linkedin_submit_worker_unavailable", requestId:null}});
    expect(await getAiApplyRun(randomUUID())).toBeNull();
    await poll();
    expect((await listAiApplyCandidateWorkers(app)).workers).toEqual([{id:worker,label:"Test PC"}]);
    const opening=nextOpening();
    await availability(opening);
    const queued=await routeAiApplyTicket(app,actor,"retry");
    expect(queued.status).toBe("queued");
    expect(await getAiApplyRun(queued.requestId!)).toMatchObject({current:true, ai_apply:{status:"scheduled",workerLabel:"Test PC"}});
    expect(await getAiApplyRun(event)).toMatchObject({current:false, currentRunId:queued.requestId, ai_apply:{status:"routing_blocked", reason:"linkedin_submit_worker_unavailable"}});
    expect(await routeAiApplyTicket(app,actor,"retry")).toEqual(queued);
    const scheduled=await read();
    expect(scheduled).toMatchObject({owned:true,details:{status:"scheduled",workerLabel:"Test PC"}});
    expect(Date.parse(scheduled.details.nextPickupAt)).toBe(Date.parse(opening));
    expect(await poll()).toBeNull();
    expect((await db.client!.query(`SELECT (${manualApplyBlockedFor("a")}) AS held FROM applications a WHERE id=$1`,[app])).rows[0].held).toBe(true);
    await expect(availability(null,"tbwq_"+"0".repeat(64))).rejects.toMatchObject({status:401});
    expect((await read()).details.status).toBe("scheduled");
    await availability(null);
    expect((await read()).details.status).toBe("queued");
    await db.client!.query("UPDATE applications SET app_number=41157 WHERE id=$1",[app]);
    const claim=await poll();
    expect(claim).toMatchObject({requestId:queued.requestId,applicationNumber:41157});
    await db.client!.query("UPDATE applications SET app_number=NULL WHERE id=$1",[app]);
    expect(await read()).toMatchObject({owned:true,details:{status:"leased",startedAt:expect.any(String),workerLastSeenAt:expect.any(String)}});
    const workerResult = () => recordBrowserQueueResult(new Request("http://127.0.0.1/result",{
      headers:{Authorization:"Bearer "+key,"x-browser-worker-lease":claim!.leaseToken},
    }),claim!.requestId,{status:"needs_human",reason:"missing_required_answers",missingQuestions:["Work onsite?","Work weekends?"]});
    expect(await workerResult()).toMatchObject({duplicate:false});
    const storedResultEvents = await db.client!.query("SELECT id,event_type,payload FROM ai_apply_ticket_events WHERE request_id=$1 AND event_type='worker_result_stored'",[claim!.requestId]);
    expect(storedResultEvents.rows).toHaveLength(1);
    expect(storedResultEvents.rows[0].event_type).toBe("worker_result_stored");
    expect(JSON.stringify(storedResultEvents.rows[0].payload)).not.toContain("Work onsite?");
    expect(await getWorkerResultQuestions({ requestId: claim!.requestId, applicationId: app, candidateId: candidate }))
      .toEqual(["Work onsite?", "Work weekends?"]);
    const resultEventId = storedResultEvents.rows[0].id;
    expect((await db.client!.query("SELECT automation_id FROM ai_apply_outbox WHERE event_id=$1 ORDER BY automation_id",[resultEventId])).rows)
      .toEqual([{automation_id:"ai_apply_answer_matcher"},{automation_id:"ai_apply_blocker_triage"}]);
    expect(await workerResult()).toMatchObject({duplicate:true});
    expect((await db.client!.query("SELECT count(*)::int AS count FROM ai_apply_ticket_events WHERE request_id=$1 AND event_type='worker_result_stored'",[claim!.requestId])).rows[0].count).toBe(1);
    await expect(recordBrowserQueueResult(new Request("http://127.0.0.1/result",{
      headers:{Authorization:"Bearer "+key,"x-browser-worker-lease":claim!.leaseToken},
    }),claim!.requestId,{status:"failed",reason:"different_result"})).rejects.toMatchObject({status:409});
    expect((await db.client!.query("SELECT count(*)::int AS count FROM ai_apply_ticket_events WHERE request_id=$1",[claim!.requestId])).rows[0].count).toBe(2);
    expect(await read()).toMatchObject({owned:false,details:{reason:"missing_required_answers",missingQuestions:["Work onsite?","Work weekends?"]}});
    const answerLink=aiApplyAnswerHref(candidate,app,"Work onsite?");
    expect((await notices(answerLink)).map(row=>row.user_id)).toEqual(recipients);
    expect((await notices(answerLink))[0].body).toContain("Work onsite?");
    await db.client!.query("DELETE FROM candidate_application_team WHERE user_id=$1",[grunter]);
    expect(await aiNoticeMembership(grunter)).toEqual([]);
    await db.client!.query("UPDATE profiles SET is_active=true WHERE user_id=$1",[inactive]);
    await syncAiApplyStaffNotices({recipient:inactive,candidates:await aiNoticeMembership(inactive)});
    expect((await notices(answerLink)).map(row=>row.user_id)).toContain(inactive);
    expect((await notices(runLink)).map(row=>row.user_id)).not.toContain(inactive);
    await approveAiTicketAnswer(app,manager,{question:"Work onsite?", valueType:"boolean", answer:true});
    expect((await read()).details.requestId).toBe(queued.requestId);
    const remainingLink=aiApplyAnswerHref(candidate,app,"Work weekends?");
    const stillAssigned=[manager,secondGrunter,inactive].sort();
    expect((await notices(remainingLink)).map(row=>row.user_id)).toEqual(stillAssigned);
    // A second connection revokes the same revision after the caller has resolved its facts.
    const snapshot = (await db.client!.query(`SELECT ${answerEvidenceSql('$1')} AS evidence`,[candidate])).rows[0].evidence;
    const otherConnection = new Client({connectionString:url});
    await otherConnection.connect();
    try {
      await otherConnection.query(`SET search_path=${schema}`);
      await otherConnection.query('BEGIN');
      await otherConnection.query('SELECT id FROM candidates WHERE id=$1 FOR UPDATE',[candidate]);
      const racingResume = routeAiApplyTicket(app,manager,'stale-answer-evidence',worker,false,false,
        {runId:queued.requestId!,reason:'missing_required_answers',answerEvidence:snapshot});
      await otherConnection.query("UPDATE candidate_application_facts SET review_state='revoked',revoked_at=now(),revoked_by_user_id=$1 WHERE candidate_id=$2 AND question='Work onsite?'",[manager,candidate]);
      await otherConnection.query('COMMIT');
      expect(await racingResume).toMatchObject({requestId:null,reason:'staff_handoff_changed'});
    } finally { await otherConnection.end(); }
    await approveAiTicketAnswer(app,manager,{question:'Work onsite?',valueType:'boolean',answer:true});
    await approveAiTicketAnswer(app,manager,{question:"Work weekends?", valueType:"boolean", answer:false});
    const completed=await notices(aiApplyRunHref(queued.requestId!));
    expect(completed.map(row=>row.user_id)).toEqual(stillAssigned);
    expect(completed.every(row=>row.read_at && row.body.includes("approved the requested answers"))).toBe(true);
    const resumed = (await read()).details;
    expect(resumed).toMatchObject({status:'queued',workerId:worker,requestedBy:manager});
    expect(resumed.requestId).not.toBe(queued.requestId);
    expect(await resumeAnsweredAiRuns(candidate,worker)).toBe(false);
    const signIn = await poll();
    const report = (claim: NonNullable<typeof signIn>, reason: string) => recordBrowserQueueResult(new Request('http://127.0.0.1/result',{
      headers:{Authorization:'Bearer '+key,'x-browser-worker-lease':claim.leaseToken}}),claim.requestId,{status:'needs_human',reason});
    await report(signIn!, 'linkedin_sign_in_required');
    await expect(completeAiApplyHandoff(queued.requestId!,manager,'sign_in_completed')).rejects.toMatchObject({status:409});
    await expect(completeAiApplyHandoff(signIn!.requestId,manager,'prerequisite_completed')).rejects.toMatchObject({status:409});
    const signedIn = await completeAiApplyHandoff(signIn!.requestId,manager,'sign_in_completed');
    expect(signedIn).toMatchObject({status:'queued'});
    await expect(completeAiApplyHandoff(signIn!.requestId,manager,'sign_in_completed')).rejects.toMatchObject({status:409});
    const profileBlock = await poll();
    await report(profileBlock!,'chrome_profile_not_active');
    expect(await recoverForPollingPc(pollRequest(),pollBody())).toBe(false);
    expect(await recoverForPollingPc(pollRequest(),pollBody('updated-profile'))).toBe(true);
    const pdfBlock = await poll('updated-profile');
    await report(pdfBlock!,'approved_pdf_unavailable');
    await expect(completeAiApplyHandoff(pdfBlock!.requestId,manager,'prerequisite_completed')).rejects.toMatchObject({status:409});
    const replacement = randomUUID();
    await db.client!.query("INSERT INTO application_resume_exports VALUES($1,$2,$3,'created','pdf',$4,60,'r2',null,'replacement.pdf',now(),now())",[replacement,app,resume,'d'.repeat(64)]);
    expect(await recoverForPollingPc(pollRequest(),pollBody('updated-profile'))).toBe(true);
    const employer = await poll('updated-profile');
    expect((await db.client!.query('SELECT export_id FROM browser_worker_queue_jobs WHERE id=$1',[employer!.requestId])).rows[0]).toEqual({export_id:replacement});
    await report(employer!, 'external_apply_handshake_sign_in_required');
    await expect(completeAiApplyHandoff(employer!.requestId,manager,'sign_in_completed')).rejects.toMatchObject({status:409});
    vi.stubEnv('AI_APPLY_ROLLOUT','off');
    await expect(completeAiApplyHandoff(employer!.requestId,manager,'take_over')).rejects.toMatchObject({status:409});
    vi.stubEnv('AI_APPLY_ROLLOUT','all');
    await db.client!.query("UPDATE profiles SET display_name='Fixture application manager' WHERE user_id=$1",[manager]);
    expect(await completeAiApplyHandoff(employer!.requestId,manager,'take_over')).toEqual({status:'manual_takeover',requestId:null});
    const takeover = await read();
    expect(takeover).toMatchObject({owned:false,activity_visible:true,details:{reason:'manual_takeover',
      requestedBy:manager,requestedByName:"Fixture application manager",createdAt:expect.any(String),routingEventId:expect.any(String)}});
    const audit = await getAiApplyRun(takeover.details.routingEventId);
    expect(audit).toMatchObject({current:true,effective_application_stage:"ready_for_application",applied_at:null,ae_applied_at:null,
      ai_apply:{reason:"manual_takeover",requestedBy:manager,requestedByName:"Fixture application manager",createdAt:takeover.details.createdAt}});
    await expect(completeAiApplyHandoff(employer!.requestId,manager,'take_over')).rejects.toMatchObject({status:409});
    expect((await db.client!.query("SELECT requested_by FROM browser_worker_queue_routing_events WHERE application_id=$1 AND reason='manual_takeover'",[app])).rows)
      .toEqual([{requested_by:manager}]);
    await expect(routeAiApplyTicket(app,actor,'manual-replay')).rejects.toMatchObject({status:409});
    expect((await db.client!.query('SELECT assigned_to_user_id FROM applications WHERE id=$1',[app])).rows[0].assigned_to_user_id).toBe(manager);
    await db.client!.query("INSERT INTO candidate_application_team(candidate_id,user_id,assignment_role) VALUES($1,$2,'grunter')",[candidate,grunter]);
    await syncAiApplyStaffNotices({recipient:grunter,candidates:[candidate]});
    // User-facing listing and count both exclude notices from a previous appointment.
    const loggedIn=vi.spyOn(auth,"getCurrentUserContext").mockResolvedValue({user:{id:grunter},profile:{user_id:grunter}} as NonNullable<Awaited<ReturnType<typeof auth.getCurrentUserContext>>>);
    try {
      await db.client!.query("INSERT INTO notifications(id,user_id,type,title) VALUES(gen_random_uuid(),$1,'info','Other team update')",[grunter]);
      const feed=await listNotifications(new NextRequest("http://localhost/api/notifications?page=1"));
      expect(await feed.json()).toMatchObject({total:1,notifications:[{title:"Other team update"}]});
    } finally { loggedIn.mockRestore(); }
    await db.client!.query(statement,values);
    expect((await db.client!.query("SELECT reason FROM browser_worker_queue_handoffs WHERE application_id=$1",[app])).rows).toEqual([{reason:'manual_takeover'}]);
    const {rows}=await db.client!.query("SELECT application_stage,applied_at FROM applications WHERE id=$1",[app]);
    expect(rows[0]).toEqual({application_stage:"ready_for_application",applied_at:null});
    expect((await db.client!.query("SELECT reason FROM browser_worker_queue_routing_events WHERE application_id=$1",[app])).rows)
      .toContainEqual({reason:"linkedin_submit_worker_unavailable"});
  });

  it("auto-routes a new staff review to its registered PC, accepts an older preparation result, and preserves routing history", async () => {
    const app=randomUUID(), revision=randomUUID(), exportId=randomUUID();
    await db.client!.query("INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,tailored_resume_version_id) VALUES($1,$2,$3,'ready_for_review','ready_for_review','in_progress','not_required',$4)",[app,candidate,job,revision]);
    await db.client!.query("INSERT INTO application_resume_versions VALUES($1,$2,$3,$4,$5,NULL,'approved')",[revision,candidate,app,job,target]);
    await db.client!.query("INSERT INTO application_resume_exports VALUES($1,$2,$3,'created','pdf',$4,60,'r2',null,'fixture.pdf',now(),now())",[exportId,app,revision,'f'.repeat(64)]);
    const alt=randomUUID();
    await poll();
    await db.client!.query("UPDATE applications SET application_stage='ready_for_application',ae_stage='ready_for_application',ae_reviewed_at=now() WHERE id=$1",[app]);
    await db.client!.query("INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,advertised_candidate_ids,browser_submission_origins) VALUES($1,'Other PC',repeat('a',64),$2,ARRAY[$3]::uuid[],ARRAY['https://www.linkedin.com'])",[alt,actor,candidate]);
    expect(await routeAiApplyTicket(app,actor,"ambiguous")).toMatchObject({reason:"multiple_candidate_workers"});
    expect((await read(app)).details).toMatchObject({reason:"multiple_candidate_workers",workerLabel:null,requestId:null,missingQuestions:[]});
    await db.client!.query("UPDATE browser_worker_queue_workers SET revoked_at=now() WHERE id=$1",[alt]);
    await db.client!.query("UPDATE applications SET application_stage='ready_for_review',ae_stage='ready_for_review' WHERE id=$1",[app]);
    await updateApplication(app,{ae_stage:"ready_for_application",application_stage:"ready_for_application",
      ae_reviewed_at:new Date().toISOString(),ae_reviewed_by_user_id:actor});
    await dispatchReviewedAiTicket(app);
    expect(await read(app)).toMatchObject({owned:true,details:{status:"queued",requestedBy:actor,workerLabel:"Test PC"}});
    const lease=await poll();
    expect(lease).toBeTruthy();
    await recordBrowserQueueResult(new Request("http://127.0.0.1/result",{headers:{Authorization:"Bearer "+key,
      "x-browser-worker-lease":lease!.leaseToken}}),lease!.requestId,{status:"prepared",reason:"final_review_ready"});
    expect(await read(app)).toMatchObject({owned:false,details:{status:"needs_human",reason:"submission_provider_unavailable"}});
    const events=await db.client!.query("SELECT reason FROM browser_worker_queue_routing_events WHERE application_id=$1",[app]);
    expect(events.rows.map(row=>row.reason)).toContain("multiple_candidate_workers");
    await expect(routeAiApplyTicket(app,actor,"retry-reservation")).rejects.toMatchObject({status:409});
    await db.client!.query(`INSERT INTO browser_worker_submission_attempts(request_id,application_id,provider,receipt_public_key,facts_digest,expires_at)
      VALUES($1,$2,'fixture','fixture',repeat('a',64),now()+interval '1 minute')`,[lease!.requestId,app]);
    expect(await read(app)).toMatchObject({owned:true,details:{status:"submitting"}});
    await db.client!.query("UPDATE browser_worker_submission_attempts SET observed_reason='partner_timeout',observed_at=now() WHERE application_id=$1",[app]);
    expect(await read(app)).toMatchObject({owned:false,details:{status:"submission_unknown",reason:"partner_timeout"}});
    await expect(completeAiApplyHandoff(lease!.requestId,actor,'take_over')).rejects.toMatchObject({status:409});
    expect(await routeAiApplyTicket(app,actor,"held")).toMatchObject({reason:"submission_already_reserved"});
    await expect(updateApplication(app,{status:"applied"})).rejects.toThrow(/AI Apply/);
  });

  it.each(['step_did_not_advance','previously_unrecognized_form_step'])("allows staff to own a verified pre-submission worker block %s without retrying it", async reason => {
    const ticket=randomUUID(),revision=randomUUID(),exportId=randomUUID();
    await db.client!.query("INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,tailored_resume_version_id,ae_reviewed_at) VALUES($1,$2,$3,'ready_for_application','ready_for_application','in_progress','approved',$4,now())",[ticket,candidate,job,revision]);
    await db.client!.query("INSERT INTO application_resume_versions VALUES($1,$2,$3,$4,$5,NULL,'approved')",[revision,candidate,ticket,job,target]);
    await db.client!.query("INSERT INTO application_resume_exports VALUES($1,$2,$3,'created','pdf',$4,60,'r2',null,'fixture.pdf',now(),now())",[exportId,ticket,revision,'e'.repeat(64)]);
    const queued = await routeAiApplyTicket(ticket,actor,'fixture-'+ticket,worker);
    // Create a terminal fixture directly. Earlier cases exercise the real worker claim and result endpoints.
    await db.client!.query("UPDATE browser_worker_queue_jobs SET status='failed',completed_at=now(),result=jsonb_build_object('status','failed','reason',$2::text),result_hash=encode(sha256(convert_to($2,'UTF8')),'hex') WHERE id=$1",[queued.requestId,reason]);
    await expect(completeAiApplyHandoff(queued.requestId!,actor,'prerequisite_completed')).rejects.toMatchObject({status:409});
    await expect(routeAiApplyTicket(ticket,actor,'blind-'+ticket)).rejects.toMatchObject({status:409});
    await db.client!.query('UPDATE applications SET job_id=$2 WHERE id=$1',[ticket,randomUUID()]);
    await expect(completeAiApplyHandoff(queued.requestId!,actor,'take_over')).rejects.toMatchObject({status:409});
    await db.client!.query('UPDATE applications SET job_id=$2 WHERE id=$1',[ticket,job]);
    expect(await completeAiApplyHandoff(queued.requestId!,actor,'take_over')).toEqual({status:'manual_takeover',requestId:null});
    expect((await db.client!.query('SELECT count(*)::int AS n FROM browser_worker_queue_jobs WHERE application_id=$1',[ticket])).rows[0].n).toBe(1);
  });

  it("returns a ticket that nobody picked up, and a worker coming back later cannot revive that request", async () => {
    const ticket=randomUUID(), requestId=randomUUID();
    const lateKey="tbwq_"+"1".repeat(64), latePc=randomUUID();
    await db.client!.query("INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by) VALUES($1,'Late PC',$2,$3)",
      [latePc,createHash("sha256").update(lateKey).digest("hex"),actor]);
    await db.client!.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,ae_reviewed_at)
      VALUES ($1,$2,$3,'ready_for_application','ready_for_application','in_progress','approved',now())`,[ticket,candidate,job]);
    await db.client!.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,worker_id,requested_by,
      idempotency_key,queue_lane,job_url,expected_dialog_heading,job_version,resume_revision,export_id,resume_version_id,content_sha256,byte_length,created_at)
      VALUES($1,$2,$3,$4,$5,$6,'stale','ai_apply','https://www.linkedin.com/jobs/view/12345','Apply to Test company',
        repeat('a',64),repeat('b',64),$7,$8,repeat('c',64),60,now()-interval '16 minutes')`,[requestId,ticket,candidate,job,latePc,actor,pdf,resume]);
    expect(await read(ticket)).toMatchObject({owned:false,details:{reason:"worker_pickup_timed_out",startedAt:null}});
    const member=(await db.client!.query("SELECT user_id FROM candidate_application_team WHERE candidate_id=$1 AND assignment_role='manager'",[candidate])).rows[0].user_id;
    const catchUp=()=>syncAiApplyStaffNotices({recipient:member,candidates:[candidate]});
    const lateNotices=async ()=>(await db.client!.query("SELECT id,body FROM notifications WHERE user_id=$1 AND link=$2",[member,aiApplyRunHref(requestId)])).rows;
    await catchUp();
    const projected=await lateNotices();
    expect(projected).toHaveLength(1);
    await availability(nextOpening(),lateKey);
    expect(await read(ticket)).toMatchObject({owned:false,details:{reason:"worker_pickup_timed_out"}});
    await claimBrowserQueueJob(new Request("http://127.0.0.1/claims",{headers:{Authorization:"Bearer "+lateKey}}),
      {profiles:[{candidateId:candidate,profileRef:candidate,profileVersion:"test"}]});
    const row=await db.client!.query("SELECT status,started_at FROM browser_worker_queue_jobs WHERE id=$1",[requestId]);
    expect(row.rows[0]).toEqual({status:"failed",started_at:null});
    await catchUp();
    expect(await lateNotices()).toEqual(projected);
    expect(await read(ticket)).toMatchObject({owned:false,details:{reason:"worker_pickup_timed_out"}});
  });

  it.each(["applied", "superseded", "takeover", "new_issue", "concurrent_change", "unmatched_event"])(
    "retires only obsolete team alerts after %s and preserves their history", async change => {
      const client = db.client!;
      const owner = randomUUID(), manager = randomUUID(), grunter = randomUUID(), secondGrunter = randomUUID();
      const ticket = randomUUID(), otherTicket = randomUUID(), requestId = randomUUID();
      const secondRequest = randomUUID(), ordinaryNotice = randomUUID();
      await client.query("BEGIN");
      try {
        await client.query("INSERT INTO candidates VALUES($1,'active','applying','Notice fixture')", [owner]);
        await client.query(`INSERT INTO profiles(user_id,display_name,role,role_variant,is_active)
          VALUES($1,'Manager','manager',null,true),($2,'Grunter one','application_engineer','application_engineer_grunter',true),
            ($3,'Grunter two','application_engineer','application_engineer_grunter',true)`, [manager, grunter, secondGrunter]);
        await client.query(`INSERT INTO candidate_application_team(candidate_id,user_id,assignment_role)
          VALUES($1,$2,'manager'),($1,$3,'grunter'),($1,$4,'grunter')`, [owner, manager, grunter, secondGrunter]);
        await client.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,ae_reviewed_at)
          SELECT x,$2,$3,'ready_for_application','ready_for_application','in_progress','approved',now()
          FROM unnest($1::uuid[]) x`, [[ticket, otherTicket], owner, job]);
        const insertRun = async (id: string, application: string, status = "needs_human") => {
          await client.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,worker_id,requested_by,
              idempotency_key,queue_lane,job_url,expected_dialog_heading,job_version,resume_revision,export_id,resume_version_id,
              content_sha256,byte_length,status,attempt,result,result_hash,completed_at,created_at)
            VALUES($1,$2,$3,$4,$5,$6,$1::uuid::text,'ai_apply','https://www.linkedin.com/jobs/view/12345',
              'Apply to Test company',repeat('a',64),repeat('b',64),$7,$8,repeat('c',64),60,$9,1,
              CASE WHEN $9='queued' THEN NULL ELSE '{"status":"needs_human","reason":"unsupported_open_control"}'::jsonb END,
              CASE WHEN $9='queued' THEN NULL ELSE repeat('d',64) END,
              CASE WHEN $9='queued' THEN NULL ELSE now() END,clock_timestamp())`,
          [id,application,owner,job,worker,actor,pdf,resume,status]);
        };
        await insertRun(requestId, ticket);
        await insertRun(secondRequest, otherTicket);
        if (change === "unmatched_event") {
          await client.query(`INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason,created_at)
            VALUES($1,$2,'unsupported_platform',clock_timestamp())`, [ticket, actor]);
        }
        await client.query(`INSERT INTO notifications(id,user_id,type,title,entity_type,created_at)
          VALUES($1,$2,'info','Ordinary message','notification_demo',now())`, [ordinaryNotice, manager]);
        const sync = () => syncAiApplyStaffNotices({ applications: [ticket] });
        await sync();
        const noticeRows = async () => (await client.query(
          "SELECT id,user_id,link,read_at FROM notifications WHERE entity_type LIKE $1 AND link<>$2 ORDER BY id",
          ["ai_apply_attention:" + owner + ":%", aiApplyRunHref(secondRequest)])).rows;
        const before = await noticeRows();
        expect(before).toHaveLength(3);
        expect(before.every(row => row.read_at === null)).toBe(true);
        await client.query("UPDATE notifications SET read_at='2026-11-01T00:00:00Z' WHERE id=$1", [before.find(row=>row.user_id===manager).id]);
        const existing = await noticeRows();
        await syncAiApplyStaffNotices({ applications: [otherTicket] });
        const unrelated = async () => (await client.query("SELECT id,read_at FROM notifications WHERE link=$1 ORDER BY id", [aiApplyRunHref(secondRequest)])).rows;
        const stillPending = await unrelated();
        expect(stillPending).toHaveLength(3);
        const applyChange = async () => {
          if (change === "applied" || change === "concurrent_change") {
            await client.query("UPDATE applications SET application_stage='applied',ae_stage='applied',ae_applied_at=now() WHERE id=$1", [ticket]);
          } else if (change === "superseded") {
            await insertRun(randomUUID(), ticket, "queued");
          } else {
            const reason = change === "takeover" ? "manual_takeover" : "linkedin_submit_worker_unavailable";
            await client.query(`INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason,created_at)
              VALUES($1,$2,$3,clock_timestamp()) ON CONFLICT(application_id)
              DO UPDATE SET reason=EXCLUDED.reason,created_at=EXCLUDED.created_at`, [ticket, actor, reason]);
          }
        };
        if (change === "concurrent_change") {
          // Simulate an answer lookup/write gap: the canonical ticket changes after SELECT.
          await client.query("DELETE FROM notifications WHERE id=ANY($1::uuid[])", [before.map(row=>row.id)]);
          db.beforeNoticeWrite = applyChange;
          await sync();
          expect(await noticeRows()).toHaveLength(0);
        } else {
          await applyChange();
          await sync();
          const after = await noticeRows();
          for (const previous of existing) {
            const preserved = after.find(row=>row.id===previous.id);
            expect(preserved.read_at).toBeTruthy();
            if (previous.read_at) expect(preserved.read_at).toEqual(previous.read_at);
          }
          expect(after.filter(row=>row.read_at===null)).toHaveLength(["new_issue","unmatched_event"].includes(change) ? 3 : 0);
          await sync();
          expect(await noticeRows()).toEqual(after);
        }
        expect((await client.query("SELECT read_at FROM notifications WHERE id=$1", [ordinaryNotice])).rows[0].read_at).toBeNull();
        // Resolving one ticket must preserve the other unresolved ticket's alerts.
        expect(await unrelated()).toEqual(stillPending);
        expect((await client.query("SELECT count(*)::int AS n FROM browser_worker_queue_jobs WHERE id=ANY($1::uuid[])", [[requestId,secondRequest]])).rows[0].n).toBe(2);
      } finally {
        db.beforeNoticeWrite = null;
        await client.query("ROLLBACK");
      }
    },
  );

  it("handles a question race and refreshes a delivered notice on the next bell", async () => {
    const client = db.client!;
    const owner = randomUUID(), ticket = randomUUID(), requestId = randomUUID();
    const manager = randomUUID(), grunter = randomUUID();
    const questions = ["Can you work evenings?", "Can you work weekends?"];
    const { applicationQuestionKey } = await import("@/lib/candidateApplicationFacts");
    await client.query("BEGIN");
    try {
      await client.query("INSERT INTO candidates VALUES($1,'active','applying','Question race candidate')", [owner]);
      await client.query(`INSERT INTO profiles(user_id,role,role_variant,is_active)
        VALUES($1,'manager',null,true),($2,'application_engineer','application_engineer_grunter',true)`, [manager, grunter]);
      await client.query(`INSERT INTO candidate_application_team(candidate_id,user_id,assignment_role)
        VALUES($1,$2,'manager'),($1,$3,'grunter')`, [owner, manager, grunter]);
      await client.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,ae_reviewed_at)
        VALUES($1,$2,$3,'ready_for_application','ready_for_application','in_progress','approved',now())`, [ticket, owner, job]);
      await client.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,worker_id,requested_by,
          idempotency_key,queue_lane,job_url,expected_dialog_heading,job_version,resume_revision,export_id,resume_version_id,
          content_sha256,byte_length,status,attempt,result,result_hash,completed_at)
        VALUES($1,$2,$3,$4,$5,$6,$1::uuid::text,'ai_apply','https://www.linkedin.com/jobs/view/12345',
          'Apply to Test company',repeat('a',64),repeat('b',64),$7,$8,repeat('c',64),60,'needs_human',1,
          jsonb_build_object('status','needs_human','reason','missing_required_answers','missingQuestions',$9::jsonb),
          repeat('d',64),now()-interval '1 minute')`,
      [requestId, ticket, owner, job, worker, actor, pdf, resume, JSON.stringify(questions)]);
      const sync = () => syncAiApplyStaffNotices({ recipient: manager, candidates: [owner] });
      const notices = async () => (await client.query<{ id: string; body: string; link: string; read_at: Date | null }>(
        "SELECT id,body,link,read_at FROM notifications WHERE user_id=$1 AND entity_type LIKE $2 ORDER BY id",
        [manager, "ai_apply_attention:" + owner + ":%"])).rows;
      const approve = async (question: string) => {
        await client.query(`INSERT INTO candidate_application_facts(candidate_id,section,question,question_key,value_kind,
            disposition,answer_value,source_kind,source_ref,created_by_user_id,review_state,reviewed_by_user_id,reviewed_at)
          VALUES($1,'Screening',$2,$3,'boolean','known','true'::jsonb,'document','Synthetic answer race',
            $4,'approved',$4,now())`, [owner, question, applicationQuestionKey(question), manager]);
      };
      await syncAiApplyStaffNotices({ applications: [ticket] });
      expect(await notices()).toMatchObject([{ link: aiApplyAnswerHref(owner, ticket, questions[0]), read_at: null }]);
      await client.query("UPDATE notifications SET read_at='2026-11-01T00:00:00Z' WHERE user_id=$1", [manager]);
      const initial = await notices();

      // The run stays the same while an answer changes after question selection.
      db.beforeNoticeWrite = () => approve(questions[0]);
      await sync();
      expect(await notices()).toEqual(initial);
      await sync();
      const refreshed = await notices();
      expect(refreshed).toMatchObject([{ id: initial[0].id, link: aiApplyAnswerHref(owner, ticket, questions[1]) }]);
      expect(refreshed[0].body).toContain(questions[1]);
      // The next unresolved question must reach people who read the first one.
      expect(refreshed[0].read_at).toBeNull();

      db.beforeNoticeWrite = () => approve(questions[1]);
      await sync();
      expect(await notices()).toEqual(refreshed);
      await syncAiApplyStaffNotices({ applications: [ticket] });
      expect(await notices()).toMatchObject([{ id: initial[0].id, link: aiApplyRunHref(requestId), read_at: expect.any(Date) }]);
      expect((await notices())[0].body).toContain("Staff approved the requested answers");
      const other = (await client.query("SELECT link,read_at FROM notifications WHERE user_id=$1", [grunter])).rows;
      expect(other).toMatchObject([{ link: aiApplyRunHref(requestId), read_at: expect.any(Date) }]);
      expect((await client.query("SELECT status FROM browser_worker_queue_jobs WHERE id=$1", [requestId])).rows[0].status).toBe("needs_human");
    } finally {
      db.beforeNoticeWrite = null;
      await client.query("ROLLBACK");
    }
  });

  async function resetFixture(reason = "unsupported_open_control", terminal = true, jobUrl = "https://www.linkedin.com/jobs/view/12345/", ats = false,
    existing?: { owner: string; pc: string; workerKey: string }, assignedWorker?: { id: string; key: string }) {
    const client = db.client!;
    const owner = existing?.owner ?? randomUUID(), posting = randomUUID(), ticket = randomUUID();
    const version = randomUUID(), exportId = randomUUID(), lane = randomUUID();
    const workerId = existing?.pc ?? assignedWorker?.id ?? randomUUID();
    const workerKey = existing?.workerKey ?? assignedWorker?.key ?? "tbwq_" + createHash("sha256").update(randomUUID()).digest("hex");
    if (!existing) await client.query("INSERT INTO candidates VALUES($1,'active','applying','Reset candidate')", [owner]);
    await client.query("INSERT INTO jobs(id,company,title,apply_url,source_url,is_active) VALUES($1,'Reset employer','Engineer',$2,null,true)", [posting,jobUrl]);
    await client.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,
        tailored_resume_version_id,ae_reviewed_at,ae_reviewed_by_user_id)
      VALUES($1,$2,$3,'ready_for_application','ready_for_application','in_progress','approved',$4,now(),$5)`,
    [ticket,owner,posting,version,actor]);
    await client.query("INSERT INTO target_jobs VALUES($1,$2,$3)", [lane,owner,posting]);
    await client.query("INSERT INTO application_resume_versions VALUES($1,$2,$3,$4,$5,NULL,'approved')", [version,owner,ticket,posting,lane]);
    await client.query("INSERT INTO application_resume_exports VALUES($1,$2,$3,'created','pdf',$4,60,'r2',null,'reset.pdf',now(),now())", [exportId,ticket,version,"c".repeat(64)]);
    if (!existing && !assignedWorker) await client.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,
        advertised_candidate_ids,browser_submission_origins,ats_preparation_origins)
      VALUES($1,'Reset PC',$2,$3,ARRAY[$4::uuid],$5::text[],$6::text[])`,
    [workerId,createHash("sha256").update(workerKey).digest("hex"),actor,owner,
      ats ? [] : [new URL(jobUrl).origin],ats ? [new URL(jobUrl).origin] : []]);
    if (assignedWorker) await client.query(`UPDATE browser_worker_queue_workers SET
      advertised_candidate_ids=ARRAY(SELECT DISTINCT candidate_id FROM unnest(advertised_candidate_ids || ARRAY[$2::uuid]) AS candidates(candidate_id) ORDER BY candidate_id)
      WHERE id=$1`,[assignedWorker.id,owner]);
    const first = await routeAiApplyTicket(ticket,actor,"reset-fixture:"+ticket,workerId);
    expect(first.status).toBe("queued");
    const finish = async () => {
      await client.query(`UPDATE browser_worker_queue_jobs SET status='needs_human',attempt=1,completed_at=clock_timestamp(),
        result=jsonb_build_object('status','needs_human','reason',$2::text),result_hash=repeat('d',64) WHERE id=$1`,
      [first.requestId,reason]);
    };
    if (terminal) await finish();
    const expected = async () => {
      const {details} = await read(ticket);
      return {runId:details.requestId ?? details.routingEventId ?? null, createdAt:details.createdAt};
    };
    const oldRun = async () => (await client.query("SELECT to_jsonb(q) AS row FROM browser_worker_queue_jobs q WHERE id=$1", [first.requestId])).rows[0].row;
    return {owner,posting,ticket,pc:workerId,version,exportId,lane,workerKey,run:first.requestId!,expected,oldRun,finish};
  }

  async function pollResetPool(workerKey: string, owner: string, origin = "https://www.linkedin.com", profileVersion = "reset-pool-profile", ats = false) {
    const response = await claimQueueRoute(new Request("http://127.0.0.1/api/browser-worker/v3/claims", {
      method:"POST",headers:{Authorization:"Bearer "+workerKey,"Content-Type":"application/json"},
      body:JSON.stringify({profiles:[{candidateId:owner,profileRef:owner,profileVersion}],
        browserSubmissionOrigins:ats ? [] : [origin],...(ats ? {atsPreparationOrigins:[origin]} : {})}),
    }));
    if (response.status === 204) return null;
    const body = await response.json();
    expect({status:response.status,error:body.error}).toEqual({status:200,error:undefined});
    return body as NonNullable<Awaited<ReturnType<typeof claimBrowserQueueJob>>>;
  }

  it("enforces PC and profile settings inside claims and limits colors to the authenticated PC", async () => {
    const { updateLabControls, listLabControls, readLabColors } = await import("@/server/services/labControls");
    const migration = await readFile("sql/neon_fixes/201_lab_worker_controls.sql","utf8");
    await db.client!.query(migration);
    await db.client!.query(migration);
    const first = await resetFixture("unsupported_open_control", false);
    const second = await resetFixture("unsupported_open_control", false, undefined, false, undefined,
      { id:first.pc, key:first.workerKey });
    const profiles = [first.owner,second.owner].map(candidateId=>({candidateId,profileRef:candidateId,profileVersion:"controls"}));
    const request = () => new Request("http://127.0.0.1/claims",{headers:{Authorization:"Bearer "+first.workerKey}});
    const input = {profiles,maxConcurrentJobs:3,browserSubmissionOrigins:["https://www.linkedin.com"]};
    await updateBrowserWorkerAvailability(request(),{...input,timeZone:"UTC",acceptingClaims:true,nextOpenAt:null});
    const pc = {label:"Lab test",limit:1,paused:true,revision:0};
    const slot = {candidateId:first.owner,state:"removed",color:"#123456",revision:1};
    await updateLabControls(first.pc,pc,actor);
    await expect(claimBrowserQueueJob(request(),input)).resolves.toBeNull();
    await expect(updateLabControls(first.pc,pc,actor)).rejects.toMatchObject({status:409});
    await expect(updateLabControls(first.pc,{...slot,candidateId:randomUUID()},actor)).rejects.toMatchObject({status:409});
    await updateLabControls(first.pc,slot,actor);
    expect(await readLabColors(request())).toEqual({colors:{[first.owner]:slot.color}});
    await expect(readLabColors(new Request("http://127.0.0.1"))).rejects.toMatchObject({status:401});
    await updateLabControls(first.pc,{...pc,revision:2,paused:false},actor);
    expect((await claimBrowserQueueJob(request(),input))?.manifest.candidateId).toBe(second.owner);
    await updateLabControls(first.pc,{...slot,revision:3,state:"active"},actor);
    await expect(claimBrowserQueueJob(request(),input)).resolves.toBeNull();
    await updateLabControls(first.pc,{...pc,revision:4,limit:2,paused:false},actor);
    expect((await claimBrowserQueueJob(request(),input))?.manifest.candidateId).toBe(first.owner);
    const row=(await listLabControls()).workers.find(w=>w.id===first.pc);
    expect(row).toMatchObject({limit:2,revision:5,capacity:3,online:true,colorClient:true});
    expect(row.tickets).toHaveLength(2);
    expect(JSON.stringify(row)).not.toContain(first.workerKey);
  });

  it("allows bounded AI Apply leases for distinct candidate profiles and never leases one profile twice", async () => {
    const first = await resetFixture("unsupported_open_control", false);
    const second = await resetFixture("unsupported_open_control", false, undefined, false, undefined,
      { id: first.pc, key: first.workerKey });
    await resetFixture("unsupported_open_control", false, undefined, false,
      { owner: second.owner, pc: first.pc, workerKey: first.workerKey });
    const profiles = [first.owner, second.owner].map(candidateId => ({ candidateId, profileRef: candidateId, profileVersion: "concurrency-fixture" }));
    const request = () => new Request("http://127.0.0.1/claims", { headers: { Authorization: `Bearer ${first.workerKey}` } });
    const input = { profiles, maxConcurrentJobs: 3, browserSubmissionOrigins: ["https://www.linkedin.com"] };
    await expect(claimBrowserQueueJob(request(), { ...input, maxConcurrentJobs: 6 })).rejects.toMatchObject({ status: 400 });
    await updateBrowserWorkerAvailability(request(), { ...input, timeZone: "UTC", acceptingClaims: true, nextOpenAt: null });
    // Busy profiles stay registered but cannot be picked until their browser is free.
    await expect(claimBrowserQueueJob(request(), { ...input,
      profiles: profiles.map(profile => ({ ...profile, busy: true })) })).resolves.toBeNull();
    expect((await db.client!.query("SELECT advertised_candidate_ids FROM browser_worker_queue_workers WHERE id=$1", [first.pc])).rows[0]
      .advertised_candidate_ids).toEqual([first.owner, second.owner].sort());
    const competingClient = new Client({ connectionString: url });
    const [one, two] = await (async () => {
      await competingClient.connect();
      await competingClient.query(`SET search_path=${schema}`);
      try { return await Promise.all([
        connectionContext.run(db.client!, () => claimBrowserQueueJob(request(), input)),
        connectionContext.run(competingClient, () => claimBrowserQueueJob(request(), input)),
      ]); } finally { await competingClient.end(); }
    })();
    const three = await claimBrowserQueueJob(request(), input);

    expect(one?.manifest.candidateId).toBeTruthy();
    expect(two?.manifest.candidateId).toBeTruthy();
    expect(two?.manifest.candidateId).not.toBe(one?.manifest.candidateId);
    expect(three).toBeNull();
    expect((await db.client!.query("SELECT max_ai_apply_concurrent_jobs FROM browser_worker_queue_workers WHERE id=$1", [first.pc])).rows[0])
      .toEqual({ max_ai_apply_concurrent_jobs: 3 });

    const third = await resetFixture("unsupported_open_control", false, undefined, false, undefined,
      { id: first.pc, key: first.workerKey });
    const all = [...profiles, { candidateId: third.owner, profileRef: third.owner, profileVersion: "concurrency-fixture" }];
    await expect(claimBrowserQueueJob(request(), { ...input, profiles: all, maxConcurrentJobs: 2 })).resolves.toBeNull();
    const next = await claimBrowserQueueJob(request(), { ...input, profiles: all });
    expect(next?.manifest.candidateId).toBe(third.owner);
  });

  it.skipIf(!process.env.AI_APPLY_WORKER_TEST_ROOT)("keeps worker and API bindings aligned across two active candidates", async () => {
    const requireWorker = createRequire(join(process.env.AI_APPLY_WORKER_TEST_ROOT!, "package.json"));
    const { createDedicatedBrowserWorker } = requireWorker("./dist/applications/dedicated-browser-worker");
    const a = await resetFixture("unsupported_open_control", false);
    const b = await resetFixture("unsupported_open_control", false, undefined, false, undefined, { id: a.pc, key: a.workerKey });
    const roster = [a, b].map(({ owner }) => ({ candidateId: owner, profileRef: owner, profileVersion: "test-integrated" }));
    // No network transport. Only the local claim route may receive a request.
    const transport: typeof fetch = async (url, init) => {
      const request = new Request(url, init);
      expect(new URL(request.url).pathname).toBe("/api/browser-worker/v3/claims");
      return claimQueueRoute(request);
    };
    const workerClient = createDedicatedBrowserWorker("linkedin", {
      TALENTOS_DEDICATED_BASE_URL: "https://talent.skarion.com",
      TALENTOS_DEDICATED_WORKER_KEY: a.workerKey, TALENTOS_AI_APPLY_MAX_CONCURRENT_JOBS: "2",
      TALENTOS_BROWSER_SUBMIT_ORIGINS: JSON.stringify(["https://www.linkedin.com"]),
    }, { fetch: transport });
    // Force B to be picked first even though A was queued first. Then swap availability.
    const second = await workerClient.claim([{ ...roster[0], busy: true }, roster[1]]);
    const first = await workerClient.claim([roster[0], { ...roster[1], busy: true }]);
    expect(second).toMatchObject({ requestId: b.run, job: { candidateId: b.owner, applicationId: b.ticket } });
    expect(first).toMatchObject({ requestId: a.run, job: { candidateId: a.owner, applicationId: a.ticket } });
    const rows = await db.client!.query(
      "SELECT candidate_id,application_id,export_id FROM browser_worker_queue_jobs WHERE worker_id=$1 AND status='leased'", [a.pc]);
    expect(rows.rows).toHaveLength(2);
    expect(rows.rows).toEqual(expect.arrayContaining([a, b].map(f => ({
      candidate_id: f.owner, application_id: f.ticket, export_id: f.exportId,
    }))));
  });

  it.each([
    {guarded:false,rollout:"true"},
    {guarded:true,rollout:"true"},
    {guarded:false,rollout:"verified-external"},
    {guarded:true,rollout:"verified-external"},
    {guarded:false,rollout:"true",applyDestination:true},
    {guarded:false,rollout:"verified-external",applyDestination:true},
  ])("routes a LinkedIn source through a verified Workday destination, rollout=$rollout guarded=$guarded applyDestination=$applyDestination", async ({guarded,rollout,applyDestination}) => {
    const previousAccess = process.env.AI_APPLY_PORTAL_ACCESS_V1;
    vi.stubEnv("AI_APPLY_PORTAL_ACCESS_V1", guarded ? "true" : undefined);
    const client = db.client!;
    const previousRoutes = process.env.JOB_APPLICATION_ROUTES_ENABLED;
    const previousObservations = process.env.JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED;
    const previousAtsEnabled = process.env.AI_APPLY_ATS_PREPARATION_ENABLED;
    const previousAtsSites = process.env.AI_APPLY_ATS_PREPARATION_SITES;
    vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", rollout);
    vi.stubEnv("JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "true");
    const destinationOrigin = "https://acme.wd5.myworkdayjobs.com";
    const destinationUrl = `${destinationOrigin}/en-US/acme/job/Seattle/Engineer_JR000123`;
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", JSON.stringify([
      { portal: "workday", origin: destinationOrigin },
    ]));
    let fixture: { owner: string; posting: string; ticket: string; pc: string; workerKey: string; version: string;
      exportId: string; lane: string } | undefined;
    try {
      fixture = { owner: randomUUID(), posting: randomUUID(), ticket: randomUUID(), pc: randomUUID(),
        workerKey: "tbwq_" + createHash("sha256").update(randomUUID()).digest("hex"), version: randomUUID(),
        exportId: randomUUID(), lane: randomUUID() };
      const postingUrl = "https://www.linkedin.com/jobs/view/12345/";
      await client.query("INSERT INTO candidates VALUES($1,'active','applying','Route fixture candidate')", [fixture.owner]);
      await client.query(`INSERT INTO jobs(id,company,title,apply_url,source_url,source,is_active,listing_platform_id,application_platform_id)
        VALUES($1,'Independent employer','Engineer',$2,$2,'extension',true,'linkedin','workday')`, [fixture.posting, postingUrl]);
      await client.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,
          tailored_resume_version_id,ae_reviewed_at,ae_reviewed_by_user_id)
        VALUES($1,$2,$3,'ready_for_application','ready_for_application','in_progress','approved',$4,now(),$5)`,
      [fixture.ticket,fixture.owner,fixture.posting,fixture.version,actor]);
      await client.query("INSERT INTO target_jobs VALUES($1,$2,$3)", [fixture.lane,fixture.owner,fixture.posting]);
      await client.query("INSERT INTO application_resume_versions VALUES($1,$2,$3,$4,$5,NULL,'approved')",
        [fixture.version,fixture.owner,fixture.ticket,fixture.posting,fixture.lane]);
      await client.query(`INSERT INTO application_resume_exports(application_id,resume_version_id,status,export_type,content_sha256,
          file_size_bytes,storage_provider,file_path,created_at,updated_at,id)
        VALUES($1,$2,'created','pdf',$3,60,'r2','route-fixture.pdf',now(),now(),$4)`,
      [fixture.ticket,fixture.version,"c".repeat(64),fixture.exportId]);
      await client.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,
          advertised_candidate_ids,browser_submission_origins,ats_preparation_origins,application_route_support,last_seen_at)
        VALUES($1,'Opted-in Workday PC',$2,$3,ARRAY[$4::uuid],'{}',ARRAY[$5]::text[],true,now())`,
      [fixture.pc,createHash("sha256").update(fixture.workerKey).digest("hex"),actor,fixture.owner,destinationOrigin]);
      const source = await client.query<{ key: string; observationId: string }>(`
        SELECT observed_posting_key AS key,source_observation_id AS "observationId"
        FROM record_job_source_observation($1,$2,'extension',true)`, [fixture.posting, postingUrl]);
      const postingKey = source.rows[0].key;
      expect(postingKey).toBe("linkedin:12345");
      await client.query("UPDATE jobs SET source_url=$2,listing_platform_id='linkedin',application_platform_id='workday' WHERE id=$1",
        [fixture.posting, postingUrl]);
      if (applyDestination) await client.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [fixture.posting,destinationUrl]);
      const route = await client.query<{ id: string }>(`INSERT INTO job_application_routes(job_id,posting_key,source_url,route_kind,
        destination_url,destination_platform_id,destination_status,observation_method,evidence_source,observed_at,route_version)
        VALUES($1,$2,$3,'external',$4,'workday','verified','verified_final_main_frame_url','background_verifier',now(),7)
        RETURNING id`, [fixture.posting, postingKey, postingUrl, destinationUrl]);
      await client.query(`UPDATE browser_worker_queue_workers SET browser_submission_origins='{}',
        ats_preparation_origins=ARRAY[$2]::text[],application_route_support=true,last_seen_at=now()
        WHERE id=$1`, [fixture.pc, destinationOrigin]);
      expect((await listAiApplyCandidateWorkers(fixture.ticket)).workers)
        .toContainEqual({ id: fixture.pc, label: "Opted-in Workday PC" });

      const permissionId = randomUUID();
      if (guarded) {
        const missing = await routeAiApplyTicket(fixture.ticket,actor,"no-permission:"+fixture.ticket);
        expect(missing).toMatchObject({reason:"portal_permission_required",requestId:null});
        expect((await client.query("SELECT id FROM browser_worker_queue_jobs WHERE application_id=$1",[fixture.ticket])).rows).toHaveLength(0);
        await client.query(`INSERT INTO ai_apply_portal_grants
          (id,application_id,candidate_id,job_id,route_id,route_version,destination,adapter,version,
           tenant,employer,requisition,region,evidence,approved_by,expires_at,operations,source_authorized,candidate_authorized)
          VALUES($1,$2,$3,$4,$5,7,$6,'workday',1,'acme','acme','JR000123','US','fixture-permission',$7,now()+interval '1 hour',
           ARRAY['request','claim','navigate','prepare','facts','resume','upload'],true,true)`,
          [permissionId,fixture.ticket,fixture.owner,fixture.posting,route.rows[0].id,destinationUrl,actor]);
      }
      const routed = await routeAiApplyTicket(fixture.ticket, actor, `route-workday:${fixture.ticket}`);
      expect(routed.status).toBe("queued");
      const queued = await client.query<{ job_url: string; policy: Record<string, unknown>; routeId: string; routeVersion: number | string;
        routeUrl: string; postingKey: string }>(`SELECT q.job_url,q.browser_policy AS policy,q.application_route_id AS "routeId",
          q.application_route_version AS "routeVersion",q.application_route_destination_url AS "routeUrl",
          q.application_route_posting_key AS "postingKey"
        FROM browser_worker_queue_jobs q WHERE q.id=$1`, [routed.requestId]);
      expect(queued.rows[0]).toMatchObject({ job_url: destinationUrl, routeId: route.rows[0].id, routeVersion: "7",
        routeUrl: destinationUrl, postingKey, policy: { kind: "ats_preparation", origin: destinationOrigin, portal: "workday", jobUrl: destinationUrl } });

      await client.query(`SET search_path TO "${schema}", public`);
      if (guarded) {
        const old = await claimBrowserQueueJob(new Request("http://127.0.0.1/claims", {
          headers:{ Authorization:"Bearer "+fixture.workerKey } }),{
          profiles:[{candidateId:fixture.owner,profileRef:fixture.owner,profileVersion:"route-fixture"}],
          atsPreparationOrigins:[destinationOrigin],atsPreparationOnly:true,applicationRouteSupport:1,
        });
        expect(old).toBeNull();
        expect((await client.query("SELECT status FROM browser_worker_queue_jobs WHERE id=$1",[routed.requestId])).rows[0].status).toBe("queued");
      }
      const claim = await claimBrowserQueueJob(new Request("http://127.0.0.1/claims", {
        method: "POST", headers: { Authorization: `Bearer ${fixture.workerKey}`, "Content-Type": "application/json" },
      }), { profiles: [{ candidateId: fixture.owner, profileRef: fixture.owner, profileVersion: "route-fixture" }],
        atsPreparationOrigins: [destinationOrigin], atsPreparationOnly: true, applicationRouteSupport: 1,
        ...(guarded && {portalAccessSupport:1}) });
      if (guarded) expect(claim).toMatchObject({portalAccess:{policyVersion:1,routeVersion:7,url:destinationUrl}});
      expect(claim).toMatchObject({ requestId: routed.requestId, jobUrl: destinationUrl, applicationRoute: {
        routeId: route.rows[0].id, routeVersion: 7, postingKey, postingUrl, destinationUrl, routeKind: "external",
      }, browserPolicy: { kind: "ats_preparation", portal: "workday", origin: destinationOrigin, jobUrl: destinationUrl } });
      expect((await client.query("SELECT application_route_support,ats_preparation_origins FROM browser_worker_queue_workers WHERE id=$1",
        [fixture.pc])).rows[0]).toMatchObject({ application_route_support: true, ats_preparation_origins: [destinationOrigin] });
      expect(await withQueueLease(new Request("http://127.0.0.1/facts", { headers: {
        Authorization: `Bearer ${fixture.workerKey}`, "x-browser-worker-lease": claim!.leaseToken,
      } }), routed.requestId, async job => ({ url: job.job_url, route: job.application_route_id }), "facts"))
        .toEqual({ url: destinationUrl, route: route.rows[0].id });

      if (guarded) {
        const req = new Request("http://127.0.0.1/facts",{headers:{
          Authorization:"Bearer "+fixture.workerKey,"x-browser-worker-lease":claim!.leaseToken,
        }});
        const effect = vi.fn(async () => "must not run");
        const { GET } = await import("@/app/api/browser-worker/v3/jobs/[id]/portal-access/route");
        const check = (operation:string) => GET(new Request("http://127.0.0.1/portal-access?operation="+operation,
          {headers:req.headers}),{params:{id:routed.requestId!}});
        expect((await check("submit")).status).toBe(400);
        expect((await check("capture")).status).toBe(409);
        expect((await check("upload")).status).toBe(204);
        await client.query("UPDATE jobs SET location='changed' WHERE id=$1",[fixture.posting]);
        expect((await check("upload")).status).toBe(409);
        await expect(withQueueLease(req,routed.requestId,effect,"facts")).rejects.toMatchObject({status:409});
        await client.query("UPDATE jobs SET location=null WHERE id=$1",[fixture.posting]);
        expect((await check("upload")).status).toBe(204);
        await expect(withQueueLease(req,routed.requestId,effect)).rejects.toMatchObject({status:409});
        await expect(withQueueLease(req,routed.requestId,effect,"capture")).rejects.toMatchObject({status:409});
        vi.stubEnv("AI_APPLY_PORTAL_ACCESS_V1","false");
        await expect(withQueueLease(req,routed.requestId,effect,"facts")).rejects.toMatchObject({status:409});
        vi.stubEnv("AI_APPLY_PORTAL_ACCESS_V1","true");
        await client.query("UPDATE ai_apply_portal_grants SET revoked_at=now() WHERE id=$1",[permissionId]);
        expect((await check("upload")).status).toBe(409);
        for (const op of ["facts","resume","prepare","upload"] as const) {
          await expect(withQueueLease(req,routed.requestId,effect,op)).rejects.toMatchObject({status:409});
        }
        expect(effect).not.toHaveBeenCalled();
      }
      await client.query(`UPDATE job_application_routes SET route_version=route_version+1,destination_status='stale' WHERE id=$1`, [route.rows[0].id]);
      const staleRouteRead = vi.fn(async () => "must not read facts");
      await expect(withQueueLease(new Request("http://127.0.0.1/facts", { headers: {
        Authorization: `Bearer ${fixture.workerKey}`, "x-browser-worker-lease": claim!.leaseToken,
      } }), routed.requestId, staleRouteRead, "facts"))
        .rejects.toMatchObject({ status: 409 });
      expect(staleRouteRead).not.toHaveBeenCalled();
      expect((await client.query("SELECT job_url,application_route_id,application_route_version,application_route_destination_url,application_route_posting_key FROM browser_worker_queue_jobs WHERE id=$1",
        [routed.requestId])).rows[0]).toMatchObject({ job_url: destinationUrl, application_route_id: route.rows[0].id,
          application_route_version: "7", application_route_destination_url: destinationUrl, application_route_posting_key: postingKey });
      expect((await client.query("SELECT count(*)::int AS n FROM browser_worker_submission_attempts WHERE application_id=$1",
        [fixture.ticket])).rows[0].n).toBe(0);
    } finally {
      if (fixture) {
        await client.query("DELETE FROM browser_worker_queue_jobs WHERE application_id=$1", [fixture.ticket]);
        await client.query("DELETE FROM job_application_routes WHERE job_id=$1", [fixture.posting]);
        await client.query("DELETE FROM job_source_observations WHERE job_id=$1", [fixture.posting]);
        await client.query("DELETE FROM browser_worker_queue_handoffs WHERE application_id=$1", [fixture.ticket]);
        await client.query("DELETE FROM browser_worker_queue_routing_events WHERE application_id=$1", [fixture.ticket]);
        await client.query("DELETE FROM application_resume_exports WHERE application_id=$1", [fixture.ticket]);
        await client.query("DELETE FROM application_resume_versions WHERE id=$1", [fixture.version]);
        await client.query("DELETE FROM target_jobs WHERE id=$1", [fixture.lane]);
        await client.query("DELETE FROM applications WHERE id=$1", [fixture.ticket]);
        await client.query("DELETE FROM jobs WHERE id=$1", [fixture.posting]);
        await client.query("DELETE FROM candidates WHERE id=$1", [fixture.owner]);
        await client.query("DELETE FROM browser_worker_queue_workers WHERE id=$1", [fixture.pc]);
      }
      vi.stubEnv("AI_APPLY_PORTAL_ACCESS_V1",previousAccess);
      if (previousRoutes === undefined) vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", undefined);
      else vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", previousRoutes);
      if (previousObservations === undefined) vi.stubEnv("JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED", undefined);
      else vi.stubEnv("JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED", previousObservations);
      if (previousAtsEnabled === undefined) vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", undefined);
      else vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", previousAtsEnabled);
      if (previousAtsSites === undefined) vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", undefined);
      else vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", previousAtsSites);
    }
  });

  it.each(["employer_account_not_found", "employer_account_credential_missing", "employer_account_history_requires_review",
    "employer_account_verification_required", "employer_account_sign_in_required", "stored_password_failed"])(
    "C4 EC-51 account reason %s reaches the AE attention path without submitting or changing stage", async reason => {
      const client = db.client!;
      await client.query("BEGIN");
      try {
        vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "true");
        vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", JSON.stringify([{portal:"ashby",origin:"https://jobs.ashbyhq.com"}]));
        const f = await resetFixture("unused", false, "https://jobs.ashbyhq.com/example/c4-role", true);
        const claim = await pollResetPool(f.workerKey, f.owner, "https://jobs.ashbyhq.com", "c4-profile", true);
        expect(claim?.requestId).toBe(f.run);
        await recordBrowserQueueResult(new Request("http://127.0.0.1/result", { headers: {
          Authorization: "Bearer " + f.workerKey, "X-Browser-Worker-Lease": claim!.leaseToken,
        }}), f.run, { status: "needs_human", reason });
        expect((await read(f.ticket)).details).toMatchObject({ status: "needs_human", reason });
        expect((await client.query("SELECT ae_stage,application_stage,applied_at,ae_applied_at FROM applications WHERE id=$1",[f.ticket])).rows[0])
          .toMatchObject({ ae_stage: "ready_for_application", application_stage: "ready_for_application", applied_at: null, ae_applied_at: null });
        expect((await client.query("SELECT count(*)::int n FROM browser_worker_submission_attempts WHERE application_id=$1",[f.ticket])).rows[0].n).toBe(0);
      } finally { await client.query("ROLLBACK"); vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED",undefined); vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES",undefined); }
    });

  async function browserGrantFixture() {
    const f = await resetFixture("unused",false);
    const client = db.client!;
    const profileVersion = "grant-test-profile";
    const pcRequest = new Request("http://127.0.0.1/claims",{headers:{Authorization:"Bearer "+f.workerKey}});
    const prepare = async (runId: string, { expired = true, refusal }: {expired?:boolean;refusal?:string} = {}) => {
      await client.query(`UPDATE browser_worker_queue_jobs SET status='prepared',attempt=1,profile_version=$2,
        completed_at=now()-interval '4 minutes',
        lease_token_hash=repeat('b',64),lease_expires_at=now()+$3::interval,
        result='{"status":"prepared","reason":"final_review_ready","submissionReady":true,"browserReview":true}',
        result_hash=repeat('c',64) WHERE id=$1`,[runId,profileVersion,expired ? '-1 minute' : '4 minutes']);
      if (refusal) await client.query(`INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason)
        VALUES($1,$2,$3,$4)`,[f.ticket,actor,"browser-grant:"+runId,refusal]);
    };
    const recover = (version=profileVersion) => recoverForPollingPc(pcRequest,{
      profiles:[{candidateId:f.owner,profileRef:f.owner,profileVersion:version}],
      browserSubmissionOrigins:["https://www.linkedin.com"],
    });
    return {...f,prepare,recover,profileVersion};
  }

  it.each([undefined,"submission_grant_facts_changed","submission_grant_lease_expired"])(
    "requeues an expired browser Review with no attempt for grant outcome %s", async refusal => {
      const f = await browserGrantFixture();
      await f.prepare(f.run,{refusal});
      const original = await f.oldRun();
      expect(await f.recover("different-profile")).toBe(false);
      expect(await f.recover()).toBe(true);
      expect(await f.recover()).toBe(false);
      const claim = await pollResetPool(f.workerKey,f.owner,"https://www.linkedin.com",f.profileVersion);
      expect(claim?.requestId).toBeTruthy();
      expect(claim?.requestId).not.toBe(f.run);
      const retry = (await db.client!.query(`SELECT idempotency_key,profile_version,export_id
        FROM browser_worker_queue_jobs WHERE id=$1`,[claim!.requestId])).rows[0];
      expect(retry).toEqual({idempotency_key:"ai:grant-retry:"+f.run,profile_version:f.profileVersion,export_id:f.exportId});
      expect(await f.oldRun()).toEqual(original);
      expect(await getAiApplyRun(f.run)).toMatchObject({current:false,currentRunId:claim!.requestId,
        ai_apply:{reason:refusal ?? "submission_authorization_expired"}});
    });

  it("shows a refusal while the lease is live, then retains permanent blockers for staff", async () => {
    const live = await browserGrantFixture();
    await live.prepare(live.run,{expired:false,refusal:"submission_grant_facts_changed"});
    expect(await read(live.ticket)).toMatchObject({owned:true,details:{status:"prepared",reason:"submission_grant_facts_changed"}});
    expect(await live.recover()).toBe(false);
    await expect(completeAiApplyHandoff(live.run,actor,"take_over")).rejects.toMatchObject({status:409});

    const denied = await browserGrantFixture();
    await denied.prepare(denied.run,{refusal:"submission_grant_posting_changed"});
    expect(await read(denied.ticket)).toMatchObject({owned:false,
      details:{status:"needs_human",reason:"submission_grant_posting_changed"}});
    expect(await denied.recover()).toBe(false);
  });

  it("does not retry an expired browser Review when a durable attempt exists", async () => {
    const f = await browserGrantFixture();
    await f.prepare(f.run,{refusal:"submission_grant_facts_changed"});
    await db.client!.query(`INSERT INTO browser_worker_submission_attempts(request_id,application_id,provider,
      receipt_public_key,facts_digest,started_at,expires_at)
      VALUES($1,$2,'fixture','fixture',repeat('a',64),now()-interval '5 minutes',now()-interval '4 minutes')`,[f.run,f.ticket]);
    expect(await f.recover()).toBe(false);
    expect(await read(f.ticket)).toMatchObject({details:{status:"submission_unknown",reason:"submission_unknown"}});
  });

  it("stops grant recovery after two retries in the rolling window", async () => {
    const f = await browserGrantFixture();
    let run = f.run;
    for (let attempt=0; attempt<2; attempt++) {
      await f.prepare(run,{refusal:"submission_grant_facts_changed"});
      expect(await f.recover()).toBe(true);
      run = (await read(f.ticket)).details.requestId;
    }
    await f.prepare(run,{refusal:"submission_grant_facts_changed"});
    expect(await f.recover()).toBe(false);
    expect(await read(f.ticket)).toMatchObject({details:{requestId:run,status:"needs_human",reason:"submission_grant_facts_changed"}});
    expect((await db.client!.query(`SELECT count(*)::int AS total FROM browser_worker_queue_jobs
      WHERE application_id=$1 AND starts_with(idempotency_key,'ai:grant-retry:')`,[f.ticket])).rows[0].total).toBe(2);
  });

  it("will not substitute an older file when a newer PDF is waiting for storage", async () => {
    const f = await resetFixture("unused", false);
    const client = db.client!;
    await client.query("BEGIN");
    try {
      const later = randomUUID();
      await client.query(`UPDATE application_resume_exports SET updated_at=now()+interval '1 day' WHERE id=$1`, [f.exportId]);
      await client.query(`INSERT INTO application_resume_exports VALUES($1,$2,$3,'created','pdf',repeat('b',64),60,NULL,NULL,NULL,now()+interval '1 hour',now()+interval '1 hour')`,
        [later,f.ticket,f.version]);
      const readExport = async () => (await client.query(`SELECT x.id FROM applications a ${browserQueueSnapshotSql.sourceJoins} WHERE a.id=$1`,[f.ticket])).rows;
      expect(await readExport()).toEqual([]);
      await client.query("UPDATE application_resume_exports SET storage_provider='approved_pdf_staging',file_path='new.pdf' WHERE id=$1",[later]);
      expect(await readExport()).toEqual([{id:later}]);
    } finally { await client.query("ROLLBACK"); }
  });

  it("exposes only the exact approved current Studio release when the archive location is missing", async () => {
    const f = await resetFixture("unused", false);
    const client = db.client!;
    const workflow = randomUUID();
    const current = async () => {
      const { rows: [row] } = await client.query(`SELECT
        (SELECT x.id FROM applications a ${browserQueueSnapshotSql.sourceJoins}
          WHERE a.id=$1 AND ${browserQueueSnapshotSql.ready}) AS worker,
        (SELECT approved_pdf.id FROM applications a LEFT JOIN application_resume_versions rv ON rv.id=a.tailored_resume_version_id
          ${APPROVED_RESUME_PDF_JOIN} WHERE a.id=$1) AS staff`, [f.ticket]);
      return [row.worker, row.staff];
    };
    await client.query("BEGIN");
    try {
      await client.query(`ALTER TABLE application_ai_workflows ADD COLUMN application_id uuid, ADD COLUMN status text;
        ALTER TABLE application_resume_versions ADD COLUMN content jsonb, ADD COLUMN formatting jsonb,
          ADD COLUMN generated_text text, ADD COLUMN release_receipt jsonb;`);
      await client.query("UPDATE application_resume_exports SET storage_provider=NULL,file_path=NULL WHERE id=$1", [f.exportId]);
      expect(await current()).toEqual([null, null]);
      await client.query(`INSERT INTO application_ai_workflows(id,config_snapshot,application_id,status)
        VALUES($1,'{"pipelineVariant":"resume_evidence_v2"}',$2,'completed')`, [workflow, f.ticket]);
      await client.query("UPDATE applications SET ai_workflow_id=$2 WHERE id=$1", [f.ticket, workflow]);
      await client.query("UPDATE application_resume_versions SET workflow_id=$2,content='{\"document\":\"approved saved revision\"}' WHERE id=$1",
        [f.version, workflow]);
      expect(await current()).toEqual([null, null]);
      // Use the existing publisher's receipt format, independent of the recovery helper.
      await client.query(`UPDATE application_resume_versions v SET release_receipt=jsonb_build_object(
        'exportId',$2::text,'pdfHash',repeat('c',64),'contentHash',repeat('d',64),'approvedBy',$3::text,
        'approvedAt','2026-12-07T10:00:00.000Z','revision',v.id::text||':'||
        encode(sha256(convert_to(jsonb_build_array(v.content,v.formatting,v.generated_text)::text,'UTF8')),'hex')) WHERE id=$1`,
      [f.version, f.exportId, actor]);
      expect(await current()).toEqual([f.exportId, f.exportId]);
      await client.query("UPDATE application_ai_workflows SET status='processing' WHERE id=$1", [workflow]);
      expect(await current()).toEqual([null, null]);
      await client.query("UPDATE application_ai_workflows SET status='completed' WHERE id=$1", [workflow]);
      await client.query("UPDATE application_resume_exports SET file_size_bytes=4 WHERE id=$1", [f.exportId]);
      expect(await current()).toEqual([null, null]);
      await client.query("UPDATE application_resume_exports SET file_size_bytes=60 WHERE id=$1", [f.exportId]);
      await client.query("UPDATE application_resume_exports SET storage_provider='approved_pdf_staging',file_path='approved.pdf' WHERE id=$1", [f.exportId]);
      expect(await current()).toEqual([f.exportId, f.exportId]);
      await client.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason) VALUES($1,$2,'approved_pdf_unavailable')", [f.ticket,actor]);
      await resumePdfHandoff(f.ticket);
      expect((await client.query("SELECT reason FROM browser_worker_queue_handoffs WHERE application_id=$1",[f.ticket])).rows[0].reason).toBe("approved_pdf_unavailable");
      await client.query("DELETE FROM browser_worker_queue_jobs WHERE application_id=$1", [f.ticket]);
      await resumePdfHandoff(f.ticket);
      await resumePdfHandoff(f.ticket);
      expect((await client.query("SELECT status,export_id FROM browser_worker_queue_jobs WHERE application_id=$1",[f.ticket])).rows)
        .toEqual([{status:"queued",export_id:f.exportId}]);
      await client.query("UPDATE application_resume_exports SET storage_provider='sharepoint',storage_url='https://example.test/file.pdf',file_path=NULL WHERE id=$1", [f.exportId]);
      expect(await current()).toEqual([f.exportId, f.exportId]);
      await client.query("UPDATE application_resume_versions SET content='{\"document\":\"unapproved changed revision\"}' WHERE id=$1", [f.version]);
      expect(await current()).toEqual([null, null]);
    } finally { await client.query("ROLLBACK"); }
  });

  it("keeps an employer sign-in blocker held across ordinary polls and consumes an explicit reset once", async () => {
    const origin = "https://careers.example.org";
    vi.stubEnv("AI_APPLY_BROWSER_SUBMIT_SITES", JSON.stringify([{
      origin, receiptUrl: origin + "/confirmation", submitLabel: "Submit application",
      confirmationHeading: "Application received", referenceLabel: "Application ID", postingLinkLabel: "Job posting",
    }]));
    try {
      const f = await resetFixture("employer_sign_in_required", false, origin + "/jobs/42");
      const first = await pollResetPool(f.workerKey, f.owner, origin);
      expect(first).toMatchObject({ requestId: f.run, browserPolicy: { origin } });
      await recordBrowserQueueResult(new Request("http://127.0.0.1/result", { headers: {
        Authorization: "Bearer " + f.workerKey, "x-browser-worker-lease": first!.leaseToken,
      } }), f.run, { status: "needs_human", reason: "employer_sign_in_required" });
      const oldRun = await f.oldRun();

      expect(await pollResetPool(f.workerKey, f.owner, origin)).toBeNull();
      expect(await pollResetPool(f.workerKey, f.owner, origin, "updated-profile")).toBeNull();
      expect((await read(f.ticket)).details).toMatchObject({ requestId: f.run, reason: "employer_sign_in_required" });

      expect(await resetAiApplyActivity(f.ticket, actor, await f.expected())).toMatchObject({ status: "queued", requestId: null, reason: null });
      expect((await read(f.ticket)).details).toMatchObject({ status: "queued", reason: "staff_reset_waiting_worker", missingQuestions: [] });
      const next = await pollResetPool(f.workerKey, f.owner, origin);
      expect(next).toMatchObject({ attempt: 1, manifest: { applicationId: f.ticket } });
      expect(next!.requestId).not.toBe(f.run);
      expect(await pollResetPool(f.workerKey, f.owner, origin)).toBeNull();
      expect(await f.oldRun()).toEqual(oldRun);
      expect((await db.client!.query("SELECT count(*)::int AS total FROM browser_worker_queue_jobs WHERE application_id=$1", [f.ticket])).rows[0].total).toBe(2);
    } finally { vi.stubEnv("AI_APPLY_BROWSER_SUBMIT_SITES", undefined); }
  });

  it.each([["needs_human", "missing_required_answers"], ["failed", "approved_answers_load_failed"]] as const)(
    "resets a re-reviewed ATS %s answer stop once, using the current review version and no stale worker ID", async (status, reason) => {
    const origin = "https://job-boards.greenhouse.io";
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", JSON.stringify([{ portal:"greenhouse", origin }]));
    try {
      const f = await resetFixture("missing_required_answers", false, origin + "/acme/jobs/42", true);
      await db.client!.query(`UPDATE browser_worker_queue_jobs SET status=$2,attempt=1,
        completed_at=now()-interval '3 minutes',result_hash=repeat('d',64),result=$3::jsonb
        WHERE id=$1`, [f.run, status, JSON.stringify({status, reason,
          ...(status === "needs_human" && {missingQuestions:["Commute?"]})})]);
      const old = await f.oldRun(), stale = await f.expected();
      await db.client!.query(`INSERT INTO browser_worker_queue_handoffs(application_id,requested_by)
        VALUES ($1,$2)`, [f.ticket, actor]);
      const current = await f.expected();
      expect(current.runId).toBeNull();
      expect((await read(f.ticket)).details.canResetAnswerHandoff).toBe(true);
      await expect(resetAiApplyActivity(f.ticket, actor, stale)).rejects.toThrow("Refresh");
      await expect(resetAiApplyActivity(f.ticket, actor, { ...current, createdAt: "2020-01-01T00:00:00Z" })).rejects.toThrow("Refresh");
      const reset = await resetAiApplyActivity(f.ticket, actor, current);
      expect(reset).toMatchObject({status:"queued",requestId:null,reason:null});
      expect(await resetAiApplyActivity(f.ticket, actor, current)).toEqual(reset);
      const claim = await pollResetPool(f.workerKey, f.owner, origin, "ats-profile", true);
      expect(claim).toMatchObject({manifest:{applicationId:f.ticket}, browserPolicy:{kind:"ats_preparation", origin}});
      expect(claim!.requestId).not.toBe(f.run);
      expect(await f.oldRun()).toEqual(old);
      expect((await db.client!.query("SELECT count(*)::int AS count FROM browser_worker_submission_attempts WHERE application_id=$1", [f.ticket])).rows[0].count).toBe(0);
    } finally {
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED",undefined);
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES",undefined);
    }
  });

  it("picks up a new candidate after registration and keeps unrelated candidates off the new worker", async () => {
    const origin = "https://job-boards.greenhouse.io";
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", JSON.stringify([{ portal:"greenhouse", origin }]));
    const client = db.client!;
    await client.query("BEGIN");
    try {
      const first = await resetFixture("unused", false, origin + "/acme/jobs/43", true);
      const other = await resetFixture("unused", false, origin + "/acme/jobs/44", true);
      const ids = [first.ticket, other.ticket];
      await client.query("DELETE FROM browser_worker_queue_jobs WHERE application_id=ANY($1::uuid[])", [ids]);
      await client.query("UPDATE browser_worker_queue_workers SET advertised_candidate_ids='{}' WHERE id=ANY($1::uuid[])", [[first.pc,other.pc]]);
      for (const id of ids) {
        await client.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by) VALUES($1,$2)", [id,actor]);
        await dispatchReviewedAiTicket(id);
      }
      const assignments = async () => (await client.query(
        "SELECT application_id,candidate_id,worker_id FROM browser_worker_queue_jobs WHERE application_id=ANY($1::uuid[])", [ids])).rows;
      expect(await assignments()).toEqual([]);
      const workerId = randomUUID(), workerKey = "tbwq_" + createHash("sha256").update(randomUUID()).digest("hex");
      await client.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,
        advertised_candidate_ids,ats_preparation_origins,last_seen_at)
        VALUES($1,'New PC',$2,$3,ARRAY[$4::uuid],ARRAY[$5::text],now())`,
        [workerId,createHash("sha256").update(workerKey).digest("hex"),actor,first.owner,origin]);
      const request = new Request("http://127.0.0.1/claims", { headers: { Authorization: `Bearer ${workerKey}` } });
      const poll = (candidateId: string) => discoverReviewedTicket(request, { profiles: [{ candidateId }], atsPreparationOrigins: [origin] });
      expect(await poll(other.owner)).toBe(false);
      expect(await poll(first.owner)).toBe(true);
      expect(await poll(first.owner)).toBe(false);
      expect(await assignments()).toEqual([{application_id:first.ticket,candidate_id:first.owner,worker_id:workerId}]);
    } finally {
      await client.query("ROLLBACK");
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "false");
    }
  });

  it("ignores a stale duplicate PC when dispatching a reviewed ATS ticket", async () => {
    const origin = "https://job-boards.greenhouse.io";
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", JSON.stringify([{ portal:"greenhouse", origin }]));
    const client = db.client!;
    await client.query("BEGIN");
    try {
      const f = await resetFixture("unused", false, origin + "/acme/jobs/42", true);
      await client.query("DELETE FROM browser_worker_queue_jobs WHERE application_id=$1", [f.ticket]);
      await client.query("UPDATE browser_worker_queue_workers SET last_seen_at=now() WHERE id=$1", [f.pc]);
      await client.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,
        advertised_candidate_ids,ats_preparation_origins,last_seen_at)
        VALUES($1,'Old PC',$2,$3,ARRAY[$4::uuid],ARRAY[$5::text],now()-interval '2 days')`,
        [randomUUID(),createHash("sha256").update(randomUUID()).digest("hex"),actor,f.owner,origin]);
      await client.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by) VALUES($1,$2)",[f.ticket,actor]);
      await dispatchReviewedAiTicket(f.ticket);
      expect((await client.query("SELECT worker_id FROM browser_worker_queue_jobs WHERE application_id=$1",[f.ticket])).rows)
        .toEqual([{worker_id:f.pc}]);
    } finally {
      await client.query("ROLLBACK");
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "false");
    }
  });

  it.each(["false","verified-external"])("routes a pinned ATS ticket without a route row and retains final review, rollout=%s", async rollout => {
    const origin = "https://job-boards.greenhouse.io";
    const previousRoutes = process.env.JOB_APPLICATION_ROUTES_ENABLED;
    vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED",rollout);
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", JSON.stringify([{ portal:"greenhouse", origin }]));
    try {
      const f = await resetFixture("unused", false, origin + "/acme/jobs/42", true);
      expect(await pollResetPool(f.workerKey, f.owner, origin, "ats-profile", false)).toBeNull();
      const claim = await pollResetPool(f.workerKey, f.owner, origin, "ats-profile", true);
      expect(claim).toMatchObject({requestId:f.run,jobUrl:origin+"/acme/jobs/42",
        browserPolicy:{kind:"ats_preparation",origin,portal:"greenhouse",jobUrl:origin+"/acme/jobs/42"}});
      expect((await db.client!.query("SELECT application_route_id FROM browser_worker_queue_jobs WHERE id=$1",[f.run])).rows[0])
        .toEqual({application_route_id:null});
      const recorded = await recordBrowserQueueResult(new Request("http://127.0.0.1/result", {headers:{
        Authorization:"Bearer "+f.workerKey,"x-browser-worker-lease":claim!.leaseToken,
      }}), f.run, {status:"prepared",reason:"final_review_ready"});
      expect(recorded).toMatchObject({status:"prepared"});
      expect((await db.client!.query("SELECT status,result->>'reason' AS reason FROM browser_worker_queue_jobs WHERE id=$1",[f.run])).rows[0])
        .toEqual({status:"prepared",reason:"final_review_ready"});
      expect((await db.client!.query("SELECT count(*)::int AS count FROM browser_worker_submission_attempts WHERE application_id=$1",[f.ticket])).rows[0].count)
        .toBe(0);
    } finally {
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED",undefined);
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES",undefined);
      vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED",previousRoutes);
    }
  });

  it("S19 accepts an aggregator destination, routes the ticket, and stops at worker Review", async () => {
    const origin = "https://job-boards.greenhouse.io";
    const sourceUrl = "https://hiring.cafe/jobs/123";
    const destinationUrl = origin + "/acme/jobs/123";
    const owner = randomUUID(), posting = randomUUID(), ticket = randomUUID(), pc = randomUUID();
    const version = randomUUID(), exportId = randomUUID(), targetJob = randomUUID(), suggestion = randomUUID(), agentRun = randomUUID();
    const workerKey = "tbwq_" + createHash("sha256").update(randomUUID()).digest("hex");
    const profileVersion = "s19-destination-profile";
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", JSON.stringify([{ portal: "greenhouse", origin }]));
    try {
      await db.client!.query("INSERT INTO candidates VALUES($1,'active','applying','S19 synthetic candidate')", [owner]);
      await db.client!.query(`INSERT INTO jobs(id,company,title,apply_url,source_url,is_active,company_website)
        VALUES($1,'S19 synthetic employer','Engineer',$2,$2,true,'https://acme.example')`, [posting, sourceUrl]);
      await db.client!.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,
          tailored_resume_version_id,ae_reviewed_at,ae_reviewed_by_user_id,assigned_to_user_id)
        VALUES($1,$2,$3,'ready_for_application','ready_for_application','in_progress','approved',$4,now(),$5,$5)`,
      [ticket, owner, posting, version, actor]);
      await db.client!.query("INSERT INTO target_jobs VALUES($1,$2,$3)", [targetJob, owner, posting]);
      await db.client!.query("INSERT INTO application_resume_versions VALUES($1,$2,$3,$4,$5,NULL,'approved')",
        [version, owner, ticket, posting, targetJob]);
      await db.client!.query(`INSERT INTO application_resume_exports VALUES($1,$2,$3,'created','pdf',$4,60,'r2',null,'s19.pdf',now(),now())`,
        [exportId, ticket, version, "d".repeat(64)]);
      await db.client!.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,
          advertised_candidate_ids,browser_submission_origins,ats_preparation_origins)
        VALUES($1,'S19 synthetic PC',$2,$3,ARRAY[$4::uuid],ARRAY[]::text[],ARRAY[$5::text])`,
      [pc, createHash("sha256").update(workerKey).digest("hex"), actor, owner, origin]);
      await db.client!.query(`INSERT INTO ai_apply_agent_runs(id,automation_id,application_id,candidate_id,mode,prompt_version,outcome)
        VALUES($1,'ai_apply_destination_resolver',$2,$3,'suggest','destination-resolver-v1','ok')`, [agentRun, ticket, owner]);
      await db.client!.query(`INSERT INTO ai_apply_agent_suggestions(id,run_id,automation_id,application_id,candidate_id,kind,payload,evidence)
        VALUES($1,$2,'ai_apply_destination_resolver',$3,$4,'destination_resolution',
          $5::jsonb,'{"method":"anchor"}'::jsonb)`, [suggestion, agentRun, ticket, owner,
        JSON.stringify({ resolvedUrl: destinationUrl, host: "job-boards.greenhouse.io", atsFamily: "greenhouse", method: "anchor", confidence: 1 })]);

      // Real SQL for the one-click list: the link waits until its job number is on record.
      await db.client!.query("CREATE TABLE IF NOT EXISTS job_identities(job_id uuid NOT NULL, identity text NOT NULL)");
      expect([...await batchReadyDestinations([suggestion])]).toEqual([]);
      await db.client!.query("INSERT INTO job_identities(job_id,identity) VALUES($1,'greenhouse:acme:123')", [posting]);
      expect([...await batchReadyDestinations([suggestion])]).toEqual([suggestion]);

      const accepted = await applyAiApplyDestinationSuggestionForViewer({ suggestionId: suggestion, viewerId: actor, canManage: false });
      expect(accepted).toEqual({ applicationId: ticket, destinationUrl });
      const route = await routeAiApplyTicket(ticket, actor, `destination:${suggestion}`);
      expect(route).toMatchObject({ status: "queued", reason: null });
      const claim = await pollResetPool(workerKey, owner, origin, profileVersion, true);
      expect(claim).toMatchObject({ requestId: route.requestId, jobUrl: destinationUrl,
        browserPolicy: { kind: "ats_preparation", origin, portal: "greenhouse", jobUrl: destinationUrl } });
      const prepared = await recordBrowserQueueResult(new Request("http://127.0.0.1/result", { headers: {
        Authorization: "Bearer " + workerKey, "x-browser-worker-lease": claim!.leaseToken,
      } }), claim!.requestId, { status: "prepared", reason: "final_review_ready" });
      expect(prepared).toMatchObject({ status: "prepared" });
      expect((await db.client!.query("SELECT status,result->>'reason' AS reason,job_url FROM browser_worker_queue_jobs WHERE id=$1", [route.requestId])).rows[0])
        .toEqual({ status: "prepared", reason: "final_review_ready", job_url: destinationUrl });
      expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_submission_attempts WHERE application_id=$1", [ticket])).rows[0].n)
        .toBe(0);
    } finally {
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", undefined);
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", undefined);
    }
  });

  const questionLoopOrigin = "https://job-boards.greenhouse.io";
  const questionLoopQuestion = "Can you work weekends?";
  type QuestionLoopFixture = Awaited<ReturnType<typeof resetFixture>>;
  const questionLoopRequest = (f: QuestionLoopFixture, leaseToken?: string) => new Request("http://127.0.0.1/question-loop", {
    headers: { Authorization: "Bearer " + f.workerKey, ...(leaseToken ? { "x-browser-worker-lease": leaseToken } : {}) },
  });
  const questionLoopInput = (f: QuestionLoopFixture) => ({
    profiles: [{ candidateId: f.owner, profileRef: f.owner, profileVersion: "question-loop-profile" }],
    browserSubmissionOrigins: [], atsPreparationOrigins: [questionLoopOrigin], atsPreparationOnly: true,
  });
  const reportQuestionLoop = (f: QuestionLoopFixture, claim: NonNullable<Awaited<ReturnType<typeof pollResetPool>>>,
    missingQuestions = [questionLoopQuestion]) =>
    recordBrowserQueueResult(questionLoopRequest(f, claim.leaseToken), claim.requestId, {
      status: "needs_human", reason: "missing_required_answers", missingQuestions,
    });
  const questionLoopPoll = (f: QuestionLoopFixture) => claimBrowserQueueJob(questionLoopRequest(f), questionLoopInput(f));
  const questionLoopState = async (tickets: string[]) => (await db.client!.query(`SELECT id,application_stage,ae_stage,applied_at,ae_applied_at,
    (SELECT count(*)::int FROM browser_worker_submission_attempts t WHERE t.application_id=a.id) AS submissions
    FROM applications a WHERE id=ANY($1::uuid[]) ORDER BY id`, [tickets])).rows;
  async function withQuestionLoopAts(run: (fixtures: QuestionLoopFixture[]) => Promise<void>) {
    const fixtures: QuestionLoopFixture[] = [];
    const unrelated = async () => (await db.client!.query(`SELECT to_jsonb(a) AS application,
      (SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id),'[]'::jsonb) FROM browser_worker_queue_jobs q WHERE q.application_id=a.id) AS runs
      FROM applications a WHERE a.id=$1`, [app])).rows;
    const untouched = await unrelated();
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", JSON.stringify([{ portal: "greenhouse", origin: questionLoopOrigin }]));
    try { await run(fixtures); expect(await unrelated()).toEqual(untouched); }
    finally {
      // These scenarios must not become input to the later shared bulk-reset fixtures.
      for (const f of fixtures) {
        await db.client!.query("DELETE FROM applications WHERE id=$1", [f.ticket]);
        await db.client!.query("DELETE FROM notifications WHERE entity_id=$1", [f.ticket]);
        await db.client!.query("DELETE FROM application_resume_exports WHERE application_id=$1", [f.ticket]);
        await db.client!.query("DELETE FROM application_resume_versions WHERE id=$1", [f.version]);
        await db.client!.query("DELETE FROM target_jobs WHERE id=$1", [f.lane]);
        await db.client!.query("DELETE FROM jobs WHERE id=$1", [f.posting]);
      }
      for (const f of fixtures) {
        await db.client!.query("DELETE FROM browser_worker_queue_workers WHERE id=$1", [f.pc]);
        await db.client!.query("DELETE FROM candidates WHERE id=$1", [f.owner]);
      }
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", undefined);
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", undefined);
    }
  }
  const seedQuestionLoopAnswer = (f: QuestionLoopFixture, reviewedAt: string, question = questionLoopQuestion) =>
    db.client!.query(`INSERT INTO candidate_application_facts
    (candidate_id,section,question,question_key,value_kind,disposition,answer_value,source_kind,source_ref,
      created_by_user_id,review_state,reviewed_by_user_id,reviewed_at)
    VALUES($1,'Screening',$2,$3,'boolean','known','true'::jsonb,'document',$6,$4,'approved',$4,$5::timestamptz)`,
  [f.owner, question, applicationQuestionKey(question), actor, reviewedAt, `staff-entry:${actor}:worker-request:${f.run}`]);

  it.each(["immediate", "deferred", "partial sibling"])("maintains ticket isolation for shared questions (%s)", async mode => {
    await withQuestionLoopAts(async fixtures => {
      const sibling = await resetFixture("unused", false, questionLoopOrigin + "/synthetic/jobs/633", true);
      fixtures.push(sibling);
      const otherQuestion = "Can you travel for work?";
      await reportQuestionLoop(sibling, (await questionLoopPoll(sibling))!,
        mode === "partial sibling" ? [questionLoopQuestion, otherQuestion] : [questionLoopQuestion]);
      if (mode === "partial sibling") {
        await approveAiTicketAnswer(sibling.ticket, actor, { question: otherQuestion, valueType: "boolean", answer: false });
      }
      const target = await resetFixture("unused", false, questionLoopOrigin + "/synthetic/jobs/634", true, sibling);
      fixtures.push(target);
      await reportQuestionLoop(target, (await questionLoopPoll(target))!);
      const original = await sibling.oldRun();
      const pollRecovery = () => recoverForPollingPc(questionLoopRequest(target), questionLoopInput(target));
      if (mode === "deferred") {
        await seedQuestionLoopAnswer(target, (await db.client!.query("SELECT clock_timestamp()::text AS at")).rows[0].at);
        expect(await pollRecovery()).toBe(true);
      } else {
        await approveAiTicketAnswer(target.ticket, actor, { question: questionLoopQuestion, valueType: "boolean", answer: true });
      }
      expect((await db.client!.query(`SELECT application_id,status FROM browser_worker_queue_jobs
        WHERE candidate_id=$1 AND id<>ALL($2::uuid[])`, [target.owner, [target.run, sibling.run]])).rows)
        .toEqual([{ application_id: target.ticket, status: "queued" }]);
      expect(await pollRecovery()).toBe(false);
      const fresh = (await questionLoopPoll(target))!;
      expect(fresh.manifest.applicationId).toBe(target.ticket);
      await recordBrowserQueueResult(questionLoopRequest(target, fresh.leaseToken), fresh.requestId,
        { status: "needs_human", reason: "unsupported_portal_step" });
      expect(await pollRecovery()).toBe(false);
      expect(await questionLoopPoll(sibling)).toBeNull();
      expect(await sibling.oldRun()).toEqual(original);
      expect((await db.client!.query("SELECT id,status FROM browser_worker_queue_jobs WHERE application_id=$1", [sibling.ticket])).rows)
        .toEqual([{ id: sibling.run, status: "needs_human" }]);
      // The answer is still available to a later explicit attempt.
      expect(await getApprovedApplicationAnswers(sibling.owner, sibling.posting, [questionLoopQuestion]))
        .toMatchObject({ answers: { [questionLoopQuestion]: "Yes" } });
    });
  });

  it.each(["individual", "Review reached filter"])("preserves a sibling at manual Review through approvals, polls, and general bulk resets until an explicit %s reset", async mode => {
    await withQuestionLoopAts(async fixtures => {
      const target = await resetFixture("unused", false, questionLoopOrigin + "/synthetic/jobs/636", true);
      fixtures.push(target);
      await reportQuestionLoop(target, (await questionLoopPoll(target))!);
      const reviewed = await resetFixture("unused", false, questionLoopOrigin + "/synthetic/jobs/637", true, target);
      fixtures.push(reviewed);
      // Terminal results are immutable. Seed a completed draft after its browser lease expired.
      await db.client!.query(`UPDATE browser_worker_queue_jobs SET status='prepared',attempt=1,
        completed_at=now()-interval '4 minutes',lease_token_hash=repeat('b',64),lease_expires_at=now()-interval '1 minute',
        result='{"status":"prepared","reason":"final_review_ready","manualReview":true}',result_hash=repeat('c',64)
        WHERE id=$1`, [reviewed.run]);
      await currentReviewPresence(reviewed.run);
      const original = await reviewed.oldRun();
      await approveAiTicketAnswer(target.ticket, actor, { question: questionLoopQuestion, valueType: "boolean", answer: true });
      expect(await recoverForPollingPc(questionLoopRequest(target), questionLoopInput(target))).toBe(false);
      expect((await questionLoopPoll(target))!.manifest.applicationId).toBe(target.ticket);
      const stillReviewed = async () => {
        expect((await read(reviewed.ticket)).details).toMatchObject({ requestId: reviewed.run, reason: "manual_final_review_ready" });
        expect(await reviewed.oldRun()).toEqual(original);
      };
      await stillReviewed();
      const filter = (action = "") => parseAiApplyQueueFilters(new URLSearchParams({ candidateId: target.owner, action }));
      for (const view of ["ai_apply_attention", "ai_apply_history"]) {
        expect(await resetAllAiApplyActivities(actor, null, view, filter())).toMatchObject({ resetCount: 0 });
        await stillReviewed();
      }
      if (mode === "individual") {
        await resetAiApplyActivity(reviewed.ticket, actor, await reviewed.expected());
      } else {
        expect(await resetAllAiApplyActivities(actor, null, "ai_apply_history", filter("prepared"))).toMatchObject({ resetCount: 1 });
      }
      expect((await read(reviewed.ticket)).details).toMatchObject({ reason: "staff_reset_waiting_worker" });
    });
  });

  it("lets a person record an unconfirmed submission without proof once the worker is no longer sending it", async () => {
    await withQuestionLoopAts(async fixtures => {
      const f = await resetFixture("unused", false, questionLoopOrigin + "/synthetic/jobs/640", true);
      fixtures.push(f);
      try {
      await db.client!.query(`UPDATE browser_worker_queue_jobs SET status='failed',completed_at=now(),
        result='{"status":"failed","reason":"worker_lease_expired"}',result_hash=repeat('c',64) WHERE id=$1`, [f.run]);
      await db.client!.query(`INSERT INTO browser_worker_submission_attempts(request_id,application_id,provider,receipt_public_key,facts_digest,expires_at)
        VALUES($1,$2,'fixture','fixture',repeat('a',64),now()+interval '1 minute')`, [f.run, f.ticket]);
      const apply = () => updateApplication(f.ticket, { ae_stage: "applied", application_stage: "applied", status: "applied",
        applied_at: new Date().toISOString() });
      await expect(apply()).rejects.toThrow(/AI Apply/);
      await db.client!.query("UPDATE browser_worker_submission_attempts SET started_at=now()-interval '10 minutes', expires_at=now()-interval '1 second' WHERE application_id=$1", [f.ticket]);
      await apply();
      expect((await db.client!.query("SELECT status FROM applications WHERE id=$1", [f.ticket])).rows[0].status).toBe("applied");
      } finally {
        // Fixture cleanup deletes the application.
        await db.client!.query("DELETE FROM browser_worker_submission_attempts WHERE application_id=$1", [f.ticket]);
      }
    });
  });

  it("records an application a person already made while its run is only waiting, and no worker claims it", async () => {
    await withQuestionLoopAts(async fixtures => {
      const waiting = await resetFixture("unused", false, questionLoopOrigin + "/synthetic/jobs/639", true);
      fixtures.push(waiting);
      await updateApplication(waiting.ticket, { ae_stage: "applied", application_stage: "applied", status: "applied",
        applied_at: new Date().toISOString() });
      expect((await db.client!.query("SELECT status FROM applications WHERE id=$1", [waiting.ticket])).rows[0].status).toBe("applied");
      expect(await questionLoopPoll(waiting)).toBeNull();
    });
  });

  it("allows AE Applied for a verified manual review while preserving worker pickup and other submission holds", async () => {
    await withQuestionLoopAts(async fixtures => {
      const reviewed = await resetFixture("unused", false, questionLoopOrigin + "/synthetic/jobs/638", true);
      fixtures.push(reviewed);
      const inspect = async () => (await db.client!.query(`SELECT
        (${manualApplyBlockedFor("a", true)}) AS "aeBlocked",
        (${manualApplyBlockedFor("a")}) AS "pickupBlocked"
        FROM applications a WHERE id=$1`, [reviewed.ticket])).rows[0];
      expect(await inspect()).toEqual({ aeBlocked: false, pickupBlocked: true });
      await db.client!.query(`UPDATE browser_worker_queue_jobs SET status='prepared',attempt=1,
        completed_at=now(),lease_token_hash=repeat('b',64),lease_expires_at=now()+interval '5 minutes',
        result='{"status":"prepared","reason":"final_review_ready","manualReview":true}',result_hash=repeat('c',64)
        WHERE id=$1`, [reviewed.run]);
      expect(await inspect()).toEqual({ aeBlocked: false, pickupBlocked: true });
    });
  });

  it.each([false, true])("does not restart held jobs on an unscoped profile approval (copied citation = %s)", async copied => {
    await withQuestionLoopAts(async fixtures => {
      const f = await resetFixture("unused", false, questionLoopOrigin + "/synthetic/jobs/635", true);
      fixtures.push(f);
      await reportQuestionLoop(f, (await questionLoopPoll(f))!);
      const saved = await createApplicationFactDraft(f.owner, { question: questionLoopQuestion, jobId: null,
        sourceKind: "document", sourceRef: copied ? `staff-entry:${actor}:worker-request:${f.run}` : "synthetic-profile-approval",
        section: "Screening", disposition: "known", valueKind: "boolean", value: true, expiresAt: null }, actor, true);
      expect(saved?.reviewState).toBe("approved");
      expect(await recoverForPollingPc(questionLoopRequest(f), questionLoopInput(f))).toBe(false);
      expect(await questionLoopPoll(f)).toBeNull();
    });
  });

  it.each([
    ["older than", -1000],
    ["equal to", 0],
  ])("EC-62 refuses an approved answer %s the stop report without a fresh request or lease", async (_relation, offsetMs) => {
    await withQuestionLoopAts(async fixtures => {
      const f = await resetFixture("unused", false, questionLoopOrigin + "/synthetic/jobs/62", true);
      fixtures.push(f);
      const claim = (await questionLoopPoll(f))!;
      expect(await reportQuestionLoop(f, claim)).toMatchObject({ duplicate: false });
      // Approved historical facts are deliberately seeded before/equal to the later worker report.
      // PostgreSQL text preserves microseconds, so the equality case is exactly equal, not Date-truncated.
      const reviewedAt = (await db.client!.query(`SELECT (completed_at+$2::integer*interval '1 millisecond')::text AS at
        FROM browser_worker_queue_jobs WHERE id=$1`, [f.run, offsetMs])).rows[0].at;
      await seedQuestionLoopAnswer(f, reviewedAt);
      expect((await db.client!.query(`SELECT f.reviewed_at=q.completed_at AS equal,f.reviewed_at<q.completed_at AS older
        FROM candidate_application_facts f JOIN browser_worker_queue_jobs q ON q.candidate_id=f.candidate_id WHERE q.id=$1`, [f.run])).rows)
        .toEqual([{ equal: offsetMs === 0, older: offsetMs < 0 }]);
      const original = await f.oldRun(), state = await questionLoopState([f.ticket]);
      expect(await getApprovedApplicationAnswers(f.owner, f.posting, [questionLoopQuestion]))
        .toMatchObject({ answers: { [questionLoopQuestion]: "Yes" } });
      expect(await resumeAnsweredAiRuns(f.owner, f.pc, undefined, [questionLoopOrigin])).toBe(false);
      expect(await recoverForPollingPc(questionLoopRequest(f), questionLoopInput(f))).toBe(false);
      expect(await questionLoopPoll(f)).toBeNull();
      expect(await f.oldRun()).toEqual(original);
      expect((await db.client!.query("SELECT id,status FROM browser_worker_queue_jobs WHERE application_id=$1", [f.ticket])).rows)
        .toEqual([{ id: f.run, status: "needs_human" }]);
      expect(await questionLoopState([f.ticket])).toEqual(state);
      expect(state[0]).toMatchObject({ application_stage: "ready_for_application", ae_stage: "ready_for_application", submissions: 0 });
    });
  });

  it.each([true, false])("checks a deferred approval before ordinary work on reconnect, all questions answered = %s", async complete => {
    await withQuestionLoopAts(async fixtures => {
      const f = await resetFixture("unused", false, questionLoopOrigin + "/synthetic/jobs/628", true);
      fixtures.push(f);
      const stopped = (await questionLoopPoll(f))!;
      await recordBrowserQueueResult(questionLoopRequest(f, stopped.leaseToken), stopped.requestId, {
        status: "needs_human", reason: "missing_required_answers",
        missingQuestions: complete ? [questionLoopQuestion] : [questionLoopQuestion, "Can you travel for work?"],
      });
      const ordinary = await resetFixture("unused", false, questionLoopOrigin + "/synthetic/jobs/629", true, f);
      fixtures.push(ordinary);
      // Simulate the approval being saved with no immediate recovery callback.
      await seedQuestionLoopAnswer(f, (await db.client!.query("SELECT clock_timestamp()::text AS at")).rows[0].at);
      const { POST } = await import("@/app/api/browser-worker/v3/claims/route");
      const poll = () => POST(new Request(questionLoopRequest(f).url, {
        headers: { Authorization: "Bearer " + f.workerKey, "Content-Type": "application/json" },
        method: "POST", body: JSON.stringify(questionLoopInput(f)),
      }));
      const response = await poll();
      expect(response.status).toBe(200);
      const fresh = await response.json();
      if (!complete) {
        expect(fresh.requestId).toBe(ordinary.run);
        expect((await db.client!.query("SELECT id,status FROM browser_worker_queue_jobs WHERE application_id=$1",[f.ticket])).rows)
          .toEqual([{id:f.run,status:"needs_human"}]);
        return;
      }
      expect(fresh.manifest.applicationId).toBe(f.ticket);
      expect(fresh.requestId).not.toBe(stopped.requestId);
      expect((await poll()).status).toBe(204);
      await recordBrowserQueueResult(questionLoopRequest(f, fresh.leaseToken), fresh.requestId,
        { status: "needs_human", reason: "unsupported_portal_step" });
      expect((await (await poll()).json()).requestId).toBe(ordinary.run);
    });
  });

  it("prioritizes a verified answer restart over an earlier ordinary job without leasing both", async () => {
    await withQuestionLoopAts(async fixtures => {
      const f = await resetFixture("unused", false, questionLoopOrigin + "/synthetic/jobs/626", true);
      fixtures.push(f);
      const stopped = (await questionLoopPoll(f))!;
      const otherQuestion = "Can you travel for work?";
      await recordBrowserQueueResult(questionLoopRequest(f, stopped.leaseToken), stopped.requestId, {
        status: "needs_human", reason: "missing_required_answers", missingQuestions: [questionLoopQuestion, otherQuestion],
      });
      await approveAiTicketAnswer(f.ticket, actor, { question: otherQuestion, valueType: "boolean", answer: false });
      expect(await questionLoopPoll(f)).toBeNull();
      const ordinary = await resetFixture("unused", false, questionLoopOrigin + "/synthetic/jobs/627", true, f);
      fixtures.push(ordinary);
      await approveAiTicketAnswer(f.ticket, actor, { question: questionLoopQuestion, valueType: "boolean", answer: true });
      expect((await read(f.ticket)).details).toMatchObject({status:"queued",answerPriority:true});
      expect((await read(ordinary.ticket)).details).toMatchObject({status:"queued",answerPriority:false});
      const fresh = (await questionLoopPoll(f))!;
      expect((await read(f.ticket)).details).toMatchObject({status:"leased",answerPriority:false});
      expect(fresh.manifest.applicationId).toBe(f.ticket);
      expect(fresh.requestId).not.toBe(stopped.requestId);
      expect(await questionLoopPoll(f)).toBeNull();
      expect((await db.client!.query("SELECT status FROM browser_worker_queue_jobs WHERE id=$1", [ordinary.run])).rows)
        .toEqual([{ status: "queued" }]);
    });
  });

  it("EC-62 resumes once after a strictly newer canonical approval and returns its approved answer on the fresh lease", async () => {
    await withQuestionLoopAts(async fixtures => {
      const f = await resetFixture("unused", false, questionLoopOrigin + "/synthetic/jobs/620", true);
      fixtures.push(f);
      const stopped = (await questionLoopPoll(f))!;
      await reportQuestionLoop(f, stopped);
      const original = await f.oldRun(), state = await questionLoopState([f.ticket]);
      expect(await recoverForPollingPc(questionLoopRequest(f), questionLoopInput(f))).toBe(false);
      // This calls the real approval service and its real afterAiAnswerApproval recovery, not a callback mock.
      expect(await approveAiTicketAnswer(f.ticket, actor, { question: questionLoopQuestion, valueType: "boolean", answer: true }))
        .toEqual({ approved: true });
      const facts = await listCandidateApplicationFacts(f.owner);
      expect(facts).toHaveLength(1);
      expect((await db.client!.query(`SELECT f.reviewed_at>q.completed_at AS newer FROM candidate_application_facts f,
        browser_worker_queue_jobs q WHERE f.id=$1 AND q.id=$2`, [facts[0].id, f.run])).rows).toEqual([{ newer: true }]);
      const queued = (await db.client!.query("SELECT id,status,worker_id,attempt FROM browser_worker_queue_jobs WHERE application_id=$1 AND id<>$2", [f.ticket, f.run])).rows;
      expect(queued).toEqual([{ id: expect.any(String), status: "queued", worker_id: f.pc, attempt: 0 }]);
      expect(await resumeAnsweredAiRuns(f.owner, f.pc, undefined, [questionLoopOrigin])).toBe(false);
      const fresh = (await questionLoopPoll(f))!;
      expect(fresh).toMatchObject({ requestId: queued[0].id, manifest: { applicationId: f.ticket, candidateId: f.owner } });
      expect(fresh.requestId).not.toBe(f.run);
      expect(fresh.leaseToken).not.toBe(stopped.leaseToken);
      expect(await getBrowserQueueFacts(questionLoopRequest(f, fresh.leaseToken), fresh.requestId)).toMatchObject({
        answers: { [questionLoopQuestion]: "Yes" }, evidence: { [questionLoopQuestion]: { factId: facts[0].id, revision: 1 } },
      });
      expect(await questionLoopPoll(f)).toBeNull();
      expect(await f.oldRun()).toEqual(original);
      expect(await questionLoopState([f.ticket])).toEqual(state);
      expect(state[0]).toMatchObject({ application_stage: "ready_for_application", ae_stage: "ready_for_application", submissions: 0 });
    });
  });

  it("EC-63 recovers the oldest report before insertion order and queues only one held run per worker-scoped request", async () => {
    await withQuestionLoopAts(async fixtures => {
      const insertedFirst = await resetFixture("unused", false, questionLoopOrigin + "/synthetic/jobs/631", true);
      fixtures.push(insertedFirst);
      // Keep the first inserted run queued until after the second run reports its stop.
      await db.client!.query("UPDATE browser_worker_queue_jobs SET pickup_after=now()+interval '1 day' WHERE id=$1", [insertedFirst.run]);
      const oldestReport = await resetFixture("unused", false, questionLoopOrigin + "/synthetic/jobs/632", true, insertedFirst);
      fixtures.push(oldestReport);
      // Both held runs belong to the same registered candidate/PC, with distinct job/PDF bindings.
      const olderClaim = (await questionLoopPoll(insertedFirst))!;
      expect(olderClaim.requestId).toBe(oldestReport.run);
      const otherQuestion = "Can you work holidays?";
      await reportQuestionLoop(insertedFirst, olderClaim, [otherQuestion]);
      await db.client!.query("UPDATE browser_worker_queue_jobs SET pickup_after=now() WHERE id=$1", [insertedFirst.run]);
      const laterClaim = (await questionLoopPoll(insertedFirst))!;
      expect(laterClaim.requestId).toBe(insertedFirst.run);
      await reportQuestionLoop(insertedFirst, laterClaim);
      expect((await db.client!.query(`SELECT first.created_at<oldest.created_at AS inserted_first,
        oldest.completed_at<first.completed_at AS reported_first FROM browser_worker_queue_jobs first,
        browser_worker_queue_jobs oldest WHERE first.id=$1 AND oldest.id=$2`, [insertedFirst.run, oldestReport.run])).rows)
        .toEqual([{ inserted_first: true, reported_first: true }]);
      const reviewedAt = (await db.client!.query("SELECT (completed_at+interval '1 second')::text AS at FROM browser_worker_queue_jobs WHERE id=$1", [insertedFirst.run])).rows[0].at;
      await seedQuestionLoopAnswer(insertedFirst, reviewedAt);
      await seedQuestionLoopAnswer(oldestReport, reviewedAt, otherQuestion);
      const originalFirst = await insertedFirst.oldRun(), originalOldest = await oldestReport.oldRun();
      const ticketIds = fixtures.map(f => f.ticket), oldIds = fixtures.map(f => f.run);
      const state = await questionLoopState(ticketIds);
      const freshRuns = async () => (await db.client!.query(`SELECT id,application_id,status FROM browser_worker_queue_jobs
        WHERE application_id=ANY($1::uuid[]) AND id<>ALL($2::uuid[]) ORDER BY created_at,id`, [ticketIds, oldIds])).rows;
      expect(await recoverForPollingPc(questionLoopRequest(insertedFirst), questionLoopInput(insertedFirst))).toBe(true);
      expect(await freshRuns()).toEqual([{ id: expect.any(String), application_id: oldestReport.ticket, status: "queued" }]);
      expect(await insertedFirst.oldRun()).toEqual(originalFirst);
      expect(await oldestReport.oldRun()).toEqual(originalOldest);
      const firstLease = (await questionLoopPoll(insertedFirst))!;
      expect(firstLease.manifest).toMatchObject({ applicationId: oldestReport.ticket, candidateId: insertedFirst.owner });
      expect(await questionLoopPoll(insertedFirst)).toBeNull();
      expect((await freshRuns()).filter(run => run.status === "leased")).toHaveLength(1);
      // The terminal report frees the PC; a later recovery request can now queue the other held job.
      await recordBrowserQueueResult(questionLoopRequest(insertedFirst, firstLease.leaseToken), firstLease.requestId,
        { status: "needs_human", reason: "unsupported_portal_step" });
      expect(await recoverForPollingPc(questionLoopRequest(insertedFirst), questionLoopInput(insertedFirst))).toBe(true);
      expect((await freshRuns()).map(run => ({ application_id: run.application_id, status: run.status })))
        .toEqual([{ application_id: oldestReport.ticket, status: "needs_human" }, { application_id: insertedFirst.ticket, status: "queued" }]);
      const secondLease = (await questionLoopPoll(insertedFirst))!;
      expect(secondLease.manifest).toMatchObject({ applicationId: insertedFirst.ticket, candidateId: insertedFirst.owner });
      expect(secondLease.requestId).not.toBe(firstLease.requestId);
      expect(await getBrowserQueueFacts(questionLoopRequest(insertedFirst, secondLease.leaseToken), secondLease.requestId))
        .toMatchObject({ answers: { [questionLoopQuestion]: "Yes" } });
      expect(await insertedFirst.oldRun()).toEqual(originalFirst);
      expect(await oldestReport.oldRun()).toEqual(originalOldest);
      expect(await questionLoopState(ticketIds)).toEqual(state);
      expect(state.every(row => row.application_stage === "ready_for_application" && row.ae_stage === "ready_for_application" && row.submissions === 0)).toBe(true);
    });
  });

  it("clears a reset ticket’s current questions while retaining old reports and accepting a new report", async () => {
    const f = await resetFixture("missing_required_answers", false);
    const oldQuestion = "Can you work weekends?";
    const nextQuestion = "Can you work holidays?";
    const reportQuestions = (claim: NonNullable<Awaited<ReturnType<typeof pollResetPool>>>, question: string) =>
      recordBrowserQueueResult(new Request("http://127.0.0.1/result", { headers: {
        Authorization: "Bearer " + f.workerKey, "x-browser-worker-lease": claim.leaseToken,
      } }), claim.requestId, { status: "needs_human", reason: "missing_required_answers", missingQuestions: [question] });
    await reportQuestions((await pollResetPool(f.workerKey, f.owner))!, oldQuestion);
    const oldRun = await f.oldRun();
    const profileQuestions = async () => (await listMissingApplicationQuestions(f.owner, {}, [])).map(q => q.question);
    expect(await getAiTicketQuestions(f.ticket)).toEqual({ candidateId: f.owner, questions: [oldQuestion], questionIndices: [0], runId: f.run });
    expect(await profileQuestions()).toEqual([oldQuestion]);

    await resetAiApplyActivity(f.ticket, actor, await f.expected());
    expect(await getAiTicketQuestions(f.ticket)).toEqual({ candidateId: null, questions: [] });
    expect(await profileQuestions()).toEqual([]);
    await expect(approveAiTicketAnswer(f.ticket, actor, { question: oldQuestion, valueType: "boolean", answer: true })).rejects.toMatchObject({ status: 409 });

    const next = await pollResetPool(f.workerKey, f.owner);
    expect(next!.requestId).not.toBe(f.run);
    await reportQuestions(next!, nextQuestion);
    expect(await getAiTicketQuestions(f.ticket)).toEqual({ candidateId: f.owner, questions: [nextQuestion], questionIndices: [0], runId: next!.requestId });
    expect(await profileQuestions()).toEqual([nextQuestion]);
    expect(await f.oldRun()).toEqual(oldRun);
  });

  it("binds a staff-approved option to the latest offered choices and revises the candidate-wide Location fact", async () => {
    const f = await resetFixture("missing_verified_contact", false);
    const client = db.client!;
    const existing = randomUUID();
    await client.query(`INSERT INTO candidate_application_facts(id,candidate_id,section,question,question_key,value_kind,
      disposition,answer_value,source_kind,source_ref,created_by_user_id,review_state,reviewed_by_user_id,reviewed_at)
      VALUES($1,$2,'Contact','Location','location','text','known','"City A, Region"'::jsonb,
        'document','fixture-existing-location',$3,'approved',$3,now()-interval '1 hour')`, [existing, f.owner, actor]);
    const question = "Location (city)";
    const report = { question, choices: ["City A, Region", "City B, Region"], ambiguousChoices: ["City A, Region"] };
    const claim = (await pollResetPool(f.workerKey, f.owner))!;
    expect(claim.missingQuestionChoicesVersion).toBe(1);
    await client.query("INSERT INTO candidate_application_team(candidate_id,user_id,assignment_role) VALUES($1,$2,'manager')", [f.owner, actor]);
    await recordBrowserQueueResult(new Request("http://127.0.0.1/result", { headers: {
      Authorization: "Bearer " + f.workerKey, "x-browser-worker-lease": claim.leaseToken,
    } }), claim.requestId, {
      status: "needs_human", reason: "missing_verified_contact", missingQuestions: [question], missingQuestionChoices: [report],
    });
    const readFacts = () => listCandidateApplicationFacts(f.owner);
    const ticket = () => getAiTicketQuestions(f.ticket);
    expect(await ticket()).toEqual({ candidateId: f.owner, questions: [question], questionIndices: [0], runId: f.run, missingQuestionChoices: [report] });
    expect(await listMissingApplicationQuestions(f.owner, {}, await readFacts())).toMatchObject([{
      applicationId: f.ticket, runId: f.run, jobId: f.posting, question, choices: report.choices, ambiguousChoices: report.ambiguousChoices,
    }]);
    const answerLink = aiApplyAnswerHref(f.owner, f.ticket, question);
    const { rows: [notice] } = await client.query("SELECT id,read_at,body FROM notifications WHERE user_id=$1 AND link=$2", [actor, answerLink]);
    expect(notice).toMatchObject({ read_at: null, body: expect.stringContaining(question) });
    const select = (answer: string, runId?: string, valueType = "option") => approveAiTicketAnswer(f.ticket, actor, {
      question, valueType, answer, ...(runId ? { runId } : {}),
    });
    await expect(select("City B, Region")).rejects.toMatchObject({ status: 409 });
    await expect(select("City B, Region", randomUUID())).rejects.toMatchObject({ status: 409 });
    await expect(select("City A, Region", f.run)).rejects.toMatchObject({ status: 400 });
    await expect(select("Unoffered city", f.run)).rejects.toMatchObject({ status: 400 });
    await expect(select("City B, Region", f.run, "text")).rejects.toMatchObject({ status: 400 });
    expect(await readFacts()).toMatchObject([{ id: existing, revision: 1, section: "Contact", valueKind: "text", value: "City A, Region" }]);
    expect((await client.query("SELECT read_at,link FROM notifications WHERE id=$1", [notice.id])).rows).toEqual([{ read_at: null, link: answerLink }]);
    expect(await select("  CITY B, Region  ", f.run)).toEqual({ approved: true });
    expect(await readFacts()).toMatchObject([{ id: existing, revision: 2, section: "Contact", question: "Location", valueKind: "option", value: "City B, Region", jobId: null }]);
    expect(await getApprovedApplicationAnswers(f.owner, randomUUID(), [question])).toMatchObject({
      answers: { [question]: "City B, Region" }, evidence: { [question]: { factId: existing, revision: 2 } },
    });
    expect(await listMissingApplicationQuestions(f.owner, {}, await readFacts())).toEqual([]);
    expect((await client.query("SELECT read_at FROM notifications WHERE id=$1", [notice.id])).rows[0].read_at).not.toBeNull();
    const {rows: [state]} = await client.query(`SELECT application_stage,ae_stage,applied_at,ae_applied_at,
      (SELECT count(*)::int FROM browser_worker_submission_attempts WHERE application_id=a.id) AS submissions
      FROM applications a WHERE a.id=$1`, [f.ticket]);
    expect(state).toEqual({ application_stage: "ready_for_application", ae_stage: "ready_for_application", applied_at: null, ae_applied_at: null, submissions: 0 });
  });

  it("stores a first approved location choice in Contact", async () => {
    const f = await resetFixture("missing_verified_contact", false);
    const claim = (await pollResetPool(f.workerKey, f.owner))!;
    const question = "Location (city)";
    const answer = "City A, Region";
    await recordBrowserQueueResult(new Request("http://127.0.0.1/result", { headers: {
      Authorization: "Bearer " + f.workerKey, "x-browser-worker-lease": claim.leaseToken,
    } }), claim.requestId, {
      status: "needs_human", reason: "missing_verified_contact", missingQuestions: [question], missingQuestionChoices: [{ question, choices: [answer] }],
    });
    expect(await approveAiTicketAnswer(f.ticket, actor, { question, valueType: "option", answer, runId: f.run })).toEqual({ approved: true });
    expect(await listCandidateApplicationFacts(f.owner)).toMatchObject([{
      revision: 1, question, section: "Contact", valueKind: "option", value: answer, jobId: null,
    }]);
  });

  it("automatically claims a reviewed PDF-blocked ticket when the selected approved export arrives", async () => {
    const client = db.client!;
    const [owner, posting, ticket, pc, version, targetJob, exportId] = Array.from({ length: 7 }, () => randomUUID());
    const workerKey = "tbwq_" + createHash("sha256").update(randomUUID()).digest("hex");
    const digest = "a".repeat(64);
    await client.query("INSERT INTO candidates VALUES($1,'active','applying','PDF recovery candidate')", [owner]);
    await client.query("INSERT INTO jobs(id,company,title,apply_url,source_url,is_active) VALUES($1,'PDF recovery company','Engineer','https://www.linkedin.com/jobs/view/81234595/',null,true)", [posting]);
    await client.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,
      ae_reviewed_at,ae_reviewed_by_user_id,reviewed_by_user_id,tailored_resume_version_id)
      VALUES($1,$2,$3,'ready_for_application','ready_for_application','in_progress','approved',now()-interval '1 hour',$4,$4,$5)`,
    [ticket, owner, posting, actor, version]);
    await client.query("INSERT INTO target_jobs VALUES($1,$2,$3)", [targetJob, owner, posting]);
    await client.query("INSERT INTO application_resume_versions VALUES($1,$2,$3,$4,$5,NULL,'approved')", [version, owner, ticket, posting, targetJob]);
    await client.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by)
      VALUES($1,'PDF recovery PC',$2,$3)`, [pc, createHash("sha256").update(workerKey).digest("hex"), actor]);
    const snapshot = async () => (await client.query(`SELECT application_stage,ae_stage,status,review_status,ae_reviewed_at,
      ae_reviewed_by_user_id,reviewed_by_user_id,applied_at,ae_applied_at,tailored_resume_version_id
      FROM applications WHERE id=$1`, [ticket])).rows[0];
    const original = await snapshot();

    expect(await pollResetPool(workerKey, owner)).toBeNull();
    expect((await read(ticket)).details).toMatchObject({ status: "routing_blocked", requestId: null, reason: "approved_pdf_unavailable" });
    expect(await snapshot()).toEqual(original);
    await client.query("INSERT INTO application_resume_exports VALUES($1,$2,$3,'created','pdf',$4,60,'r2',null,'approved.pdf',now(),now())",
      [exportId, ticket, version, digest]);

    const claim = await pollResetPool(workerKey, owner);
    expect(claim).toMatchObject({ manifest: { applicationId: ticket } });
    expect((await client.query(`SELECT worker_id,requested_by,export_id,resume_version_id,content_sha256,status FROM browser_worker_queue_jobs
      WHERE application_id=$1`, [ticket])).rows).toEqual([{
      worker_id: pc, requested_by: actor, export_id: exportId, resume_version_id: version, content_sha256: digest, status: "leased",
    }]);
    expect(await snapshot()).toEqual(original);
    expect((await client.query("SELECT status FROM browser_worker_submission_attempts WHERE application_id=$1", [ticket])).rows).toEqual([]);
  });

  it("bulk resets stopped assigned activity across the original snapshot while leaving blocked or submitted work alone", async () => {
    const client = db.client!;
    const stopped = [];
    for (let index = 0; index < 27; index++) stopped.push(await resetFixture("unsupported_open_control", false));
    stopped.sort((a, b) => a.ticket.localeCompare(b.ticket));
    const [noPdf] = stopped;
    const later = stopped[stopped.length - 1];
    for (const row of stopped.slice(0, -1)) await row.finish();
    const active = await resetFixture("unused", false);
    const applied = await resetFixture();
    const unassigned = await resetFixture();
    const uncertain = await resetFixture();
    const outsidePilot = await resetFixture();
    await client.query("UPDATE application_resume_exports SET file_size_bytes=0 WHERE id=$1", [noPdf.exportId]);
    await client.query("UPDATE applications SET ae_applied_at=now() WHERE id=$1", [applied.ticket]);
    await client.query(`INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason,created_at)
      VALUES($1,$2,'unsupported_platform',clock_timestamp()+interval '1 second')`, [unassigned.ticket, actor]);
    await client.query(`INSERT INTO browser_worker_submission_attempts(request_id,application_id,provider,receipt_public_key,facts_digest,expires_at,status)
      VALUES($1,$2,'fixture','fixture',repeat('a',64),now()+interval '5 minutes','submission_unknown')`, [uncertain.run, uncertain.ticket]);

    const candidates = [...stopped, active, applied, unassigned, uncertain];
    vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
    vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS", candidates.map(row => row.owner).join(","));
    vi.stubEnv("AI_APPLY_PILOT_APPLICATION_IDS", candidates.map(row => row.ticket).join(","));
    try {
      const protectedRuns = [noPdf, active, applied, unassigned, uncertain, outsidePilot].map(row => row.run);
      const snapshot = async () => (await client.query(`SELECT to_jsonb(q) AS row
        FROM browser_worker_queue_jobs q WHERE q.id=ANY($1::uuid[]) ORDER BY q.id`, [protectedRuns])).rows;
      const originals = await snapshot();
      const filters = parseAiApplyQueueFilters(new URLSearchParams({
        source: "linkedin", action: "needs_attention", timeline: "24h", search: "Reset employer",
      }));
      const first = await resetAllAiApplyActivities(actor, null, null, filters);
      expect(first).toMatchObject({ resetCount: 24, skippedCount: 1, failedCount: 0, nextCursor: expect.any(String),
        skippedReasons: { approved_pdf_unavailable: 1 } });
      await expect(resetAllAiApplyActivities(actor, first.nextCursor, "ai_apply_attention", filters)).rejects.toMatchObject({ status: 400 });
      await expect(resetAllAiApplyActivities(actor, first.nextCursor, null, { ...filters, search: "" })).rejects.toMatchObject({ status: 400 });
      await expect(resetAllAiApplyActivities(actor, first.nextCursor, null, { ...filters, candidateId: later.owner })).rejects.toMatchObject({ status: 400 });
      await expect(resetAllAiApplyActivities(randomUUID(), first.nextCursor, null, filters)).rejects.toMatchObject({ status: 400 });
      await later.finish();
      const lateRun = await later.oldRun();
      expect(await resetAllAiApplyActivities(actor, first.nextCursor, null, filters)).toEqual({ resetCount: 1, skippedCount: 0, failedCount: 0, nextCursor: null, skippedReasons: {} });
      expect(await snapshot()).toEqual(originals);
      expect(await later.oldRun()).toEqual(lateRun);
      expect((await client.query(`SELECT application_id AS id FROM browser_worker_queue_routing_events
        WHERE reason='staff_reset_waiting_worker' AND application_id=ANY($1::uuid[])`,
      [[...stopped, active, applied, unassigned, uncertain, outsidePilot].map(row => row.ticket)])).rows.map(row => row.id).sort())
        .toEqual(stopped.slice(1, -1).map(row => row.ticket).sort());
      expect(await resetAllAiApplyActivities(actor, first.nextCursor, null, filters)).toEqual({ resetCount: 0, skippedCount: 0, failedCount: 0, nextCursor: null, skippedReasons: {} });
      await client.query("DELETE FROM browser_worker_queue_handoffs WHERE application_id=$1", [stopped[25].ticket]);
      expect(await resetAllAiApplyActivities(actor, first.nextCursor, null, filters)).toEqual({ resetCount: 0, skippedCount: 1, failedCount: 0, nextCursor: null,
        skippedReasons: { staff_handoff_changed: 1 } });
      await expect(resetAllAiApplyActivities(actor, "invalid")).rejects.toMatchObject({ status: 400 });
    } finally {
      vi.stubEnv("AI_APPLY_ROLLOUT", "all");
    }
  });

  it("limits a calendar date reset to both ends of a short local day", async () => {
    const client = db.client!;
    const times = ["2026-03-08T04:59:59Z", "2026-03-08T05:00:00Z", "2026-03-09T03:59:59Z", "2026-03-09T04:00:00Z"];
    const tickets = [];
    for (const time of times) {
      const ticket = await resetFixture("unsupported_open_control", false);
      tickets.push(ticket);
      await client.query(`UPDATE browser_worker_queue_jobs SET status='needs_human',attempt=1,completed_at=$2,
        result='{"status":"needs_human","reason":"unsupported_open_control"}',result_hash=repeat('d',64) WHERE id=$1`,
      [ticket.run, time]);
    }
    const ids = tickets.map(row => row.ticket);
    vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
    vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS", tickets.map(row => row.owner).join(","));
    vi.stubEnv("AI_APPLY_PILOT_APPLICATION_IDS", ids.join(","));
    try {
      const filters = parseAiApplyQueueFilters(new URLSearchParams({ activityDate: "2026-03-08", activityZone: "America/New_York" }));
      expect(await resetAllAiApplyActivities(actor, null, "ai_apply_attention", filters)).toMatchObject({ resetCount: 2, failedCount: 0 });
      const result = await client.query(`SELECT application_id FROM browser_worker_queue_handoffs
        WHERE application_id=ANY($1::uuid[]) AND reason='staff_reset_waiting_worker'`, [ids]);
      expect(result.rows.map(row => row.application_id).sort()).toEqual(ids.slice(1, 3).sort());
    } finally {
      vi.stubEnv("AI_APPLY_ROLLOUT", "all");
    }
  });

  it("bulk resets only tickets matching the current source, timeline, action and search", async () => {
    const client = db.client!;
    const tickets = [];
    for (let index = 0; index < 5; index++) tickets.push(await resetFixture("unsupported_open_control", false));
    const [match, aged, otherSource, , anotherAction] = tickets;
    const ids = tickets.map(row => row.ticket);
    await client.query("UPDATE jobs SET title='Filtered specialist' WHERE id=ANY($1::uuid[])", [tickets.slice(0, 3).map(row => row.posting)]);
    await client.query("UPDATE jobs SET title='Filtered specialist' WHERE id=$1", [anotherAction.posting]);
    await client.query("UPDATE jobs SET source_url='https://www.indeed.com/viewjob?jk=1' WHERE id=$1", [otherSource.posting]);
    await client.query(`UPDATE browser_worker_queue_jobs SET status='needs_human',attempt=1,
      completed_at=CASE WHEN id=$2 THEN now()-interval '8 days' ELSE clock_timestamp() END,
      result=jsonb_build_object('status','needs_human','reason','missing_required_answers','missingQuestions',
        CASE WHEN id=$3 THEN '[]'::jsonb ELSE '["Availability"]'::jsonb END),result_hash=repeat('d',64)
      WHERE id=ANY($1::uuid[])`, [tickets.map(row => row.run), aged.run, anotherAction.run]);
    vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
    vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS", tickets.map(row => row.owner).join(","));
    vi.stubEnv("AI_APPLY_PILOT_APPLICATION_IDS", ids.join(","));
    try {
      const filters = parseAiApplyQueueFilters(new URLSearchParams({ source: "linkedin", action: "needs_answers", timeline: "7d", search: "Filtered specialist" }));
      expect(await resetAllAiApplyActivities(actor, null, "ai_apply_attention", filters)).toEqual({
        resetCount: 1, skippedCount: 0, failedCount: 0, nextCursor: null, skippedReasons: {},
      });
      expect((await client.query(`SELECT application_id FROM browser_worker_queue_handoffs
        WHERE application_id=ANY($1::uuid[]) AND reason='staff_reset_waiting_worker'`, [ids])).rows)
        .toEqual([{ application_id: match.ticket }]);
      expect((await getAiApplyRun(match.run))?.jobs).toMatchObject({
        source: "linkedin", source_url: null, apply_url: "https://www.linkedin.com/jobs/view/12345/",
      });
    } finally {
      vi.stubEnv("AI_APPLY_ROLLOUT", "all");
    }
  });

  it("resets only unresolved assigned requests in the exact ticket list, even with identical question labels", async () => {
    const client = db.client!;
    const cases = [];
    for (let index=0; index<5; index++) cases.push(await resetFixture("missing_required_answers",false));
    const [open,resolved,unassigned,differentReason] = cases;
    for (const [index,row] of cases.entries()) {
      await client.query("UPDATE applications SET app_number=$2,assigned_to_user_id=$3 WHERE id=$1",
        [row.ticket, 840000 + index, row === unassigned ? null : actor]);
      await client.query(`UPDATE browser_worker_queue_jobs SET status='needs_human',attempt=1,completed_at=clock_timestamp(),
        result=jsonb_build_object('status','needs_human','reason',$2::text,'missingQuestions','["First Name"]'::jsonb),
        result_hash=repeat('d',64) WHERE id=$1`,
        [row.run,row === differentReason ? "unsupported_open_control" : "missing_required_answers"]);
    }
    await client.query(`INSERT INTO candidate_application_facts
      (id,candidate_id,section,question,question_key,value_kind,disposition,answer_value,source_kind,source_ref,
        created_by_user_id,review_state,reviewed_by_user_id,reviewed_at)
      VALUES($1,$2,'Contact','First Name','first name','text','known','"Reset"'::jsonb,'document',$3,$4,'approved',$4,clock_timestamp())`,
      [randomUUID(),resolved.owner,"staff-entry:" + actor,actor]);
    const filters = parseAiApplyQueueFilters(new URLSearchParams({
      search:"A#840000, A#840001, A#840002, A#840003", action:"needs_answers",
    }));
    expect(await resetAllAiApplyActivities(actor,null,"ai_apply_attention",filters,actor)).toEqual({
      resetCount:1,skippedCount:1,failedCount:0,nextCursor:null,skippedReasons:{answers_already_resolved:1},
    });
    const result = await client.query(`SELECT application_id FROM browser_worker_queue_handoffs
      WHERE application_id=ANY($1::uuid[]) AND reason='staff_reset_waiting_worker'`,[cases.map(row=>row.ticket)]);
    expect(result.rows).toEqual([{application_id:open.ticket}]);
  });

  it("keeps bulk resets inside the selected candidate even when both tickets have the same status and source", async () => {
    const selected = await resetFixture();
    const different = await resetFixture();
    const previousRun = await different.oldRun();
    const filters = parseAiApplyQueueFilters(new URLSearchParams({
      candidateId: selected.owner, source: "linkedin",
    }));
    expect(await resetAllAiApplyActivities(actor, null, "ai_apply_attention", filters)).toEqual({
      resetCount: 1, skippedCount: 0, failedCount: 0, nextCursor: null, skippedReasons: {},
    });
    expect((await read(selected.ticket)).details).toMatchObject({ reason: "staff_reset_waiting_worker" });
    expect((await read(different.ticket)).details).toMatchObject({ requestId: different.run, status: "needs_human" });
    expect(await different.oldRun()).toEqual(previousRun);
  });

  it("scopes bulk resets to the selected tab and rechecks the exact Easy Apply posting", async () => {
    const client = db.client!;
    const native = await resetFixture(), mismatched = await resetFixture(), missingPdf = await resetFixture();
    const manual = await resetFixture(), active = await resetFixture("unused", false), uncertain = await resetFixture();
    const restored = await resetFixture("unused", false);
    await client.query("DELETE FROM browser_worker_queue_jobs WHERE id=$1", [restored.run]);
    const tickets = [native, mismatched, missingPdf, manual, active, uncertain, restored];
    const routingBlock = async (id: string, reason: string) => client.query(`WITH held AS (
      INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason,created_at)
      VALUES($1,$2,$3,clock_timestamp()) RETURNING application_id,requested_by,reason,created_at
      ) INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason,created_at)
        SELECT application_id,requested_by,'scope-fixture',reason,created_at FROM held`, [id, actor, reason]);

    for (const row of tickets) await client.query(`INSERT INTO job_easy_apply_checks(job_id,posting_key,mode,checked_by_user_id)
      VALUES($1,$2,'native',$3)`, [row.posting, row === mismatched ? "linkedin:11111" : "linkedin:12345", actor]);
    await client.query("UPDATE application_resume_exports SET file_size_bytes=0 WHERE id=$1", [missingPdf.exportId]);
    await routingBlock(native.ticket, "candidate_profile_not_registered");
    await routingBlock(mismatched.ticket, "candidate_profile_not_registered");
    await routingBlock(missingPdf.ticket, "approved_pdf_unavailable");
    await routingBlock(manual.ticket, "manual_takeover");
    await routingBlock(restored.ticket, "approved_pdf_restored_hold");
    await client.query(`INSERT INTO browser_worker_submission_attempts(request_id,application_id,provider,receipt_public_key,facts_digest,expires_at,status)
      VALUES($1,$2,'fixture','fixture',repeat('a',64),now()+interval '5 minutes','submission_unknown')`, [uncertain.run, uncertain.ticket]);

    vi.stubEnv("EASY_APPLY_TAGS_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
    vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS", tickets.map(row => row.owner).join(","));
    vi.stubEnv("AI_APPLY_PILOT_APPLICATION_IDS", tickets.map(row => row.ticket).join(","));
    try {
      const empty = { resetCount: 0, skippedCount: 0, failedCount: 0, nextCursor: null, skippedReasons: {} };
      expect(await resetAllAiApplyActivities(actor, null, "ai_apply")).toEqual(empty);
      expect(await resetAllAiApplyActivities(actor, null, "ai_apply_history")).toEqual(empty);
      expect(await resetAllAiApplyActivities(actor, null, "ai_apply_easy")).toEqual({
        ...empty, resetCount: 1, skippedCount: 1, skippedReasons: { approved_pdf_unavailable: 1 },
      });
      expect((await read(native.ticket)).details).toMatchObject({ reason: "staff_reset_waiting_worker", status: "queued" });
      expect((await read(mismatched.ticket)).details).toMatchObject({ reason: "candidate_profile_not_registered", status: "routing_blocked" });
      expect(await resetAllAiApplyActivities(actor, null, "ai_apply_attention")).toEqual({
        ...empty, resetCount: 1, skippedCount: 1, skippedReasons: { approved_pdf_unavailable: 1 },
      });
      expect((await read(mismatched.ticket)).details).toMatchObject({ reason: "staff_reset_waiting_worker", status: "queued" });
      expect((await read(missingPdf.ticket)).details).toMatchObject({ reason: "approved_pdf_unavailable", status: "routing_blocked" });
      expect((await read(manual.ticket)).details).toMatchObject({ reason: "manual_takeover", status: "routing_blocked" });
      expect((await read(restored.ticket)).details).toMatchObject({ reason: "approved_pdf_restored_hold", status: "routing_blocked" });
      await expect(routeAiApplyTicket(restored.ticket, actor, "repair-replay")).rejects.toMatchObject({ status: 409 });
      expect((await client.query("SELECT id FROM browser_worker_queue_jobs WHERE application_id=$1", [restored.ticket])).rows).toEqual([]);
      expect((await read(active.ticket)).details).toMatchObject({ requestId: active.run, status: "queued" });
      expect((await read(uncertain.ticket)).details).toMatchObject({ requestId: uncertain.run, status: "submitting" });
      await expect(resetAllAiApplyActivities(actor, null, "all")).rejects.toMatchObject({ status: 400 });
    } finally {
      vi.stubEnv("AI_APPLY_ROLLOUT", "all");
      vi.stubEnv("EASY_APPLY_TAGS_ENABLED", undefined);
    }
  });

  it.each(["unsupported_open_control","external_apply_icims"])(
    "resets %s with a new request, the current PDF and current registered PC", async reason => {
      const f = await resetFixture(reason);
      const prior = await f.oldRun(), expected = await f.expected();
      const version = randomUUID(), exportId = randomUUID(), pc = randomUUID();
      const workerKey = "tbwq_" + createHash("sha256").update(randomUUID()).digest("hex");
      await db.client!.query("INSERT INTO application_resume_versions VALUES($1,$2,$3,$4,$5,NULL,'approved')", [version,f.owner,f.ticket,f.posting,f.lane]);
      await db.client!.query("INSERT INTO application_resume_exports VALUES($1,$2,$3,'created','pdf',$4,75,'r2',null,'updated.pdf',clock_timestamp(),clock_timestamp())", [exportId,f.ticket,version,"e".repeat(64)]);
      await db.client!.query("UPDATE applications SET tailored_resume_version_id=$2 WHERE id=$1", [f.ticket,version]);
      await db.client!.query("UPDATE browser_worker_queue_workers SET revoked_at=now() WHERE id=$1", [f.pc]);
      await db.client!.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,advertised_candidate_ids,browser_submission_origins)
        VALUES($1,'Replacement PC',$2,$3,ARRAY[$4::uuid],ARRAY['https://www.linkedin.com'])`,
      [pc,createHash("sha256").update(workerKey).digest("hex"),actor,f.owner]);
      const reset = await resetAiApplyActivity(f.ticket,actor,expected,pc);
      expect(reset).toMatchObject({status:"queued",reason:null});
      expect(reset.requestId).not.toBe(f.run);
      expect((await db.client!.query("SELECT status,attempt,worker_id,export_id,resume_version_id,content_sha256,byte_length FROM browser_worker_queue_jobs WHERE id=$1", [reset.requestId])).rows[0])
        .toEqual({status:"queued",attempt:0,worker_id:pc,export_id:exportId,resume_version_id:version,content_sha256:"e".repeat(64),byte_length:75});
      expect(await f.oldRun()).toEqual(prior);
      expect(await resetAiApplyActivity(f.ticket,actor,expected,pc)).toEqual(reset);
      expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_queue_jobs WHERE application_id=$1", [f.ticket])).rows[0].n).toBe(2);
      expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_queue_routing_events WHERE application_id=$1 AND reason='staff_reset'", [f.ticket])).rows[0].n).toBe(1);
      expect((await db.client!.query("SELECT application_stage,ae_stage,applied_at,ae_applied_at FROM applications WHERE id=$1", [f.ticket])).rows[0])
        .toEqual({application_stage:"ready_for_application",ae_stage:"ready_for_application",applied_at:null,ae_applied_at:null});
      const claim = await claimBrowserQueueJob(new Request("http://127.0.0.1/claims", {headers:{Authorization:"Bearer "+workerKey}}),
        {profiles:[{candidateId:f.owner,profileRef:f.owner,profileVersion:"reset-profile"}],browserSubmissionOrigins:["https://www.linkedin.com"]});
      expect(claim).toMatchObject({requestId:reset.requestId,manifest:{applicationId:f.ticket}});
      expect((await db.client!.query("SELECT status,attempt FROM browser_worker_queue_jobs WHERE id=$1", [reset.requestId])).rows[0])
        .toEqual({status:"leased",attempt:1});
      expect(await f.oldRun()).toEqual(prior);
    },
  );

  it("resets a manual takeover and permits normal answer recovery after the new run", async () => {
    const f = await resetFixture();
    expect(await completeAiApplyHandoff(f.run,actor,"take_over")).toMatchObject({status:"manual_takeover"});
    const expected = await f.expected();
    expect(await resetAiApplyActivity(f.ticket,actor,expected)).toMatchObject({status:"queued",requestId:null});
    const picked = await pollResetPool(f.workerKey,f.owner);
    expect(picked).toBeTruthy();
    await db.client!.query(`UPDATE browser_worker_queue_jobs SET status='needs_human',attempt=1,completed_at=clock_timestamp(),
      result='{"status":"needs_human","reason":"missing_required_answers","missingQuestions":["Work weekends?"]}'::jsonb,
      result_hash=repeat('d',64) WHERE id=$1`, [picked!.requestId]);
    expect(await approveAiTicketAnswer(f.ticket,actor,{question:"Work weekends?",valueType:"boolean",answer:true})).toEqual({approved:true});
    const state = await read(f.ticket);
    expect(state.details.status).toBe("queued");
    expect(state.details.requestId).not.toBe(picked!.requestId);
    expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_queue_routing_events WHERE application_id=$1 AND reason='manual_takeover'", [f.ticket])).rows[0].n).toBe(1);
    const claim = await claimBrowserQueueJob(new Request("http://127.0.0.1/claims", {headers:{Authorization:"Bearer "+f.workerKey}}),
      {profiles:[{candidateId:f.owner,profileRef:f.owner,profileVersion:"reset-profile"}],browserSubmissionOrigins:["https://www.linkedin.com"]});
    expect(claim).toMatchObject({requestId:state.details.requestId,manifest:{applicationId:f.ticket}});
  });

  it("compares raw timestamps for a legacy handoff without an event and refuses stale activity", async () => {
    const f = await resetFixture();
    await db.client!.query(`INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason,created_at)
      VALUES($1,$2,'unsupported_platform',clock_timestamp())`, [f.ticket,actor]);
    const expected = await f.expected();
    expect(expected.runId).toBeNull();
    await expect(resetAiApplyActivity(f.ticket,actor,{...expected,createdAt:"2001-01-01T00:00:00Z"})).rejects.toMatchObject({status:409});
    await expect(resetAiApplyActivity(f.ticket,actor,{...expected,runId:randomUUID()})).rejects.toMatchObject({status:409});
    expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_queue_jobs WHERE application_id=$1", [f.ticket])).rows[0].n).toBe(1);
    expect(await resetAiApplyActivity(f.ticket,actor,expected,f.pc)).toMatchObject({status:"queued"});
  });

  it.each(["queued","leased","prepared"])("refuses Reset during an active %s request", async status => {
    const f = await resetFixture("unused",false);
    if (status === "leased") {
      await db.client!.query(`UPDATE browser_worker_queue_jobs SET status='leased',attempt=1,profile_version='reset-test',
        lease_token_hash=repeat('a',64),lease_expires_at=now()+interval '5 minutes' WHERE id=$1`, [f.run]);
    }
    if (status === "prepared") {
      await db.client!.query(`UPDATE browser_worker_queue_jobs SET status='prepared',attempt=1,completed_at=now(),lease_expires_at=now()+interval '5 minutes',
        result='{"status":"prepared","reason":"final_review_ready"}',result_hash=repeat('d',64) WHERE id=$1`, [f.run]);
    }
    const before = await f.oldRun();
    const blocked = await resetAiApplyActivity(f.ticket,actor,await f.expected());
    expect(blocked).toMatchObject({status:"routing_blocked",reason:"existing_worker_request"});
    expect(await f.oldRun()).toEqual(before);
    expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_queue_jobs WHERE application_id=$1", [f.ticket])).rows[0].n).toBe(1);
  });

  it.each(["submission_unknown","receipt_sync_pending","submitted"])("refuses Reset when delivery is %s", async status => {
    const f = await resetFixture();
    const confirmed = status !== "submission_unknown";
    await db.client!.query(`INSERT INTO browser_worker_submission_attempts(request_id,application_id,provider,receipt_public_key,facts_digest,
        expires_at,status,confirmed_at,external_reference,receipt)
      VALUES($1,$2,'fixture','fixture',repeat('a',64),now()+interval '5 minutes',$3,
        CASE WHEN $4 THEN now() END,CASE WHEN $4 THEN ($1::uuid)::text END,CASE WHEN $4 THEN '{}'::jsonb END)`, [f.run,f.ticket,status,confirmed]);
    const before = await f.oldRun();
    expect(await resetAiApplyActivity(f.ticket,actor,await f.expected())).toMatchObject({status:"routing_blocked",reason:"submission_already_reserved"});
    expect(await f.oldRun()).toEqual(before);
    expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_queue_jobs WHERE application_id=$1", [f.ticket])).rows[0].n).toBe(1);
  });

  it.each(["queued","leased"])("resets an expired %s request only when its displayed snapshot matches", async status => {
    const f = await resetFixture("unused",false);
    if (status === "queued") {
      await db.client!.query("UPDATE browser_worker_queue_jobs SET pickup_after=now()-interval '16 minutes' WHERE id=$1", [f.run]);
    } else {
      await db.client!.query(`UPDATE browser_worker_queue_jobs SET status='leased',attempt=1,profile_version='reset-test',
        lease_token_hash=repeat('a',64),lease_expires_at=now()-interval '1 minute' WHERE id=$1`, [f.run]);
    }
    const expected = await f.expected(), before = await f.oldRun();
    expect((await read(f.ticket)).details.status).toBe("needs_human");
    expect(await resetAiApplyActivity(f.ticket,actor,{...expected,runId:randomUUID()}))
      .toMatchObject({status:"routing_blocked",reason:"existing_worker_request"});
    expect(await f.oldRun()).toEqual(before);
    const reset = await resetAiApplyActivity(f.ticket,actor,expected,f.pc);
    expect(reset).toMatchObject({status:"queued",reason:null});
    expect(reset.requestId).not.toBe(f.run);
    expect((await f.oldRun()).result).toEqual({status:"failed",reason:status==="queued" ? "worker_pickup_timed_out" : "worker_lease_expired"});
    expect((await db.client!.query("SELECT status,attempt FROM browser_worker_queue_jobs WHERE id=$1", [reset.requestId])).rows[0])
      .toEqual({status:"queued",attempt:0});
    expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_submission_attempts WHERE application_id=$1", [f.ticket])).rows[0].n).toBe(0);
  });

  it("refuses Reset of staff-applied tickets and records current unsupported routes without reviving the old run", async () => {
    const applied = await resetFixture();
    const originalSelection = await applied.expected();
    expect(await resetAiApplyActivity(applied.ticket,actor,originalSelection,applied.pc)).toMatchObject({status:"queued"});
    await db.client!.query("UPDATE applications SET application_stage='applied',ae_stage='applied',ae_applied_at=now() WHERE id=$1", [applied.ticket]);
    expect(await resetAiApplyActivity(applied.ticket,actor,await applied.expected())).toMatchObject({status:"routing_blocked",reason:"ticket_not_ready"});
    expect(await resetAiApplyActivity(applied.ticket,actor,originalSelection,applied.pc)).toMatchObject({status:"routing_blocked",reason:"ticket_not_ready"});
    expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_queue_jobs WHERE application_id=$1", [applied.ticket])).rows[0].n).toBe(2);
    const unsupported = await resetFixture();
    const expected = await unsupported.expected(), original = await unsupported.oldRun();
    await db.client!.query("UPDATE jobs SET apply_url='https://unsupported.example.org/apply' WHERE id=$1", [unsupported.posting]);
    expect(await resetAiApplyActivity(unsupported.ticket,actor,expected)).toMatchObject({status:"routing_blocked",reason:"unsupported_platform",requestId:null});
    expect(await unsupported.oldRun()).toEqual(original);
    expect((await read(unsupported.ticket)).details).toMatchObject({status:"routing_blocked",reason:"unsupported_platform"});
  });

  it("queues Reset on the explicitly selected eligible PC when multiple PCs advertise the candidate", async () => {
    const f = await resetFixture(), selectedPc = randomUUID();
    await db.client!.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,advertised_candidate_ids,browser_submission_origins)
      VALUES($1,'Selected PC',$2,$3,ARRAY[$4::uuid],ARRAY['https://www.linkedin.com'])`,
    [selectedPc,createHash("sha256").update(randomUUID()).digest("hex"),actor,f.owner]);
    expect((await listAiApplyCandidateWorkers(f.ticket)).workers.map(pc=>pc.id).sort()).toEqual([f.pc,selectedPc].sort());
    const expected = await f.expected();
    const reset = await resetAiApplyActivity(f.ticket,actor,expected,selectedPc);
    expect(reset).toMatchObject({status:"queued",reason:null});
    expect((await db.client!.query("SELECT worker_id,attempt FROM browser_worker_queue_jobs WHERE id=$1", [reset.requestId])).rows[0])
      .toEqual({worker_id:selectedPc,attempt:0});
    expect(await resetAiApplyActivity(f.ticket,actor,expected,selectedPc)).toEqual(reset);
    expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_queue_jobs WHERE application_id=$1", [f.ticket])).rows[0].n).toBe(2);
  });

  it.each(["revoked","unadvertised"])("rejects a %s selected PC without falling back to another candidate worker", async condition => {
    const f = await resetFixture(), selectedPc = randomUUID();
    await db.client!.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,advertised_candidate_ids,browser_submission_origins,revoked_at)
      VALUES($1,'Unavailable selected PC',$2,$3,$4::uuid[],ARRAY['https://www.linkedin.com'],CASE WHEN $5 THEN now() END)`,
    [selectedPc,createHash("sha256").update(randomUUID()).digest("hex"),actor,condition==="unadvertised" ? [] : [f.owner],condition==="revoked"]);
    const original = await f.oldRun();
    expect(await resetAiApplyActivity(f.ticket,actor,await f.expected(),selectedPc))
      .toMatchObject({status:"routing_blocked",reason:"linkedin_submit_worker_unavailable",requestId:null});
    expect(await f.oldRun()).toEqual(original);
    expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_queue_jobs WHERE application_id=$1", [f.ticket])).rows[0].n).toBe(1);
  });

  it("leaves a fresh pool Reset waiting until an eligible terminal worker polls", async () => {
    const f = await resetFixture(), other = await resetFixture();
    const expected = await f.expected(), original = await f.oldRun();
    const reset = await resetAiApplyActivity(f.ticket,actor,expected);
    expect(reset).toMatchObject({status:"queued",requestId:null,reason:null});
    const pending = (await read(f.ticket)).details;
    expect(pending).toMatchObject({status:"queued",requestId:null,workerId:null,reason:"staff_reset_waiting_worker"});
    expect(pending.routingEventId).toBeTruthy();
    expect(pending.routingEventId).not.toBe(f.run);
    expect(await getAiApplyRun(pending.routingEventId)).toMatchObject({current:true,currentRunId:pending.routingEventId});
    expect(await getAiApplyRun(f.run)).toMatchObject({current:false,currentRunId:pending.routingEventId});
    expect(await f.oldRun()).toEqual(original);
    expect(await resetAiApplyActivity(f.ticket,actor,expected)).toEqual(reset);
    vi.stubEnv("AI_APPLY_ROLLOUT","off");
    try {
      expect(await read(f.ticket)).toMatchObject({owned:false,details:{status:"pilot_paused"}});
      expect(await pollResetPool(f.workerKey,f.owner)).toBeNull();
    } finally { vi.stubEnv("AI_APPLY_ROLLOUT","all"); }
    expect(await pollResetPool(other.workerKey,other.owner)).toBeNull();
    expect((await read(f.ticket)).details).toMatchObject({status:"queued",requestId:null,routingEventId:pending.routingEventId});
    const claim = await pollResetPool(f.workerKey,f.owner);
    expect(claim).toMatchObject({manifest:{applicationId:f.ticket,candidateId:f.owner}});
    expect(claim!.requestId).not.toBe(f.run);
    expect((await db.client!.query("SELECT status,attempt,worker_id FROM browser_worker_queue_jobs WHERE id=$1",[claim!.requestId])).rows[0])
      .toEqual({status:"leased",attempt:1,worker_id:f.pc});
    expect(await f.oldRun()).toEqual(original);
    expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_queue_jobs WHERE application_id=$1",[f.ticket])).rows[0].n).toBe(2);
  });

  it("binds a pool Reset once when two registered candidate PCs poll simultaneously", async () => {
    const f = await resetFixture(), pc = randomUUID();
    const secondKey = "tbwq_" + createHash("sha256").update(randomUUID()).digest("hex");
    await db.client!.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,advertised_candidate_ids,browser_submission_origins)
      VALUES($1,'Other pool PC',$2,$3,ARRAY[$4::uuid],ARRAY['https://www.linkedin.com'])`,
    [pc,createHash("sha256").update(secondKey).digest("hex"),actor,f.owner]);
    expect(await resetAiApplyActivity(f.ticket,actor,await f.expected())).toMatchObject({status:"queued",requestId:null,reason:null});
    const clients = [new Client({connectionString:url}),new Client({connectionString:url})];
    try {
      for (const client of clients) { await client.connect(); await client.query(`SET search_path=${schema}`); }
      const claims = await Promise.all([f.workerKey,secondKey].map((workerKey,index) =>
        connectionContext.run(clients[index],() => pollResetPool(workerKey,f.owner))));
      expect(claims.filter(Boolean)).toHaveLength(1);
      const claimed = claims.find(Boolean)!;
      const fresh = (await db.client!.query("SELECT id,worker_id,status,attempt FROM browser_worker_queue_jobs WHERE application_id=$1 AND id<>$2",[f.ticket,f.run])).rows;
      expect(fresh).toHaveLength(1);
      expect(fresh[0]).toMatchObject({id:claimed.requestId,status:"leased",attempt:1});
      expect([f.pc,pc]).toContain(fresh[0].worker_id);
    } finally { await Promise.all(clients.map(client=>client.end())); }
  });

  it("cancels a waiting pool Reset if staff mark the ticket Applied before pickup", async () => {
    const f = await resetFixture(), original = await f.oldRun();
    expect(await resetAiApplyActivity(f.ticket,actor,await f.expected())).toMatchObject({status:"queued",requestId:null});
    await db.client!.query("UPDATE applications SET application_stage='applied',ae_stage='applied',ae_applied_at=now() WHERE id=$1", [f.ticket]);
    expect(await pollResetPool(f.workerKey,f.owner)).toBeNull();
    expect(await read(f.ticket)).toMatchObject({owned:false});
    expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_queue_handoffs WHERE application_id=$1 AND reason='staff_reset_waiting_worker'", [f.ticket])).rows[0].n).toBe(0);
    expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_queue_jobs WHERE application_id=$1", [f.ticket])).rows[0].n).toBe(1);
    expect(await f.oldRun()).toEqual(original);
  });

  it("returns a waiting pool Reset for staff attention if its requester becomes inactive", async () => {
    const f = await resetFixture(), requester = randomUUID(), original = await f.oldRun();
    await db.client!.query("INSERT INTO profiles(user_id,display_name,role,is_active) VALUES($1,'Reset requester','manager',true)", [requester]);
    expect(await resetAiApplyActivity(f.ticket,requester,await f.expected())).toMatchObject({status:"queued",requestId:null});
    await db.client!.query("UPDATE profiles SET is_active=false WHERE user_id=$1", [requester]);
    expect(await pollResetPool(f.workerKey,f.owner)).toBeNull();
    expect((await read(f.ticket)).details).toMatchObject({status:"routing_blocked",reason:"reviewer_unavailable"});
    expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_queue_jobs WHERE application_id=$1", [f.ticket])).rows[0].n).toBe(1);
    expect(await f.oldRun()).toEqual(original);
  });

  it("serializes simultaneous Reset clicks with different selected PCs into one fresh request", async () => {
    const f = await resetFixture(), expected = await f.expected(), other = randomUUID();
    const otherPc = randomUUID();
    await db.client!.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,advertised_candidate_ids,browser_submission_origins)
      VALUES($1,'Other selected PC',$2,$3,ARRAY[$4::uuid],ARRAY['https://www.linkedin.com'])`,
    [otherPc,createHash("sha256").update(randomUUID()).digest("hex"),actor,f.owner]);
    await db.client!.query("INSERT INTO profiles(user_id,display_name,role,is_active) VALUES($1,'Other fixture staff','manager',true)", [other]);
    const clients = [new Client({connectionString:url}),new Client({connectionString:url})];
    try {
      for (const client of clients) { await client.connect(); await client.query(`SET search_path=${schema}`); }
      const results = await Promise.allSettled([
        connectionContext.run(clients[0], () => resetAiApplyActivity(f.ticket,actor,expected,f.pc)),
        connectionContext.run(clients[1], () => resetAiApplyActivity(f.ticket,other,expected,otherPc)),
      ]);
      expect(results.filter(result=>result.status==="fulfilled" && result.value.status==="queued")).toHaveLength(1);
      expect(results.filter(result=>result.status==="fulfilled" && result.value.reason==="existing_worker_request")).toHaveLength(1);
      expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_queue_jobs WHERE application_id=$1", [f.ticket])).rows[0].n).toBe(2);
    } finally { await Promise.all(clients.map(client=>client.end())); }
  });

  it("limits review handoffs and direct submissions to the enrolled candidate AND ticket; removing the pilot returns queued work", async () => {
    const client = db.client!;
    const pilotTicket = randomUUID(), otherTicket = randomUUID(), otherCandidate = randomUUID(), differentOwner = randomUUID();
    const ids = [pilotTicket,otherTicket,differentOwner];
    vi.stubEnv("AI_APPLY_ROLLOUT","pilot");
    vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS",candidate);
    vi.stubEnv("AI_APPLY_PILOT_APPLICATION_IDS",pilotTicket+","+differentOwner);
    try {
      await client.query("INSERT INTO candidates VALUES ($1,'active','applying','Second candidate')",[otherCandidate]);
      for (const id of ids) {
        const owner = id===differentOwner ? otherCandidate : candidate;
        await client.query("INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status) VALUES ($1,$2,$3,'ready_for_review','ready_for_review','assigned','not_required')",[id,owner,job]);
        await updateApplication(id,{application_stage:"ready_for_application",ae_stage:"ready_for_application",ae_reviewed_at:new Date().toISOString(),ae_reviewed_by_user_id:actor});
      }
      expect((await client.query("SELECT application_id FROM browser_worker_queue_handoffs WHERE application_id=ANY($1::uuid[])",[ids])).rows)
        .toEqual([{application_id:pilotTicket}]);
      for (const id of [otherTicket,differentOwner]) {
        await dispatchReviewedAiTicket(id);
        await expect(routeAiApplyTicket(id,actor,"pilot-"+id,null,false,true)).rejects.toMatchObject({status:403});
        expect(await read(id)).toMatchObject({owned:false,details:null});
      }
      vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","false");
      await dispatchReviewedAiTicket(pilotTicket);
      expect(await read(pilotTicket)).toMatchObject({owned:false,details:{reason:"linkedin_browser_submission_unavailable"}});
      vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true");

      // A queued ticket can lose its enrollment before the PC wakes up.
      const queuedId = randomUUID();
      await client.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,worker_id,requested_by,
        idempotency_key,queue_lane,job_url,expected_dialog_heading,job_version,resume_revision,export_id,resume_version_id,content_sha256,byte_length)
        VALUES ($1,$2,$3,$4,$5,$6,$1::uuid::text,'ai_apply','https://www.linkedin.com/jobs/view/12345','Apply to Test company',
          repeat('a',64),repeat('b',64),$7,$8,repeat('c',64),60)`,[queuedId,pilotTicket,candidate,job,worker,actor,pdf,resume]);
      expect(await read(pilotTicket)).toMatchObject({owned:true,details:{status:"queued"}});
      vi.stubEnv("AI_APPLY_ROLLOUT","off");
      expect(await read(pilotTicket)).toMatchObject({owned:false,details:{status:"pilot_paused",reason:"pilot_enrollment_paused"}});
      expect(await poll()).toBeNull();
      expect((await client.query("SELECT application_stage,applied_at FROM applications WHERE id=$1",[pilotTicket])).rows[0])
        .toEqual({application_stage:"ready_for_application",applied_at:null});
      await updateApplication(otherTicket,{status:"applied",ae_stage:"applied"});
    } finally { vi.stubEnv("AI_APPLY_ROLLOUT","all"); vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true"); }
  });

  it("allows a staff-selected out-of-pilot ticket to reach the worker without widening automatic enrollment", async () => {
    const client = db.client!;
    const fixture = await resetFixture("unsupported_open_control", false);
    const previous = {
      rollout: process.env.AI_APPLY_ROLLOUT,
      candidateIds: process.env.AI_APPLY_PILOT_CANDIDATE_IDS,
      applicationIds: process.env.AI_APPLY_PILOT_APPLICATION_IDS,
    };
    try {
      await client.query("DELETE FROM browser_worker_queue_jobs WHERE application_id=$1", [fixture.ticket]);
      await client.query("DELETE FROM browser_worker_queue_handoffs WHERE application_id=$1", [fixture.ticket]);
      await client.query("DELETE FROM browser_worker_queue_routing_events WHERE application_id=$1", [fixture.ticket]);
      vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
      vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS", fixture.owner);
      vi.stubEnv("AI_APPLY_PILOT_APPLICATION_IDS", randomUUID());

      expect(aiApplyEnrollmentSql("q")).toContain("q.application_id = ANY");
      expect(aiApplyQueueEnrollmentSql("q")).toContain("q.idempotency_key LIKE 'ai:manual:%'");
      await dispatchReviewedAiTicket(fixture.ticket);
      await expect(routeAiApplyTicket(fixture.ticket, actor, "not-manual:" + randomUUID()))
        .rejects.toMatchObject({ status:403 });
      expect((await client.query("SELECT count(*)::int AS count FROM browser_worker_queue_jobs WHERE application_id=$1", [fixture.ticket])).rows[0].count)
        .toBe(0);

      const routed = await routeAiApplyTicket(fixture.ticket, actor, "manual:" + randomUUID(), null, false, false,
        undefined, undefined, "ae", undefined, { manualSelection:true });
      expect(routed).toMatchObject({ status:"queued", reason:null });
      const queued = await client.query("SELECT idempotency_key FROM browser_worker_queue_jobs WHERE id=$1", [routed.requestId]);
      expect(queued.rows[0].idempotency_key).toMatch(/^ai:manual:/);
      const claimed = await pollResetPool(fixture.workerKey, fixture.owner);
      expect(claimed?.manifest).toMatchObject({ applicationId:fixture.ticket, effectiveStage:"ready_for_application" });
    } finally {
      vi.stubEnv("AI_APPLY_ROLLOUT", previous.rollout ?? "all");
      vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS", previous.candidateIds ?? "");
      vi.stubEnv("AI_APPLY_PILOT_APPLICATION_IDS", previous.applicationIds ?? "");
    }
  });

  async function withGuardedRoutes(run:(fixture:{
    add:(source:string, owner?:string, destination?:string, req?:string)=>Promise<{owner:string;ticket:string;job:string;route:string;pc:string}>;
    destination:string;
  })=>Promise<void>) {
    const client = db.client!;
    const origin = "https://acme.wd5.myworkdayjobs.com";
    const requisition = "JR"+randomUUID().replaceAll("-","").slice(0,12).toUpperCase();
    const destination = origin+"/en-US/acme/job/Seattle/Engineer_"+requisition;
    const flags:Record<string,string> = { AI_APPLY_PORTAL_ACCESS_V1:"true", JOB_APPLICATION_ROUTES_ENABLED:"true",
      AI_APPLY_ATS_PREPARATION_ENABLED:"true",AI_APPLY_ROLLOUT:"all",
      AI_APPLY_ATS_PREPARATION_SITES:JSON.stringify([{portal:"workday",origin}]) };
    const saved = Object.keys(flags).map(k=>[k,process.env[k]] as const);
    for(const [k,v] of Object.entries(flags)) vi.stubEnv(k,v);
    async function add(source:string,owner=randomUUID() as string, dest=destination, req=requisition) {
      const ticket=randomUUID(),job=randomUUID(),pc=randomUUID(),version=randomUUID(),lane=randomUUID();
      await client.query("INSERT INTO candidates VALUES($1,'active','applying','Synthetic') ON CONFLICT DO NOTHING",[owner]);
      await client.query(`INSERT INTO jobs(id,company,title,location,source_url,apply_url,source,is_active)
        VALUES($1,'Acme','Engineer','Seattle',$2,$2,'extension',true)`,[job,source]);
      await client.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,
        tailored_resume_version_id,ae_reviewed_at,ae_reviewed_by_user_id)
        VALUES($1,$2,$3,'ready_for_application','ready_for_application','in_progress','approved',$4,now(),$5)`,
        [ticket,owner,job,version,actor]);
      await client.query("INSERT INTO target_jobs VALUES($1,$2,$3)",[lane,owner,job]);
      await client.query("INSERT INTO application_resume_versions VALUES($1,$2,$3,$4,$5,NULL,'approved')",[version,owner,ticket,job,lane]);
      await client.query(`INSERT INTO application_resume_exports VALUES($1,$2,$3,'created','pdf',$4,60,'r2',null,'fixture.pdf',now(),now())`,
        [randomUUID(),ticket,version,"a".repeat(64)]);
      await client.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,advertised_candidate_ids,
        ats_preparation_origins,application_route_support,last_seen_at)
        VALUES($1,'Fixture PC',$2,$3,ARRAY[$4::uuid],ARRAY[$5],true,now())`,
        [pc,createHash("sha256").update(randomUUID()).digest("hex"),actor,owner,origin]);
      const route=randomUUID();
      await client.query(`INSERT INTO job_application_routes(id,job_id,posting_key,source_url,route_kind,destination_url,
        destination_platform_id,destination_status,observation_method,evidence_source,observed_at,route_version)
        VALUES($1,$2,job_application_posting_key($3),$3,'external',$4,'workday','verified',
        'verified_final_main_frame_url','background_verifier',now(),1)`,[route,job,source,dest]);
      await client.query(`INSERT INTO ai_apply_portal_grants
        (application_id,candidate_id,job_id,route_id,route_version,destination,adapter,version,
        tenant,employer,requisition,region,evidence,approved_by,expires_at,operations,source_authorized,candidate_authorized)
        VALUES($1,$2,$3,$4,1,$5,'workday',1,'acme','acme',$6,'US','synthetic',$7,now()+interval '1 hour',
        ARRAY['request','claim','navigate','prepare','facts','resume','upload'],true,true)`,[ticket,owner,job,route,dest,req,actor]);
      return {ticket,owner,job,pc,route};
    }
    try { await run({add,destination}); }
    finally { for (const [k,v] of saved) vi.stubEnv(k,v); }
  }

  it("preflights scoped answers before queueing without making a prediction a blocker",async()=>{
    const client=db.client!;
    const { explainPreparation }=await import("@/server/services/aiApplyRoutingService");
    const saved=process.env.AI_APPLY_QUESTION_PREFLIGHT_V1;
    const migration=(await readFile("sql/neon_fixes/198_candidate_portal_questions.sql","utf8")).replaceAll("public",schema);
    await client.query(migration);
    try {
      await withGuardedRoutes(async({add,destination})=>{
        const first=await add("https://www.linkedin.com/jobs/view/922101/");
        const queued=await routeAiApplyTicket(first.ticket,actor,"history:"+first.ticket,first.pc);
        expect(queued.status).toBe("queued");
        const prompt="Preferred shift";
        const result={status:"needs_human",reason:"missing_required_answers",missingQuestions:[prompt,"Unknown schedule"],
          missingQuestionChoices:[{question:prompt,choices:["Day","Night"]}]};
        await client.query(`UPDATE browser_worker_queue_jobs SET status='needs_human',attempt=1,completed_at=clock_timestamp(),
          result=$2::jsonb,result_hash=repeat('e',64) WHERE id=$1`,[queued.requestId,JSON.stringify(result)]);
        await client.query(`INSERT INTO candidate_application_facts(id,revision,candidate_id,section,question,question_key,
          value_kind,disposition,answer_value,source_kind,source_ref,created_by_user_id,review_state,reviewed_by_user_id,reviewed_at)
          VALUES($1,1,$2,'Screening',$3,'preferred shift','option','known','"Day"'::jsonb,
            'candidate_attested','synthetic-attestation',$4,'approved',$4,now())`,[randomUUID(),first.owner,prompt,actor]);
        const next=await add("https://www.linkedin.com/jobs/view/922102/",first.owner,
          destination.replace(/JR[A-Z0-9]+$/,"JR922102"),"JR922102");
        expect(await explainPreparation(next.ticket)).not.toHaveProperty("questionPreflight");
        vi.stubEnv("AI_APPLY_QUESTION_PREFLIGHT_V1","true");
        const summary={expected:2,approved:1,needsReview:1};
        const preview=await explainPreparation(next.ticket);
        expect(preview).toMatchObject({questionPreflight:summary});
        expect(JSON.stringify(preview)).not.toMatch(/Preferred shift|Day|synthetic-attestation|Unknown schedule/);
        const other=await add("https://www.linkedin.com/jobs/view/922103/");
        expect(await explainPreparation(other.ticket)).not.toHaveProperty("questionPreflight");
        const outcome=await routeAiApplyTicket(next.ticket,actor,"prediction:"+next.ticket,next.pc);
        expect(outcome).toMatchObject({status:"queued",questionPreflight:summary});
        expect((await client.query("SELECT status,attempt FROM browser_worker_queue_jobs WHERE id=$1",[outcome.requestId]))
          .rows[0]).toEqual({status:"queued",attempt:0});
      });
    } finally { vi.stubEnv("AI_APPLY_QUESTION_PREFLIGHT_V1",saved); }
  });

  const sharedPrompt="Preferred shift";
  async function visualFixture(source:string,hourlyCap=60,shared?:{profile:string;book:string;capture:string},allowProof=false) {
    const client=db.client!;
    let item!:Awaited<ReturnType<Parameters<Parameters<typeof withGuardedRoutes>[0]>[0]["add"]>>;
    const flags={AI_APPLY_PORTAL_PLAYBOOKS_ENABLED:"true",AI_APPLY_VISUAL_RECOVERY_V1:"true",
      AI_APPLY_VISUAL_MODE:"inspect",AI_APPLY_VISUAL_MODEL:"synthetic-v1",BROWSER_WORKER_QUEUE_ENABLED:"true"};
    const before=Object.keys(flags).map(k=>[k,process.env[k]] as const);
    const origin="https://acme.wd5.myworkdayjobs.com";
    const profile=shared?.profile??randomUUID(),book=shared?.book??randomUUID(),author=randomUUID(),capture=shared?.capture??randomUUID(),policy=randomUUID();
    const token="tbwq_"+createHash("sha256").update(randomUUID()).digest("hex");
    const setup=async(add:Parameters<Parameters<typeof withGuardedRoutes>[0]>[0]["add"])=>{
      for(const [name,value] of Object.entries(flags)) vi.stubEnv(name,value);
      item=await add(source);
      await client.query("UPDATE browser_worker_queue_workers SET portal_playbook_support=true,credential_hash=$2 WHERE id=$1",
        [item.pc,createHash("sha256").update(token).digest("hex")]);
      await client.query("INSERT INTO profiles(user_id,role,is_active) VALUES($1,'admin',true)",[author]);
      if(!shared){
        await client.query(`INSERT INTO portal_profiles(id,profile_key,origin,route_prefix,status)
          VALUES($1,$2,$3,'/en-US/acme','pending')`,[profile,"visual_"+profile.slice(0,7),origin]);
        await client.query(`INSERT INTO portal_step_fingerprint_captures(id,capture_key,source,origin,route_prefix,
          worker_version,step_form_fingerprints,status,submitted_by,reviewed_by,reviewed_at)
          VALUES($1,$2,'synthetic_sandbox',$3,'/en-US/acme','test',$4,'approved',$5,$6,now())`,
          [capture,"visual-"+profile,origin,["b".repeat(64)],author,actor]);
        await client.query(`INSERT INTO portal_playbook_versions(id,profile_id,version,status,behaviors,step_form_fingerprints,
          capture_id,change_summary,created_by,approved_by,approved_at)
          VALUES($1,$2,1,'approved',ARRAY['workday_apply_v1'],$3,$4,'test',$5,$6,now())`,
          [book,profile,["b".repeat(64)],capture,author,actor]);
        await client.query("UPDATE portal_profiles SET status='approved',active_playbook_version=1 WHERE id=$1",[profile]);
      }
      await client.query("UPDATE ai_apply_portal_grants SET revoked_at=now() WHERE application_id=$1",[item.ticket]);
      await client.query(`INSERT INTO ai_apply_portal_grants
        (application_id,candidate_id,job_id,route_id,route_version,destination,adapter,version,tenant,employer,requisition,
         region,evidence,approved_by,expires_at,operations,source_authorized,candidate_authorized)
        SELECT application_id,candidate_id,job_id,route_id,route_version,destination,adapter,2,tenant,employer,requisition,
          region,evidence,approved_by,expires_at,array_append(operations,'capture')||$2::text[],true,true FROM ai_apply_portal_grants
        WHERE application_id=$1 AND version=1`,[item.ticket,allowProof?["proof"]:[]]);
      await client.query(`INSERT INTO ai_apply_visual_policies(id,access_id,worker_id,playbook_id,version,mode,handler,
        model_revision,hourly_cap,approved_by,expires_at)
        SELECT $1,g.id,$2,$3,1,'recover','workday_menu_v1','synthetic-v1',$6,$4,now()+interval '5 minutes'
        FROM ai_apply_portal_grants g WHERE application_id=$5 AND version=2`,[policy,item.pc,book,actor,item.ticket,hourlyCap]);
      expect(await routeAiApplyTicket(item.ticket,actor,randomUUID(),item.pc)).toMatchObject({status:"queued"});
    };
    const auth={Authorization:"Bearer "+token,"x-talentos-visual-recovery":"1"};
    const claim=(extra={})=>claimBrowserQueueJob(new Request("http://127.0.0.1/claims",{headers:auth}),{
      profiles:[{candidateId:item.owner,profileRef:item.owner,profileVersion:"synthetic"}],maxConcurrentJobs:1,
      atsPreparationOnly:true,atsPreparationOrigins:[origin],applicationRouteSupport:1,
      portalAccessSupport:1,portalPlaybookSupport:1,visualRecoverySupport:1,visualRecoveryMode:"recover",...extra});
    const cleanup=async()=>{
      for(const [k,v] of before) vi.stubEnv(k,v);
      if(!shared)await client.query("UPDATE portal_profiles SET route_prefix='/retired-'||id::text WHERE id=$1",[profile]);
    };
    return {setup,cleanup,claim,auth,profile,book,capture,policy,get item(){return item;}};
  }

  it("negotiates a bounded visual grant only for a current managed lease",async()=>{
    const client=db.client!;
    const f=await visualFixture("https://www.linkedin.com/jobs/view/933201/");
    try {
      await withGuardedRoutes(async({add})=>{
        await f.setup(add);
        const lease=await f.claim();
        expect(lease?.visualRecovery).toMatchObject({schema:1,mode:"inspect",version:1,handler:"workday_menu_v1",
          requestId:lease?.requestId,attempt:lease?.attempt,playbookId:f.book,profileVersion:"synthetic",
          roundLimit:3,callMs:6000,totalMs:20000,ticketLimit:2,model:"synthetic-v1"});
        expect(JSON.stringify(lease?.visualRecovery)).not.toContain(f.item.owner);
        await expect(client.query("UPDATE ai_apply_visual_policies SET mode='shadow' WHERE id=$1",[f.policy])).rejects.toThrow(/immutable/);
        const {currentVisualGrant}=await import("@/server/services/visualRecoveryService");
        const request=new Request("http://127.0.0.1/",{headers:{...f.auth,"x-browser-worker-lease":lease!.leaseToken}});
        const check=()=>currentVisualGrant(request,lease!.requestId,lease!.visualRecovery!.id);
        expect(await currentVisualGrant(request,lease!.requestId,randomUUID())).toBeNull();
        const stale=new Request("http://127.0.0.1/",{headers:{...f.auth,"x-browser-worker-lease":"tblq_"+"0".repeat(64)}});
        expect(await currentVisualGrant(stale,lease!.requestId,lease!.visualRecovery!.id)).toBeNull();
        await client.query("UPDATE job_application_routes SET route_version=2 WHERE id=$1",[f.item.route]);
        expect(await check()).toBeNull();
        await client.query("UPDATE job_application_routes SET route_version=1 WHERE id=$1",[f.item.route]);
        expect(await check()).toMatchObject({mode:"inspect"});
        vi.stubEnv("AI_APPLY_VISUAL_RECOVERY_V1","false");
        expect(await check()).toBeNull();
        vi.stubEnv("AI_APPLY_VISUAL_RECOVERY_V1","true");
        const paused=vi.spyOn(await import("@/server/services/automationControls"),"isAiApplyPaused").mockResolvedValue(true);
        try { expect(await check()).toBeNull(); } finally { paused.mockRestore(); }
        await client.query("UPDATE portal_step_fingerprint_captures SET status='rejected' WHERE id=$1",[f.capture]);
        expect(await check()).toBeNull();
        await client.query("UPDATE portal_step_fingerprint_captures SET status='approved' WHERE id=$1",[f.capture]);
        expect(await check()).toMatchObject({mode:"inspect"});
        await client.query("UPDATE ai_apply_visual_policies SET revoked_at=now(),revoked_by=$2 WHERE id=$1",[f.policy,actor]);
        expect(await check()).toBeNull();
        expect(await withQueueLease(request,lease!.requestId,async()=>true,"facts")).toBe(true);
      });
    } finally { await f.cleanup(); }
  });

  it.each([["legacy",{}],["missing mode",{visualRecoverySupport:1}],["invalid mode",{visualRecoverySupport:1,visualRecoveryMode:"submit"}],
    ["old version",{visualRecoverySupport:2}],["multiple slots",{maxConcurrentJobs:2}],["shadow",{visualRecoveryMode:"shadow"}]] as const)(
    "keeps ordinary preparation with visual protocol %s",async(label,extra)=>{
      const f=await visualFixture("https://www.linkedin.com/jobs/view/"+(933210+["legacy","missing mode","invalid mode","old version","multiple slots","shadow"].indexOf(label))+"/");
      try {
        await withGuardedRoutes(async({add})=>{
          await f.setup(add);
          const lease=await f.claim({...(["legacy","missing mode"].includes(label) && {visualRecoverySupport:undefined,visualRecoveryMode:undefined}),...extra});
          expect(lease).toMatchObject({playbookRequired:true});
          if(label==="shadow") expect(lease?.visualRecovery?.mode).toBe("shadow");
          else expect(lease).not.toHaveProperty("visualRecovery");
        });
      } finally { await f.cleanup(); }
    });

  async function withVisualLease(source:string,mode:"shadow"|"inspect"|"recover",run:(h:{
    ticket:string; requestId:string; grant:string; request:Request; policy:string;
    post:(op:string,patch:object)=>Promise<Record<string,unknown>>;
  })=>Promise<void>,hourlyCap=60,allowProof=false) {
    const f=await visualFixture("https://www.linkedin.com/jobs/view/"+source+"/",hourlyCap,undefined,allowProof);
    try {
      await withGuardedRoutes(async({add})=>{
        await f.setup(add);
        vi.stubEnv("AI_APPLY_VISUAL_MODE",mode);
        const lease=(await f.claim())!;
        const grant=lease.visualRecovery!.id;
        const request=new Request("http://127.0.0.1/",{headers:{...f.auth,"x-browser-worker-lease":lease.leaseToken}});
        const {handleVisualRound}=await import("@/server/services/visualRounds");
        const post=(op:string,patch:object)=>handleVisualRound(request,lease.requestId,op,{grant,...patch});
        await run({post,requestId:lease.requestId,ticket:f.item.ticket,grant,request,policy:f.policy});
      });
    } finally { await f.cleanup(); }
  }
  it("handoff view stays off when the optional journal is unavailable",async()=>{
    const prev=process.env.AI_APPLY_HANDOFF_VIEW_V1;
    const {handoffViewAvailable,currentActivitySql}=await import("@/server/repositories/aiApplyHandoffView");
    const client=db.client!;
    await client.query("BEGIN");
    try{
      vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1","true");
      expect(await handoffViewAvailable()).toBe(true);
      await client.query("ALTER TABLE ai_apply_visual_rounds RENAME TO held_visual_rounds");
      expect(await handoffViewAvailable()).toBe(false);
      expect(currentActivitySql(false)).toBe(aiApplyDetails);
    }finally{await client.query("ROLLBACK");vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1",prev);}
  });

  async function matchesHandoff(ticket:string, action:string, enabled=true){
    const {aiApplyQueueFilterSql}=await import("@/server/repositories/aiApplyQueueFiltersSql");
    const filters=parseAiApplyQueueFilters(new URLSearchParams({action}));
    expect(filters.action).toBe(action);
    const params:unknown[]=[ticket];
    const predicate=aiApplyQueueFilterSql(filters,params,undefined,enabled);
    return (await db.client!.query(`SELECT a.id FROM applications a ${aiApplyStateJoins(false,enabled)}
      WHERE a.id=$1 ${predicate}`,params)).rowCount===1;
  }
  it("handoff view filters distinguish unanswered questions, sign-in and dispatch problems",async()=>{
    for(const [reason,stage] of [["missing_verified_contact","waiting_facts"],["email_verification_required","human_challenge"],
      ["human_verification_required","human_challenge"],["portal_permission_required","portal_review"]]){
      const {ticket}=await resetFixture(reason);
      expect(await matchesHandoff(ticket,stage),reason).toBe(true);
      expect(await matchesHandoff(ticket,stage,false)).toBe(false);
      expect(await matchesHandoff(ticket,"review_ready")).toBe(false);
      expect(await resetAllAiApplyActivities(actor,null,"ai_apply_attention",parseAiApplyQueueFilters(new URLSearchParams({action:stage}))))
        .toMatchObject({resetCount:0,skippedCount:0,nextCursor:null});
      expect((await read(ticket)).details.reason).toBe(reason);
    }
  });

  async function readHandoff(ticket:string,caseLinks=false){
    const {currentActivitySql,handoffViewAvailable}=await import("@/server/repositories/aiApplyHandoffView");
    const available=await handoffViewAvailable();
    return (await db.client!.query(`SELECT ${currentActivitySql(available,"true",caseLinks)} AS activity FROM applications a
      ${aiApplyStateJoins(false,available)} ${aiApplyDetailsJoins} WHERE a.id=$1`,[ticket])).rows[0].activity;
  }

  it("handoff view keeps a scoped round separate from final review and past evidence",async()=>{
    const prev=process.env.AI_APPLY_HANDOFF_VIEW_V1;
    try{
      await withVisualLease("933410","inspect",async({ticket,requestId,post,request})=>{
        const sql=db.client!;
        await sql.query("UPDATE applications SET assigned_to_user_id=$2 WHERE id=$1",[ticket,actor]);
        vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1",undefined);
        expect(await readHandoff(ticket)).toEqual((await read(ticket)).details);
        vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1","true");
        expect((await readHandoff(ticket)).handoff).toMatchObject({stage:"preparing",owner:"Fixture staff",round:null,questions:0});
        const target=visualInput(941);
        expect(await matchesHandoff(ticket,"preparing")).toBe(true);
        const {reservation}=await post("reserve",target);
        const pending=(await readHandoff(ticket)).handoff;
        expect(await matchesHandoff(ticket,"recovering")).toBe(true);
        expect(await matchesHandoff(ticket,"preparing")).toBe(false);
        expect(pending).toMatchObject({stage:"recovering",round:1,outcome:null,reviewFields:null});
        expect((await getAiApplyRun(requestId))?.ai_apply).toMatchObject({handoff:pending});
        await post("authorize",{...target,reservation,action:"wait"});
        await post("outcome",{reservation,outcome:"verified",decision:"loading",costMicros:0,durationMs:120});
        expect((await readHandoff(ticket)).handoff).toMatchObject({stage:"preparing",outcome:"verified",round:1});
        await recordBrowserQueueResult(request,requestId,{status:"prepared",reason:"final_review_ready",manualReview:true,
          reviewSnapshot:[{label:"Employer field",displayedValue:"private fixture answer"}]});
        await currentReviewPresence(requestId);
        const ready=await readHandoff(ticket);
        expect(await matchesHandoff(ticket,"review_ready")).toBe(true);
        expect(ready.handoff).toMatchObject({stage:"review_ready",owner:"Fixture staff",reviewFields:1,round:1,
          reviewUntil:expect.any(String),profileCode:null,packetHeld:false});
        expect(JSON.stringify(ready)).not.toMatch(/private fixture answer|Employer field|tblq_|observation|target|lease_token/);
      });
      const sql=db.client!;
      const old=await resetFixture("unused",false);
      await sql.query(`UPDATE browser_worker_queue_jobs SET status='prepared',attempt=1,completed_at=now(),
        lease_expires_at=now()-interval '1 minute',result='{"status":"prepared","reason":"final_review_ready","manualReview":true}',
        result_hash=repeat('d',64) WHERE id=$1`,[old.run]);
      expect((await readHandoff(old.ticket)).handoff).toMatchObject({stage:"staff_review",reviewFields:null});
      expect(await matchesHandoff(old.ticket,"review_ready")).toBe(false);
    }finally{vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1",prev);}
  });

  it("handoff view only exposes the suffix of a generated browser version on a retained human Review",async()=>{
    const prev=process.env.AI_APPLY_HANDOFF_VIEW_V1;
    try{
      vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1","true");
      const code="existing-chrome-20261221t000000000z-12ab34cd";
      for(const [version,expected] of [[code,"12ab34cd"],["private-custom-12ab34cd",null]]){
        const f=await resetFixture("unused",false);
        await db.client!.query(`UPDATE browser_worker_queue_jobs SET status='prepared',attempt=1,completed_at=now(),
          profile_version=$2,lease_expires_at=now()+interval '10 minutes',
          result='{"status":"prepared","reason":"final_review_ready","manualReview":true}',result_hash=repeat('e',64) WHERE id=$1`,[f.run,version]);
        await currentReviewPresence(f.run);
        const projected=await readHandoff(f.ticket);
        expect(projected.handoff).toMatchObject({stage:"review_ready",profileCode:expected});
        expect(JSON.stringify(projected)).not.toContain(version);
      }
    }finally{vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1",prev);}
  });

  it("handoff view keeps manual ownership and proof holds in queue and linked event",async()=>{
    const {changeManualPacket,readManualPacket}=await import("@/server/services/aiApplyManualPacket");
    const prev=process.env.AI_APPLY_HANDOFF_VIEW_V1,packets=process.env.AI_APPLY_MANUAL_PACKETS;
    const staff={id:actor,manager:false};
    try{
      vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1","true");
      vi.stubEnv("AI_APPLY_MANUAL_PACKETS","true");
      await withGuardedRoutes(async({add})=>{
        const {ticket}=await add("https://www.linkedin.com/jobs/view/933411/");
        await db.client!.query("UPDATE applications SET assigned_to_user_id=$2 WHERE id=$1",[ticket,actor]);
        let prior:string|undefined;
        for(const [action,stage] of [["take_over","manual"],["candidate_action","candidate_action"],["proof_pending","proof_pending"]] as const){
          await changeManualPacket(ticket,staff,action,(await readManualPacket(ticket,staff)).revision);
          const activity=await readHandoff(ticket);
          expect(activity.handoff).toMatchObject({stage,owner:"Fixture staff",round:null,packetHeld:true});
          expect(await matchesHandoff(ticket,"proof_pending")).toBe(stage==="proof_pending");
          expect(activity.routingEventId).toBeTruthy();
          expect(await getAiApplyRun(activity.routingEventId)).toMatchObject({current:true,ai_apply:{handoff:activity.handoff}});
          if(prior){
            const old=await getAiApplyRun(prior);
            expect(old?.current).toBe(false);
            expect(old?.ai_apply).not.toHaveProperty("handoff");
          }
          prior=activity.routingEventId;
        }
        expect((await read(ticket)).owned).toBe(false);
      });
    }finally{vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1",prev);vi.stubEnv("AI_APPLY_MANUAL_PACKETS",packets);}
  });

  it("handoff view defers to a confirmed receipt over an older worker stop",async()=>{
    const prev=process.env.AI_APPLY_HANDOFF_VIEW_V1;
    try{
      const f=await resetFixture();
      vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1","true");
      await db.client!.query(`INSERT INTO browser_worker_submission_attempts(request_id,application_id,provider,receipt_public_key,facts_digest,
        expires_at,status,confirmed_at,external_reference,receipt)
        VALUES($1,$2,'fixture','fixture',repeat('a',64),now()+interval '5 minutes','submitted',now(),$1::uuid::text,'{}'::jsonb)`,[f.run,f.ticket]);
      expect((await readHandoff(f.ticket)).handoff).toMatchObject({stage:"submitted",questions:0,reviewFields:null});
    }finally{vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1",prev);}
  });

  const visualInput=(i:number)=>({observation:"o"+i.toString(16).padStart(32,"0"),
    target:i.toString(16).padStart(64,"a"),generation:3,issue:"menu_stale"});
  const resultInput={decision:"detached",outcome:"verified",durationMs:100,costMicros:0};
  async function visualRace<T>(run:(i:number)=>Promise<T>) {
    const second=new Client({connectionString:url});
    await second.connect();
    try {
      await second.query(`SET search_path=${schema}`);
      return await Promise.allSettled([db.client!,second].map((c,i)=>connectionContext.run(c,()=>run(i))));
    } finally { await second.end(); }
  }

  async function withStaffReview(source:string,run:(f:{
    requestId:string;ticket:string;job:string;owner:string;report:Record<string,unknown>;prepare:()=>Promise<void>
  })=>Promise<void>,allowProof=false){
    const flags=["AI_APPLY_HUMAN_PROOF_V1","AI_APPLY_HANDOFF_VIEW_V1","AI_APPLY_MANUAL_PACKETS"];
    const saved=flags.map(k=>[k,process.env[k]] as const);
    try{
      for(const flag of flags)vi.stubEnv(flag,"true");
      await withVisualLease(source,"inspect",async({requestId,ticket,request})=>{
        const {rows:[a]}=await db.client!.query("UPDATE applications SET assigned_to_user_id=$2 WHERE id=$1 RETURNING candidate_id,job_id",[ticket,actor]);
        const report={action:"report_submitted",requestId,attempt:1,candidateId:a.candidate_id,jobId:a.job_id};
        const prepare=async()=>{
          await recordBrowserQueueResult(request,requestId,{status:"prepared",reason:"final_review_ready",manualReview:true,
            reviewSnapshot:[{label:"Private",displayedValue:"Do not echo"}]});
          await currentReviewPresence(requestId);
        };
        await run({requestId,ticket,job:a.job_id,owner:a.candidate_id,report,prepare});
      },60,allowProof);
    } finally{for(const [key,value] of saved)vi.stubEnv(key,value);}
  }

  it("proof review requires independent staff and an exact late receipt for the reported opening",async()=>{
    const {reportHumanSubmission}=await import("@/server/services/aiApplyHumanProof");
    const {readProofEvidence,reviewProofEvidence}=await import("@/server/services/aiApplyProofEvidence");
    const client=db.client!;
    const reviewer=randomUUID(),other=randomUUID();
    await client.query("INSERT INTO profiles(user_id,role,is_active) VALUES($1,'manager',true),($2,'application_engineer',true)",[reviewer,other]);
    await withStaffReview("934510",async({ticket,requestId,prepare,report})=>{
      await prepare();
      expect(await readProofEvidence(ticket,actor)).toMatchObject({state:"review",requestId,attempt:1,proofs:[]});
      await expect(readProofEvidence(ticket,other)).rejects.toMatchObject({status:409});
      const upload=async(target:string,owner:string,mime="image/png")=>{
        const id=randomUUID();
        await client.query(`INSERT INTO application_proofs(id,application_id,uploaded_by,file_url,file_type)
          VALUES($1,$2,$3,$4,$5)`,[id,target,owner,"/private/"+id,mime]);
        return id;
      };
      const stale=await upload(ticket,actor);
      await reportHumanSubmission(ticket,actor,report);
      const pending=await readProofEvidence(ticket,reviewer);
      expect(pending).toMatchObject({state:"proof_pending",proofs:[]});
      const wrong=await upload(app,actor);
      await upload(ticket,other);
      await upload(ticket,actor,"text/html");
      const id=await upload(ticket,actor);
      const data=await readProofEvidence(ticket,reviewer);
      expect(data.proofs).toHaveLength(1);
      expect(data.proofs[0]).toMatchObject({id,stamp:expect.stringMatching(/^[a-f0-9]{64}$/)});
      expect(JSON.stringify(data)).not.toMatch(/Do not echo|private|fixture|worker_key|file_url|token/i);
      expect((await readProofEvidence(ticket,actor)).proofs).toEqual([]);
      const requisition=(await client.query("SELECT requisition FROM ai_apply_portal_grants WHERE application_id=$1 AND version=2",[ticket])).rows[0].requisition;
      const body={...report,action:"verify_receipt",proofId:id,stamp:data.proofs[0].stamp,employer:"Acme",requisition,candidateAndAttemptConfirmed:true};
      const verify=(changes:object={},user:string=reviewer)=>reviewProofEvidence(ticket,user,{...body,...changes});
      for(const patch of [{action:"thank_you"},{candidateAndAttemptConfirmed:false},{banner:"Thanks"},{employer:""}])
        await expect(verify(patch)).rejects.toMatchObject({status:400});
      for(const patch of [{proofId:stale},{proofId:wrong},{candidateId:randomUUID()},{jobId:randomUUID()},{employer:"Other"},
        {requisition:"JR0000"},{requestId:randomUUID()},{attempt:2},{stamp:"a".repeat(64)}])
        await expect(verify(patch)).rejects.toMatchObject({status:409});
      await expect(verify({},actor)).rejects.toMatchObject({status:409});
      await expect(verify({},other)).rejects.toMatchObject({status:409});
      await client.query("UPDATE profiles SET role='manager',role_variant='application_engineer_grunter' WHERE user_id=$1",[other]);
      await expect(verify({},other)).rejects.toMatchObject({status:409});
      vi.stubEnv("AI_APPLY_PORTAL_ACCESS_V1","false");
      await expect(verify()).rejects.toMatchObject({status:409});
      vi.stubEnv("AI_APPLY_PORTAL_ACCESS_V1","true");
      await client.query("UPDATE jobs SET title='Changed role' WHERE id=$1",[report.jobId]);
      await expect(verify()).rejects.toMatchObject({status:409});
      await client.query("UPDATE jobs SET title='Engineer' WHERE id=$1",[report.jobId]);
      const result=await visualRace(()=>verify());
      expect(result.filter(r=>r.status==="fulfilled")).toHaveLength(2);
      expect(await verify()).toEqual({state:"staff_verified"});
      expect(await readProofEvidence(ticket,actor)).toMatchObject({state:"staff_verified",proofs:[]});
      const saved=await client.query(`SELECT count(*)::int AS records FROM ai_apply_manual_packets p
        JOIN applications a ON a.id=p.application_id WHERE a.id=$1 AND p.review_proof_id=$2 AND p.proof_verified_by=$3
        AND a.application_stage='ready_for_application' AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
        AND ai_apply_packet_held(a.id) AND NOT EXISTS (SELECT FROM browser_worker_submission_attempts WHERE application_id=a.id)`,[ticket,id,reviewer]);
      expect(saved.rows).toEqual([{records:1}]);
      await expect(client.query("UPDATE ai_apply_manual_packets SET proof_verified_by=$1 WHERE application_id=$2",[other,ticket]))
        .rejects.toThrow(/immutable/i);
      await client.query("UPDATE application_proofs SET file_url='changed' WHERE id=$1",[id]);
      expect(await readProofEvidence(ticket,reviewer)).toMatchObject({state:"proof_pending",proofs:[]});
      await expect(verify()).rejects.toMatchObject({status:409});
    },true);
  });

  it.each([false,true])("proof review cannot use missing or withdrawn observation authority (%s)",async allowed=>{
    const {reportHumanSubmission}=await import("@/server/services/aiApplyHumanProof");
    const {readProofEvidence,reviewProofEvidence}=await import("@/server/services/aiApplyProofEvidence");
    const reviewer=randomUUID();
    const client=db.client!;
    await client.query("INSERT INTO profiles(user_id,role,is_active) VALUES($1,'admin',true)",[reviewer]);
    await withStaffReview(allowed?"934511":"934512",async({ticket,prepare,report})=>{
      await prepare();
      await reportHumanSubmission(ticket,actor,report);
      const id=randomUUID();
      await client.query("INSERT INTO application_proofs(id,application_id,uploaded_by,file_url,file_type) VALUES($1,$2,$3,'internal','image/png')",[id,ticket,actor]);
      const offered=await readProofEvidence(ticket,reviewer);
      expect(offered.proofs).toHaveLength(allowed?1:0);
      if(allowed){
        const {rows:[grant]}=await client.query("UPDATE ai_apply_portal_grants SET revoked_at=now() WHERE application_id=$1 AND version=2 RETURNING requisition",[ticket]);
        await expect(reviewProofEvidence(ticket,reviewer,{...report,action:"verify_receipt",proofId:id,stamp:offered.proofs[0].stamp,
          employer:"Acme",requisition:grant.requisition,candidateAndAttemptConfirmed:true})).rejects.toMatchObject({status:409});
      }
      expect(await readProofEvidence(ticket,reviewer)).toMatchObject({state:"proof_pending",proofs:[]});
    },allowed);
  });

  it("human proof creates one operator hold after Review and survives repeated reports and switch-off",async()=>{
    const {reportHumanSubmission}=await import("@/server/services/aiApplyHumanProof");
    await withStaffReview("934501",async({ticket,requestId,prepare,report})=>{
      const send=()=>reportHumanSubmission(ticket,actor,report);
      await expect(send()).rejects.toMatchObject({status:409});
      await prepare();
      const results=await visualRace(send);
      expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(2);
      expect(await send()).toEqual({state:"proof_pending"});
      expect(await matchesHandoff(ticket,"proof_pending")).toBe(true);
      expect(await matchesHandoff(ticket,"review_ready")).toBe(false);
      const sql=db.client!;
      await expect(sql.query("UPDATE browser_worker_queue_jobs SET lease_expires_at=now() WHERE id=$1",[requestId]))
        .rejects.toThrow(/immutable/);
      expect((await readHandoff(ticket)).handoff).toMatchObject({stage:"proof_pending",packetHeld:true,owner:"Fixture staff"});
      vi.stubEnv("AI_APPLY_HUMAN_PROOF_V1","false");
      await expect(send()).rejects.toMatchObject({status:404});
      const state=await sql.query(`SELECT a.application_stage,a.applied_at,a.ae_applied_at,ai_apply_packet_held(a.id) AS held,
        (SELECT count(*)::int FROM ai_apply_manual_packets WHERE application_id=a.id AND review_request_id=$2 AND review_attempt=1) AS tasks,
        (SELECT count(*)::int FROM browser_worker_queue_routing_events WHERE application_id=a.id AND reason='manual_takeover') AS records,
        (SELECT count(*)::int FROM browser_worker_submission_attempts WHERE application_id=a.id) AS attempts,
        (SELECT count(*)::int FROM browser_worker_queue_jobs WHERE application_id=a.id) AS jobs FROM applications a WHERE a.id=$1`,[ticket,requestId]);
      expect(state.rows).toEqual([{application_stage:"ready_for_application",applied_at:null,ae_applied_at:null,
        held:true,tasks:1,records:1,attempts:0,jobs:1}]);
      await expect(routeAiApplyTicket(ticket,actor,randomUUID())).rejects.toMatchObject({status:409});
      const {rows:[original]}=await sql.query("SELECT job_url,candidate_id FROM browser_worker_queue_jobs WHERE id=$1",[requestId]);
      await withGuardedRoutes(async({add})=>{
        const requisition=original.job_url.split("_").at(-1);
        const duplicate=await add("https://www.linkedin.com/jobs/view/934504/",original.candidate_id,original.job_url,requisition);
        const independent=await add("https://www.linkedin.com/jobs/view/934505/",undefined,original.job_url,requisition);
        const holds=await sql.query("SELECT ai_apply_packet_held($1) AS duplicate,ai_apply_packet_held($2) AS independent",
          [duplicate.ticket,independent.ticket]);
        expect(holds.rows).toEqual([{duplicate:true,independent:false}]);
        expect((await routeAiApplyTicket(duplicate.ticket,actor,randomUUID(),duplicate.pc)).requestId).toBeNull();
      });
      await expect(sql.query(`INSERT INTO browser_worker_submission_attempts(request_id,application_id,provider,
        receipt_public_key,facts_digest,expires_at) VALUES($1,$2,'legacy','none',repeat('b',64),now()+interval '5 minutes')`,
        [requestId,ticket])).rejects.toThrow(/proof pending/i);
    });
  });

  it("human proof accepts a late staff report for the exact expired Review without reopening it",async()=>{
    const {reportHumanSubmission}=await import("@/server/services/aiApplyHumanProof");
    await withStaffReview("934503",async({ticket,requestId,report})=>{
      await db.client!.query(`UPDATE browser_worker_queue_jobs SET status='prepared',completed_at=now()-interval '2 minutes',
        lease_expires_at=now()-interval '1 minute',result='{"status":"prepared","reason":"final_review_ready","manualReview":true}',
        result_hash=repeat('e',64) WHERE id=$1`,[requestId]);
      expect((await readHandoff(ticket)).handoff.stage).toBe("staff_review");
      expect(await reportHumanSubmission(ticket,actor,report)).toEqual({state:"proof_pending"});
      expect((await readHandoff(ticket)).handoff).toMatchObject({stage:"proof_pending",packetHeld:true});
      expect(await matchesHandoff(ticket,"proof_pending")).toBe(true);
    });
  });

  it("human proof refuses an unsupported report or mismatched candidate, posting, operator and attempt",async()=>{
    const {reportHumanSubmission}=await import("@/server/services/aiApplyHumanProof");
    await withStaffReview("934502",async({ticket,report,prepare})=>{
      await prepare();
      for(const patch of [{action:"thank_you"},{action:"apply"},{banner:"Submitted"},{attempt:0},{attempt:"1"}]){
        await expect(reportHumanSubmission(ticket,actor,{...report,...patch})).rejects.toMatchObject({status:400});
      }
      for(const patch of [{requestId:randomUUID()},{candidateId:randomUUID()},{jobId:randomUUID()},{attempt:2}]){
        await expect(reportHumanSubmission(ticket,actor,{...report,...patch})).rejects.toMatchObject({status:409});
      }
      const other=randomUUID();
      await db.client!.query("INSERT INTO profiles(user_id,role,is_active) VALUES($1,'application_engineer',true)",[other]);
      await expect(reportHumanSubmission(ticket,other,report)).rejects.toMatchObject({status:409});
      expect(await matchesHandoff(ticket,"review_ready")).toBe(true);
      expect((await db.client!.query("SELECT ai_apply_packet_held($1) AS held",[ticket])).rows).toEqual([{held:false}]);
    });
  });

  async function withControls(run:(manage:typeof import("@/server/services/visualControls").manageVisual,admin:string)=>Promise<void>){
    const prev=process.env.AI_APPLY_VISUAL_CONTROLS_V1,admin=randomUUID();
    const {manageVisual}=await import("@/server/services/visualControls");
    vi.stubEnv("AI_APPLY_VISUAL_CONTROLS_V1","true");
    try {
      await db.client!.query("INSERT INTO profiles(user_id,role,is_active) VALUES($1,'admin',true)",[admin]);
      await run(manageVisual,admin);
    } finally {
      vi.stubEnv("AI_APPLY_VISUAL_CONTROLS_V1",prev);
      // Each synthetic scenario starts without operator overrides.
      await db.client!.query("DELETE FROM ai_apply_visual_stops; DELETE FROM ai_apply_visual_limits");
    }
  }

  it("operator controls cancel a pending decision selectively and prevent global restart on clearance",async()=>{
    await withControls(async(manage,admin)=>withVisualCases(934400,2,async([a,b])=>{
      const input=visualInput(22110);
      const {reservation}=await a.post("reserve",input);
      const one={action:"stop",scope:"policy",target:a.policy};
      await expect(manage(randomUUID(),one)).rejects.toMatchObject({status:403});
      await expect(manage(actor,{...one,note:"any"})).rejects.toMatchObject({status:400});
      await expect(manage(actor,{...one,target:randomUUID()})).rejects.toMatchObject({status:409});
      const race=await visualRace(()=>manage(actor,one));
      expect(race.filter(r=>r.status==="fulfilled")).toHaveLength(1);
      await expect(a.post("reserve",input)).rejects.toMatchObject({status:409});
      await expect(a.post("authorize",{...input,reservation,action:"wait"})).rejects.toMatchObject({status:409});
      expect(await a.post("outcome",{reservation,...resultInput,outcome:"paused"})).toEqual({recorded:true});
      expect(await withQueueLease(a.request,a.requestId,async()=>true,"facts")).toBe(true);
      await expect(b.post("reserve",input)).rejects.toMatchObject({status:409});
      const otherInput=visualInput(22112);
      const other=await b.post("reserve",otherInput);
      const stop=await manage(actor,{action:"stop",scope:"all",target:"global"});
      expect(stop.revoked).toBeGreaterThanOrEqual(1);
      await expect(b.post("authorize",{...otherInput,reservation:other.reservation,action:"wait"})).rejects.toMatchObject({status:409});
      const regrant=()=>db.client!.query(`INSERT INTO ai_apply_visual_policies(access_id,worker_id,playbook_id,
        version,mode,handler,model_revision,hourly_cap,approved_by,expires_at)
        SELECT access_id,worker_id,playbook_id,version+1,mode,handler,model_revision,hourly_cap,approved_by,expires_at
        FROM ai_apply_visual_policies WHERE id=$1`,[b.policy]);
      await expect(regrant()).rejects.toThrow(/stopped/i);
      const clear={action:"clear",id:stop.id};
      await expect(manage(actor,clear)).rejects.toMatchObject({status:403});
      await db.client!.query("UPDATE profiles SET role_variant='co_manager' WHERE user_id=$1",[admin]);
      await expect(manage(admin,clear)).rejects.toMatchObject({status:403});
      await db.client!.query("UPDATE profiles SET role_variant=NULL WHERE user_id=$1",[admin]);
      await manage(admin,clear);
      await expect(manage(admin,clear)).rejects.toMatchObject({status:409});
      await regrant();
      await expect(b.post("reserve",otherInput)).rejects.toMatchObject({status:409});
      expect(await b.post("outcome",{reservation:other.reservation,...resultInput,outcome:"paused"})).toEqual({recorded:true});
    }));
  });

  it.each(["portal","profile","handler","model"] as const)("operator controls stop the %s and preserve an uncertain action hold",async scope=>{
    const targets={portal:"workday",handler:"workday_menu_v1",profile:"",model:"synthetic-v1"};
    await withControls(async(manage)=>withVisualLease(String(934410+Object.keys(targets).indexOf(scope)),"recover",async a=>{
      const input=visualInput(22120+Object.keys(targets).indexOf(scope));
      const {reservation}=await a.post("reserve",input);
      await a.post("authorize",{...input,reservation,action:"reopen"});
      const profile=(await db.client!.query("SELECT portal_profile_id FROM browser_worker_queue_jobs WHERE id=$1",[a.requestId])).rows[0].portal_profile_id;
      expect((await manage(actor,{action:"stop",scope,target:targets[scope]||profile})).revoked).toBeGreaterThanOrEqual(1);
      expect(await a.post("outcome",{reservation,...resultInput,outcome:"uncertain"})).toEqual({recorded:true});
      await expect(withQueueLease(a.request,a.requestId,async()=>true,"facts")).rejects.toMatchObject({status:409});
    }));
  });

  it("operator controls fail closed on incomplete migration without blocking normal preparation",async()=>{
    await withVisualLease("934430","shadow",async a=>{
      const client=db.client!;
      await client.query("ALTER TABLE ai_apply_visual_limits RENAME TO held_visual_limits");
      try{
        await expect(a.post("reserve",visualInput(22150))).rejects.toMatchObject({status:409});
        expect(await withQueueLease(a.request,a.requestId,async()=>true,"facts")).toBe(true);
      }finally{
        await client.query("ALTER TABLE held_visual_limits RENAME TO ai_apply_visual_limits");
      }
    });
  });

  it("operator control snapshot separates policy versions, usage, worker compatibility and verified evidence without credentials",async()=>{
    const {visualControlStatus}=await import("@/server/services/visualControlStatus");
    await withControls(async manage=>withVisualCases(934470,2,async([a,b])=>{
      const report=await a.stop(22371);
      await report();
      const reservation=(await b.post("reserve",visualInput(22372))).reservation;
      await manage(actor,{action:"lower",portal:"workday",cap:16});
      await manage(actor,{action:"stop",scope:"policy",target:b.policy});
      await b.post("outcome",{reservation,...resultInput,outcome:"paused"});
      const view=await visualControlStatus();
      expect(view.stops).toEqual([expect.objectContaining({scope:"policy",target:b.policy})]);
      expect(view.ceiling).toBe("inspect");
      expect(view.portals.find(p=>p.portal==="workday")).toMatchObject({cap:16,used:expect.any(Number)});
      let policies=view.policies,cursor=view.next;
      while(cursor){
        const more=await visualControlStatus(cursor);
        policies=policies.concat(more.policies);cursor=more.next;
      }
      expect(new Set(policies.map(p=>p.id)).size).toBe(policies.length);
      const current=policies.find(p=>p.id===a.policy);
      expect(current).toMatchObject({profile:a.profile,handler:"workday_menu_v1",model:"synthetic-v1",portal:"workday",
        playbook:1,worker:"Fixture PC",compatible:true,mode:"recover",version:1,cap:16,revoked:false,approvalCurrent:true,
        calls:1,aborted:0,noProgress:1,completed:1,verified:0,holds:0,pending:0,costMicros:0,source:"synthetic_sandbox"});
      expect(policies.find(p=>p.id===b.policy)).toMatchObject({revoked:true,approvalCurrent:false,calls:1,aborted:1,verified:0});
      for(const privateValue of [a.ticket,a.owner,a.requestId,a.request.headers.get("authorization"),
        a.request.headers.get("x-browser-worker-lease"),"credential","application_id","step_fingerprints","job_url"]){
        expect(JSON.stringify(policies)).not.toContain(privateValue);
      }
      await db.client!.query("UPDATE browser_worker_queue_workers SET max_ai_apply_concurrent_jobs=2 WHERE id=$1",[a.worker]);
      let status=await visualControlStatus();
      while(!status.policies.some(p=>p.id===a.policy)&&status.next)status=await visualControlStatus(status.next);
      expect(status.policies.find(p=>p.id===a.policy)?.compatible).toBe(false);
    }));
  });

  it("operator controls lower the portal cap across workers and stay effective without the UI",async()=>{
    await withControls(async manage=>withVisualCases(934420,2,async([a,b])=>{
      const {reservation}=await a.post("reserve",visualInput(22113));
      const lower={action:"lower",portal:"workday",cap:1};
      await expect(manage(actor,{...lower,cap:0})).rejects.toMatchObject({status:400});
      await manage(actor,lower);
      await expect(manage(actor,{...lower,cap:2})).rejects.toMatchObject({status:409});
      await expect(manage(actor,lower)).rejects.toMatchObject({status:409});
      vi.stubEnv("AI_APPLY_VISUAL_CONTROLS_V1","false");
      await expect(manage(actor,{action:"stop",scope:"all",target:"global"})).rejects.toMatchObject({status:404});
      await expect(b.post("reserve",visualInput(22114))).rejects.toMatchObject({status:409});
      expect(await a.post("outcome",{reservation,...resultInput,outcome:"paused"})).toEqual({recorded:true});
    }));
  });

  type CaseLease={
    post:(op:string,patch:object)=>Promise<Record<string,unknown>>;
    ticket:string;requestId:string;worker:string;profile:string;book:string;owner:string;route:string;policy:string;request:Request;
    claim:(extra?:object)=>ReturnType<typeof claimBrowserQueueJob>;
    stop:(key:number,control?:number,step?:number)=>Promise<(outcome?:string)=>Promise<Record<string,unknown>>>;
  };
  async function withVisualCases(start:number,count:number,run:(leases:CaseLease[])=>Promise<void>){
    const original=process.env.AI_APPLY_VISUAL_CASES_V1;
    const fixtures:Awaited<ReturnType<typeof visualFixture>>[]=[];
    try{
      await withGuardedRoutes(async({add})=>{
        vi.stubEnv("AI_APPLY_VISUAL_CASES_V1","true");
        const {handleVisualRound}=await import("@/server/services/visualRounds");
        const leases:CaseLease[]=[];
        for(let i=0;i<count;i++){
          const f=await visualFixture("https://www.linkedin.com/jobs/view/"+(start+i)+"/",60,fixtures[0]);
          fixtures.push(f);
          await f.setup(add);
          const lease=(await f.claim())!;
          const grant=lease.visualRecovery!.id;
          const request=new Request("http://127.0.0.1/",{headers:{...f.auth,"x-browser-worker-lease":lease.leaseToken}});
          const post=(op:string,patch:object)=>handleVisualRound(request,lease.requestId,op,{grant,...patch});
          leases.push({ticket:f.item.ticket,requestId:lease.requestId,worker:f.item.pc,profile:f.profile,book:f.book,
            owner:f.item.owner,route:f.item.route,policy:f.policy,request,claim:f.claim,post,
            stop:async(key,control=991,step=0)=>{
              const input={...visualInput(key),target:visualInput(control).target,generation:step};
              const {reservation}=await post("reserve",input);
              await post("authorize",{...input,reservation,action:"wait"});
              return (outcome="no_progress")=>post("outcome",{reservation,...resultInput,outcome});
            }});
        }
        await run(leases);
      });
    } finally {
      for(const f of fixtures.reverse())await f.cleanup();
      vi.stubEnv("AI_APPLY_VISUAL_CASES_V1",original);
    }
  }

  async function reviewedCase(a:CaseLease){
    const client=db.client!;
    const version=randomUUID();
    await client.query(`INSERT INTO portal_playbook_versions(id,profile_id,version,status,behaviors,step_form_fingerprints,
        capture_id,change_summary,created_by,approved_by,approved_at)
        SELECT $2,profile_id,2,'approved',behaviors,step_form_fingerprints,capture_id,'reviewed menu repair',
          created_by,approved_by,now() FROM portal_playbook_versions WHERE id=$1`,[a.book,version]);
    await client.query("UPDATE portal_profiles SET active_playbook_version=2 WHERE id=$1",[a.profile]);
    const id=(await client.query(`UPDATE portal_discovery_cases SET linked_playbook_version=2
      WHERE profile_id=$1 AND evidence->>'reasonCode'='visual_technical_stop' RETURNING id`,[a.profile])).rows[0].id;
    return {id,version};
  }

  async function stopCase(a:CaseLease,i:number,reason="unsupported_portal_step"){
    await (await a.stop(i))();
    if(reason)await recordBrowserQueueResult(a.request,a.requestId,{status:"needs_human",reason,
      ...(reason==="missing_required_answers"?{missingQuestions:["Private fixture question"]}:{})});
  }

  async function withCaseRelease(seed:number,count:number,run:(items:CaseLease[],id:string,version:string)=>Promise<void>){
    const old=process.env.AI_APPLY_QUESTION_GROUPS_V1,release=process.env.AI_APPLY_CASE_RELEASE_V1;
    try{
      vi.stubEnv("AI_APPLY_QUESTION_GROUPS_V1","true");
      vi.stubEnv("AI_APPLY_CASE_RELEASE_V1","true");
      await withVisualCases(seed,count,async items=>{
        for(const [i,item] of items.entries())await stopCase(item,seed+i);
        const {id,version}=await reviewedCase(items[0]);
        await run(items,id,version);
      });
    }finally{
      vi.stubEnv("AI_APPLY_CASE_RELEASE_V1",release);
      vi.stubEnv("AI_APPLY_QUESTION_GROUPS_V1",old);
    }
  }

  it("visual case release admits one reviewed ticket once and pins every protected read to the approved version",async()=>{
    const {previewVisualCase}=await import("@/server/services/visualCasePreview");
    const {releaseVisualCase}=await import("@/server/services/aiApplyRoutingService");
    const client=db.client!;
    await withCaseRelease(934311,2,async([a,b],id,version)=>{
      const preview=await previewVisualCase(id,actor);
      const revision=(item:CaseLease)=>preview.items.find(r=>r.applicationId===item.ticket)!.revision!;
      const release=(item:CaseLease)=>releaseVisualCase(id,item.ticket,actor,revision(item));
      const results=await visualRace(()=>release(a));
      if(results.every(r=>r.status==="rejected"))throw (results[0] as PromiseRejectedResult).reason;
      expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
      const rows=await client.query(`SELECT id,status,worker_id,profile_version,portal_playbook_id,portal_playbook_version,
        portal_playbook_required,ai_answer_evidence IS NOT NULL AS pinned FROM browser_worker_queue_jobs
        WHERE application_id=$1 AND id<>$2`,[a.ticket,a.requestId]);
      expect(rows.rows).toMatchObject([{status:"queued",worker_id:a.worker,profile_version:"synthetic",
        portal_playbook_id:version,portal_playbook_version:2,portal_playbook_required:true,pinned:true}]);
      const fresh=rows.rows[0].id;
      const events=await client.query("SELECT * FROM portal_discovery_case_events WHERE event_type='retry_requested' AND case_id=$1",[id]);
      expect(events.rows).toMatchObject([{actor_id:actor,details:{requestId:fresh,applicationId:a.ticket,version:2}}]);
      await expect(release(b)).rejects.toMatchObject({status:409});
      expect((await client.query("SELECT id FROM browser_worker_queue_jobs WHERE application_id=$1",[b.ticket])).rowCount).toBe(1);
      expect(await a.claim({profiles:[{candidateId:a.owner,profileRef:a.owner,profileVersion:"other"}]})).toBeNull();
      expect(await a.claim({portalPlaybookSupport:undefined})).toBeNull();
      vi.stubEnv("AI_APPLY_CASE_RELEASE_V1","false");
      expect(await a.claim()).toBeNull();
      vi.stubEnv("AI_APPLY_CASE_RELEASE_V1","true");
      const lease=await a.claim();
      expect(lease).toMatchObject({requestId:fresh,playbookRequired:true,manifest:{applicationId:a.ticket}});
      expect(lease).not.toHaveProperty("visualRecovery");
      const headers=new Headers(a.request.headers);
      headers.set("x-browser-worker-lease",lease!.leaseToken);
      const request=new Request("http://127.0.0.1/",{headers});
      expect(await withQueueLease(request,fresh,async()=>true,"facts")).toBe(true);
      vi.stubEnv("AI_APPLY_CASE_RELEASE_V1","false");
      await expect(withQueueLease(request,fresh,async()=>true,"facts")).rejects.toMatchObject({status:409});
      vi.stubEnv("AI_APPLY_CASE_RELEASE_V1","true");
      await client.query("UPDATE portal_step_fingerprint_captures SET status='rejected' WHERE id=(SELECT capture_id FROM portal_playbook_versions WHERE id=$1)",[version]);
      await expect(withQueueLease(request,fresh,async()=>true,"facts")).rejects.toMatchObject({status:409});
      await client.query("UPDATE portal_step_fingerprint_captures SET status='approved' WHERE id=(SELECT capture_id FROM portal_playbook_versions WHERE id=$1)",[version]);
      await client.query("UPDATE portal_profiles SET active_playbook_version=1 WHERE id=$1",[a.profile]);
      await expect(withQueueLease(request,fresh,async()=>true,"facts")).rejects.toMatchObject({status:409});
    });
  });

  it("visual case release refuses a stale preview, a revoked capture and disabled release without touching either queue",async()=>{
    const {previewVisualCase}=await import("@/server/services/visualCasePreview");
    const {releaseVisualCase}=await import("@/server/services/aiApplyRoutingService");
    const client=db.client!;
    await withCaseRelease(934316,1,async([a],id,version)=>{
      const revision=(await previewVisualCase(id,actor)).items[0].revision!;
      const release=()=>releaseVisualCase(id,a.ticket,actor,revision);
      vi.stubEnv("AI_APPLY_CASE_RELEASE_V1",undefined);
      await expect(release()).rejects.toMatchObject({status:404});
      vi.stubEnv("AI_APPLY_CASE_RELEASE_V1","true");
      await expect(releaseVisualCase(id,a.ticket,actor,"b".repeat(64))).rejects.toMatchObject({status:409});
      await client.query("UPDATE candidates SET name='Different fixture name' WHERE id=$1",[a.owner]);
      await expect(release()).rejects.toMatchObject({status:409});
      const refreshed=(await previewVisualCase(id,actor)).items[0].revision!;
      await client.query("UPDATE portal_step_fingerprint_captures SET status='rejected' WHERE id=(SELECT capture_id FROM portal_playbook_versions WHERE id=$1)",[version]);
      await expect(releaseVisualCase(id,a.ticket,actor,refreshed)).rejects.toMatchObject({status:409});
      expect((await client.query("SELECT status FROM browser_worker_queue_jobs WHERE application_id=$1",[a.ticket])).rows).toEqual([{status:"needs_human"}]);
      expect((await client.query("SELECT * FROM portal_discovery_case_events WHERE case_id=$1 AND event_type='retry_requested'",[id])).rowCount).toBe(0);
      expect((await client.query("SELECT * FROM browser_worker_queue_handoffs WHERE application_id=$1",[a.ticket])).rowCount).toBe(0);
    });
  });

  it("visual retry preview lists distinct dispositions and never claims, updates or returns candidate evidence",async()=>{
    const {previewVisualCase}=await import("@/server/services/visualCasePreview");
    const client=db.client!;
    const old=process.env.AI_APPLY_QUESTION_GROUPS_V1;
    try{
      vi.stubEnv("AI_APPLY_QUESTION_GROUPS_V1","true");
      await withVisualCases(934200,3,async([a,b,c])=>{
        await stopCase(a,2110);
        await stopCase(b,2111,"");
        await stopCase(c,2112,"missing_required_answers");
        const {id,version}=await reviewedCase(a);
        const view=()=>previewVisualCase(id,actor);
        const summary=await view();
        expect(summary.items).toHaveLength(3);
        expect(summary.items).toContainEqual({applicationId:a.ticket,reason:null,version:2,revision:expect.stringMatching(/^[a-f0-9]{64}$/)});
        expect(summary.items).toContainEqual({applicationId:b.ticket,reason:"active",version:2,revision:null});
        expect(summary.items).toContainEqual({applicationId:c.ticket,reason:"human_decision",version:2,revision:null});
        for(const secret of [a.owner,b.owner,c.owner,a.worker,a.policy,a.requestId,"private","fixture","profile_version","credential","https:"])
          expect(JSON.stringify(summary).toLowerCase()).not.toContain(secret);
        expect(await view()).toEqual(summary);
        expect((await client.query("SELECT status FROM browser_worker_queue_jobs WHERE application_id=$1",[a.ticket])).rows)
          .toEqual([{status:"needs_human"}]);
        await client.query("UPDATE portal_playbook_versions SET approved_by=created_by WHERE id=$1",[version]);
        expect((await view()).items.find(r=>r.applicationId===a.ticket)?.reason).toBe("version_unavailable");
        await client.query("UPDATE portal_playbook_versions SET approved_by=$2 WHERE id=$1",[version,actor]);
        await client.query("UPDATE browser_worker_queue_workers SET last_seen_at=now()-interval '1 day' WHERE id=$1",[a.worker]);
        expect((await view()).items.find(r=>r.applicationId===a.ticket)?.reason).toBe("worker_unavailable");
        await client.query("UPDATE browser_worker_queue_workers SET last_seen_at=now() WHERE id=$1",[a.worker]);
        await client.query("UPDATE job_application_routes SET route_version=route_version+1 WHERE id=$1",[a.route]);
        expect((await view()).items.find(r=>r.applicationId===a.ticket)?.reason).toBe("route_changed");
        await expect(previewVisualCase(id,randomUUID())).rejects.toMatchObject({status:404});
      });
    }finally{vi.stubEnv("AI_APPLY_QUESTION_GROUPS_V1",old);}
  });

  it("visual retry preview refuses a worker expiry and closed case, and requires a fresh approval snapshot",async()=>{
    const {previewVisualCase}=await import("@/server/services/visualCasePreview");
    const previous=process.env.AI_APPLY_QUESTION_GROUPS_V1;
    const client=db.client!;
    try{
      vi.stubEnv("AI_APPLY_QUESTION_GROUPS_V1","true");
      await withVisualCases(934230,2,async([a,b])=>{
        await stopCase(a,2141,"worker_lease_expired");await stopCase(b,2142);
        const {id}=await reviewedCase(a);
        const view=()=>previewVisualCase(id,actor);
        const first=await view();
        expect(first.items.find(r=>r.applicationId===a.ticket)?.reason).toBe("expired");
        const eligible=first.items.find(r=>r.applicationId===b.ticket)!;
        expect(eligible.reason).toBeNull();
        expect((await previewVisualCase(id,actor,first.items[0].applicationId)).items).toEqual([first.items[1]]);
        await client.query("UPDATE candidates SET name='New fixture name' WHERE id=$1",[b.owner]);
        expect((await view()).items.find(r=>r.applicationId===b.ticket)?.revision).not.toBe(eligible.revision);
        await client.query("UPDATE portal_discovery_cases SET status='resolved',resolved_at=now() WHERE id=$1",[id]);
        expect((await view()).items.find(r=>r.applicationId===b.ticket)?.reason).toBe("case_unavailable");
      });
    }finally{vi.stubEnv("AI_APPLY_QUESTION_GROUPS_V1",previous);}
  });

  it("visual retry preview excludes submissions, uncertainty, manual ownership, stale documents and expired access",async()=>{
    const {previewVisualCase}=await import("@/server/services/visualCasePreview");
    const client=db.client!;
    const old=process.env.AI_APPLY_QUESTION_GROUPS_V1;
    try{
      vi.stubEnv("AI_APPLY_QUESTION_GROUPS_V1","true");
      await withVisualCases(934210,3,async([a,b,c])=>{
        await stopCase(a,2120);
        await stopCase(b,2121);
        const report=await c.stop(2122);
        await report("uncertain");
        const {id}=await reviewedCase(a);
        const reason=async(ticket:string)=>(await previewVisualCase(id,actor)).items.find(r=>r.applicationId===ticket)?.reason;
        expect(await reason(c.ticket)).toBe("uncertain");
        await client.query("UPDATE application_resume_exports SET content_sha256=repeat('c',64) WHERE application_id=$1",[a.ticket]);
        expect(await reason(a.ticket)).toBe("evidence_changed");
        await client.query("UPDATE ai_apply_portal_grants SET revoked_at=now() WHERE application_id=$1 AND revoked_at IS NULL",[b.ticket]);
        expect(await reason(b.ticket)).toBe("permission_expired");
        await client.query(`INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason)
          VALUES($1,$2,'fixture:hold','manual_takeover')`,[a.ticket,actor]);
        expect(await reason(a.ticket)).toBe("manual_hold");
        await client.query(`INSERT INTO browser_worker_submission_attempts(request_id,application_id,provider,receipt_public_key,facts_digest,expires_at)
          VALUES($1,$2,'fixture','fixture',repeat('a',64),now()+interval '1 hour')`,[b.requestId,b.ticket]);
        expect(await reason(b.ticket)).toBe("submission_hold");
        vi.stubEnv("AI_APPLY_VISUAL_CASES_V1","false");
        await expect(previewVisualCase(id,actor)).rejects.toMatchObject({status:404});
      });
    }finally{vi.stubEnv("AI_APPLY_QUESTION_GROUPS_V1",old);}
  });

  it("visual cases group matching technical failures across tickets and reopen once on recurrence",async()=>{
    await withVisualCases(934101,3,async([a,b,c])=>{
      const client=db.client!;
      const rows=async()=>(await client.query(`SELECT d.*,
        (SELECT count(*)::int FROM portal_discovery_case_occurrences x WHERE x.case_id=d.id) AS affected,
        (SELECT array_agg(e.event_type ORDER BY e.id) FROM portal_discovery_case_events e WHERE e.case_id=d.id) AS events
        FROM portal_discovery_cases d WHERE d.profile_id=$1 ORDER BY d.created_at`,[a.profile])).rows;
      const first=await a.stop(2010),second=await b.stop(2011);
      const results=await visualRace(i=>i?second():first());
      expect(results.every(v=>v.status==="fulfilled")).toBe(true);
      await first();
      const cases=await rows();
      expect(cases).toHaveLength(1);
      const incident=cases[0];
      expect(incident).toMatchObject({status:"open",affected:2,observed_control_fingerprint:visualInput(991).target,
        observed_form_fingerprint:"b".repeat(64),events:["created","visual_stop","visual_stop"],
        evidence:{handler:"workday_menu_v1",issue:"menu_stale",step:0}});
      for(const value of [a.ticket,a.owner,a.requestId,b.ticket,"synthetic","linkedin","tbwq_"])
        expect(JSON.stringify(incident.evidence)).not.toContain(value);
      await client.query("UPDATE portal_discovery_cases SET status='resolved',resolved_at=now(),linked_playbook_version=1 WHERE id=$1",[incident.id]);
      await second();
      expect((await rows())[0].status).toBe("resolved");
      const third=await c.stop(2012);
      await third();await third();
      expect((await rows())[0]).toMatchObject({status:"open",affected:3,linked_playbook_version:null,
        events:["created","visual_stop","visual_stop","reopened","visual_stop"]});
      const other=await c.stop(2013,992);
      await other();
      expect(await rows()).toHaveLength(2);
      await expect(other("verified")).rejects.toMatchObject({status:409});
      await expect(other("verified")).rejects.toMatchObject({status:409});
      expect((await rows())[1].events).toEqual(["created","visual_stop","visual_conflict"]);
    });
  });

  it("visual cases preserve terminal results through an absent migration and recover on an exact replay",async()=>{
    await withVisualCases(934120,1,async([a])=>{
      const client=db.client!,warn=vi.spyOn(console,"warn").mockImplementation(()=>{});
      const report=await a.stop(2030);
      await client.query("ALTER FUNCTION record_visual_case(uuid) RENAME TO held_case_journal");
      try{
        expect(await report()).toEqual({recorded:true});
        expect((await client.query("SELECT outcome FROM ai_apply_visual_rounds WHERE request_id=$1",[a.requestId])).rows)
          .toEqual([{outcome:"no_progress"}]);
        expect(warn).toHaveBeenCalledWith("Visual outcome saved. Portal case recording unavailable.");
      }finally{
        await client.query("ALTER FUNCTION held_case_journal(uuid) RENAME TO record_visual_case");
        warn.mockRestore();
      }
      await report();await report();
      expect((await client.query("SELECT id FROM portal_discovery_cases WHERE profile_id=$1",[a.profile])).rowCount).toBe(1);
    });
  });

  it("visual case recording stays off with either switch off and rejects unknown steps and successful checks",async()=>{
    await withVisualCases(934110,2,async([a,b])=>{
      const first=await a.stop(2020);
      vi.stubEnv("AI_APPLY_VISUAL_CASES_V1",undefined);
      await first();
      vi.stubEnv("AI_APPLY_VISUAL_CASES_V1","true");
      vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","false");
      await first();
      vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","true");
      await (await a.stop(2021,992))("verified");
      await (await b.stop(2022,993,100))();
      const readCases=()=>db.client!.query("SELECT status FROM portal_discovery_cases WHERE profile_id=$1",[a.profile]);
      expect((await readCases()).rowCount).toBe(0);
      const late=await b.stop(2023,994);
      expect(await late("uncertain")).toEqual({recorded:true});
      expect((await readCases()).rowCount).toBe(1);
    });
  });

  it("AP14 keeps the uncertain route hold when the earlier identity migration is replayed alone", async()=>{
    await withVisualLease("934591","recover",async({ticket,requestId,post,request})=>{
      const client=db.client!;
      const input=visualInput(28501);
      const {reservation}=await post("reserve",input);
      await post("authorize",{...input,reservation,action:"reopen"});
      const status=async()=>(await client.query("SELECT ai_apply_route_issue($1,$2) AS issue",[ticket,requestId])).rows[0].issue;
      expect(await status()).toBe("staff_handoff_changed");
      const prior = process.env.AI_APPLY_VISUAL_RECOVERY_V1;
      try {
        vi.stubEnv("AI_APPLY_VISUAL_RECOVERY_V1","false");
        await client.query(await readFile("sql/neon_fixes/204_ai_apply_route_identity.sql","utf8"));
        expect(await status()).toBe("staff_handoff_changed");
        await expect(withQueueLease(request,requestId,async()=>true,"facts")).rejects.toMatchObject({status:409});
        await expect(post("authorize",{...input,reservation,action:"reopen"})).rejects.toMatchObject({status:409});
        expect(await post("outcome",{reservation,...resultInput,outcome:"uncertain"})).toEqual({recorded:true});
        expect(await status()).toBe("staff_handoff_changed");
      } finally {
        vi.stubEnv("AI_APPLY_VISUAL_RECOVERY_V1",prior);
        await client.query(await readFile("sql/neon_fixes/211_ai_apply_visual_rounds.sql","utf8"));
      }
    });
  });

  it("visual authorization holds the grant, profile, playbook and capture until the transaction ends",async()=>{
    const {visualScopeSql,visualBindingSql,visualLiveSql,visualLocksSql}=
      await import("@/server/services/visualRecoveryService");
    await withVisualLease("934599","recover",async({grant,requestId})=>{
      const client=db.client!;
      const second=new Client({connectionString:url});
      await second.connect();
      try {
        await second.query(`SET search_path=`+schema);
        await client.query("BEGIN");
        try {
          const locked=await client.query(`SELECT g.id AS access,b.profile_id,b.id AS book,b.capture_id
            ${visualScopeSql} JOIN ai_apply_visual_grants v ${visualBindingSql}
            WHERE q.id=$1 AND v.id=$2 AND ${visualLiveSql} ${visualLocksSql}`,[requestId,grant]);
          expect(locked.rowCount).toBe(1);
          const row=locked.rows[0];
          for (const [table,id] of [["ai_apply_portal_grants",row.access],["portal_profiles",row.profile_id],
            ["portal_playbook_versions",row.book],["portal_step_fingerprint_captures",row.capture_id]]) {
            await expect(second.query("SELECT id FROM "+table+" WHERE id=$1 FOR UPDATE NOWAIT",[id]))
              .rejects.toMatchObject({code:"55P03"});
          }
        } finally {await client.query("ROLLBACK");}
      } finally {await second.end();}
    });
  });

  it("visual rounds reject altered reservation details and a final action",async()=>{
    await withVisualLease("934593","recover",async({post})=>{
      const input=visualInput(28503);
      const {reservation}=await post("reserve",input);
      const action={...input,reservation,action:"reopen"};
      for(const delta of [{target:"b".repeat(64)},{generation:4},{action:"submit"},{issue:"content_delayed"}])
        await expect(post("authorize",{...action,...delta})).rejects.toBeTruthy();
      expect(await post("outcome",{reservation,...resultInput,outcome:"paused"})).toEqual({recorded:true});
    });
  });

  // Explicitly opt in with a local PostgreSQL tool directory. Back up only the
  // randomly generated fixture schema, never an application database.
  const rehearsalTools = process.env.AI_APPLY_REHEARSAL_PG_BIN;
  if (rehearsalTools) it("AP14 restores an interrupted synthetic preparation to a fresh database", async()=>{
    const source = new URL(url!);
    if (!/^postgres(ql)?:$/.test(source.protocol) || source.hostname!=="127.0.0.1" ||
        !source.port || source.search || source.password || source.pathname!=="/postgres" ||
        !/^[a-z][a-z0-9_]{0,30}$/.test(source.username) || !/^routing_fixture_[a-f0-9]{32}$/.test(schema))
      throw Error("Expected disposable loopback database with a test role");
    const {isAbsolute}=await import("node:path");
    if (!isAbsolute(rehearsalTools)) throw Error("Expected absolute local tools path");
    const {execFileSync}=await import("node:child_process");
    const target="restore_fixture_"+randomUUID().replaceAll("-","");
    const pg=(name:"pg_dump"|"pg_restore",args:string[],input?:Buffer)=>execFileSync(
      join(rehearsalTools,name+(process.platform==="win32"?".exe":"")),
      ["-w","-h","127.0.0.1","-p",source.port,"-U",source.username,"--no-owner","--no-privileges",...args],
      {input,windowsHide:true,timeout:20000,maxBuffer:16*1024*1024,env:{NODE_ENV:"test",SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,
        TEMP:process.env.TEMP,TMP:process.env.TMP,PGCONNECT_TIMEOUT:"3"}});
    const keys=["AI_APPLY_SUBMISSION_ENABLED","AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED"];
    const previous=keys.map(k=>process.env[k]);
    for(const key of keys)vi.stubEnv(key,"false");
    try {
      await withVisualLease("934592","recover",async({ticket,requestId,post})=>{
        const input=visualInput(28502);
        const {reservation}=await post("reserve",input);
        await post("authorize",{...input,reservation,action:"reopen"});
        const client=db.client!;
        const inspect=async(c:Client)=>(await c.query(`SELECT ai_visual_uncertain($1) AS held,
          ai_apply_route_issue($1,$2) AS issue,
          (SELECT count(*)::int FROM ai_apply_visual_rounds WHERE request_id=$2 AND action='reopen' AND completed_at IS NULL) AS pending,
          (SELECT count(*)::int FROM browser_worker_submission_attempts WHERE application_id=$1) AS submissions,
          (SELECT applied_at IS NULL AND ae_applied_at IS NULL FROM applications WHERE id=$1) AS untouched`,
          [ticket,requestId])).rows[0];
        const before=await inspect(client);
        expect(before).toEqual({held:true,issue:"staff_handoff_changed",pending:1,submissions:0,untouched:true});
        const archive=pg("pg_dump",["-Fc","-n",schema,"-d","postgres"]);
        expect(archive.subarray(0,5).toString()).toBe("PGDMP");
        await client.query("CREATE DATABASE "+target+" TEMPLATE template0");
        try {
          pg("pg_restore",["--exit-on-error","--single-transaction","-d",target],archive);
          source.pathname="/"+target;
          const copy=new Client({connectionString:source.href});
          await copy.connect();
          try {
            await copy.query("SET search_path="+schema);
            expect(await inspect(copy)).toEqual(before);
            await expect(copy.query("UPDATE browser_worker_queue_jobs SET status='queued' WHERE id=$1",[requestId]))
              .rejects.toThrow(/Unresolved visual action/);
            expect(await inspect(copy)).toEqual(before);
          } finally { await copy.end(); }
        } finally {
          archive.fill(0);
          await client.query("DROP DATABASE "+target);
        }
        expect(await inspect(client)).toEqual(before);
      });
    } finally { keys.forEach((k,i)=>vi.stubEnv(k,previous[i])); }
  },90000);

  it.each(["changed","retired","replacement","withdrawn","changed together"] as const)("FF22 stops an active portal version on %s without redirecting it",async fault=>{
    const client=db.client!;
    const n=["changed","retired","replacement","withdrawn","changed together"].indexOf(fault);
    await withVisualLease(String(934600+n),"recover",async({requestId,request,post})=>{
      const original=async()=>(await client.query(`SELECT job_url,portal_playbook_id,portal_playbook_version,
        portal_profile_id,application_route_id,application_route_version FROM browser_worker_queue_jobs WHERE id=$1`,[requestId])).rows[0];
      const before=await original();
      expect(before.portal_playbook_version).toBe(1);
      const input=visualInput(28510+n);
      const {reservation}=await post("reserve",input);
      if(fault==="changed"||fault==="changed together")await client.query("UPDATE portal_playbook_versions SET step_form_fingerprints=$2 WHERE id=$1",[before.portal_playbook_id,["c".repeat(64)]]);
      if(fault==="withdrawn"||fault==="changed together"){
        await client.query(`UPDATE portal_step_fingerprint_captures SET
          status=CASE WHEN $2 THEN 'rejected' ELSE status END,
          step_form_fingerprints=CASE WHEN $2 THEN step_form_fingerprints ELSE $3 END
          WHERE id=(SELECT capture_id FROM portal_playbook_versions WHERE id=$1)`,
          [before.portal_playbook_id,fault==="withdrawn",["c".repeat(64)]]);
      }
      if(fault==="retired")await client.query("UPDATE portal_playbook_versions SET status='retired' WHERE id=$1",[before.portal_playbook_id]);
      if(fault==="replacement"){
        await client.query(`INSERT INTO portal_playbook_versions(id,profile_id,version,status,behaviors,step_form_fingerprints,
          capture_id,change_summary,created_by,approved_by,approved_at)
          SELECT $2,profile_id,2,'approved',behaviors,step_form_fingerprints,capture_id,'reviewed replacement',
            created_by,approved_by,now() FROM portal_playbook_versions WHERE id=$1`,[before.portal_playbook_id,randomUUID()]);
        await client.query("UPDATE portal_profiles SET active_playbook_version=2 WHERE id=$1",[before.portal_profile_id]);
      }
      await expect(post("authorize",{...input,reservation,action:"reopen"})).rejects.toMatchObject({status:409});
      const effect=vi.fn(async()=>true);
      await expect(withQueueLease(request,requestId,effect,"upload")).rejects.toMatchObject({status:409});
      expect(effect).not.toHaveBeenCalled();
      expect(await post("outcome",{reservation,...resultInput,outcome:"stale"})).toEqual({recorded:true});
      expect(await original()).toEqual(before);
    });
  });

  it.skipIf(!process.env.AI_APPLY_WORKER_TEST_ROOT)("AP16 compares 70 origins without adding a single route or changing a claim",async()=>{
    const {compareRegistryPage}=await import("@/server/services/portalRegistryComparison");
    const {compareWorkerRegistry}=createRequire(join(process.env.AI_APPLY_WORKER_TEST_ROOT!,"package.json"))("./dist/applications/registry-comparison");
    const client=db.client!,prior=process.env.AI_APPLY_PORTAL_PLAYBOOKS_ENABLED;
    const proposal={registryPreparationSupport:1,atsPreparationOnly:true,operations:["prepare"],families:["workday"]};
    const tickets:string[]=[],origins:string[]=[],profiles:string[]=[],books:string[]=[];
    const pins=new Map<string,unknown>();
    const compare=(scope:{jobUrl:string})=>{
      const previous=pins.get(scope.jobUrl)??scope;
      pins.set(scope.jobUrl,scope);
      return compareWorkerRegistry(proposal,previous,scope).match;
    };
    const count=async()=>(await client.query("SELECT count(*) AS n FROM browser_worker_queue_jobs")).rows[0].n;
    const before=await count();
    try {
      vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","true");
      await withGuardedRoutes(async({add})=>{
        const author=randomUUID();
        await client.query("INSERT INTO profiles(user_id,role,is_active) VALUES($1,'admin',true)",[author]);
        for(let i=0;i<70;i++){
          const origin="https://acme.wd"+(130+i)+".myworkdayjobs.com",req="JR"+(991010+i);
          const item=await add("https://www.linkedin.com/jobs/view/"+(993810+i)+"/",randomUUID(),
            origin+"/en-US/acme/job/Seattle/Engineer_"+req,req);
          const profile=randomUUID(),book=randomUUID(),cap=randomUUID();
          tickets.push(item.ticket);origins.push(origin);profiles.push(profile);books.push(book);
          await client.query(`INSERT INTO portal_profiles(id,profile_key,origin,route_prefix,status)
            VALUES($1,$2,$3,'/en-US/acme','pending')`,[profile,'compare_'+i,origin]);
          await client.query(`INSERT INTO portal_step_fingerprint_captures(id,capture_key,source,origin,route_prefix,
            worker_version,step_form_fingerprints,status,submitted_by,reviewed_by,reviewed_at)
            VALUES($1,$2,'synthetic_sandbox',$3,'/en-US/acme','test',$4,'approved',$5,$6,now())`,
            [cap,"compare-"+profile,origin,["b".repeat(64)],author,actor]);
          await client.query(`INSERT INTO portal_playbook_versions(id,profile_id,version,status,behaviors,step_form_fingerprints,
            capture_id,change_summary,created_by,approved_by,approved_at)
            VALUES($1,$2,1,'approved',ARRAY['workday_apply_v1'],$3,$4,'compare',$5,$6,now())`,
            [book,profile,["b".repeat(64)],cap,author,actor]);
          await client.query("UPDATE portal_profiles SET status='approved',active_playbook_version=1 WHERE id=$1",[profile]);
        }
        vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES",JSON.stringify(origins.slice(0,64).map(origin=>({portal:"workday",origin}))));
        const page=(after=0,version:number|undefined=1)=>compareRegistryPage({tickets,after,size:23,workerVersion:version,
          ceiling:["workday"],compare});
        const parts=[await page(0),await page(23),await page(46),await page(69)];
        expect(parts.map(p=>p.next)).toEqual([23,46,69,null]);
        const rows=parts.flatMap(p=>p.results);
        expect(rows.filter(r=>r.result==="aligned")).toHaveLength(64);
        expect(rows.filter(r=>r.result==="outside_static")).toHaveLength(6);
        expect(rows.every(r=>!r.dispatch)).toBe(true);
        expect(pins.size).toBe(70);
        expect(JSON.stringify(rows)).not.toContain("https:");
        expect((await page(0,0)).results.every(r=>r.result==="legacy")).toBe(true);
        await client.query("UPDATE ai_apply_portal_grants SET revoked_at=now() WHERE application_id=$1",[tickets[0]]);
        await client.query("UPDATE portal_playbook_versions SET status='retired' WHERE id=$1",[books[1]]);
        await client.query("UPDATE portal_profiles SET route_prefix='/en-US/ac' WHERE id=$1",[profiles[2]]);
        const staleKey=origins[3]+"/en-US/acme/job/Seattle/Engineer_JR991013";
        pins.set(staleKey,{playbookVersion:99});
        expect((await page()).results.slice(0,4).map(r=>r.result)).toEqual(["denied","denied","denied","mismatch"]);
        await client.query("ALTER TABLE portal_profiles RENAME TO disconnected_registry");
        try {
          const offline=await compareRegistryPage({tickets:[tickets[5]],after:0,size:1,workerVersion:1,ceiling:["workday"],compare});
          expect(offline.results).toEqual([{result:"unavailable",staticMatch:true,dispatch:false}]);
        } finally { await client.query("ALTER TABLE disconnected_registry RENAME TO portal_profiles"); }
        expect(await count()).toBe(before);
      });
    } finally {vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED",prior);}
  },120000);

  it.each([
    ["linkedin","https://www.linkedin.com/jobs/view/929980/"],
    ["indeed","https://uk.indeed.co.uk/viewjob?jk=1122334455667799"],
    ["glassdoor","https://www.glassdoor.co.uk/job-listing/engineer.htm?jl=339900127"],
  ])("AP20 keeps native %s with the assigned operator without a board connector",async(platform,source)=>{
    const {readManualPacket,changeManualPacket}=await import("@/server/services/aiApplyManualPacket");
    const {portalPermission}=await import("@/server/services/portalPermission");
    const client=db.client!,staff={id:actor,manager:false};
    const packets=process.env.AI_APPLY_MANUAL_PACKETS,observations=process.env.JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED;
    vi.stubEnv("AI_APPLY_MANUAL_PACKETS","true");
    vi.stubEnv("JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED","true");
    try{
      await withGuardedRoutes(async({add})=>{
        const a=await add(source);
        const observe=async()=>{
          const id=randomUUID();
          await client.query(`INSERT INTO job_application_route_observations(id,job_id,route_id,posting_key,idempotency_key,
            request_digest,route_kind,candidate_destination_url,destination_status,observation_method,evidence_source,observed_at,outcome)
            SELECT $2,job_id,id,posting_key,'fixture:'||$2::uuid,repeat('c',64),route_kind,destination_url,destination_status,
              observation_method,evidence_source,observed_at,'accepted' FROM job_application_routes WHERE id=$1`,[a.route,id]);
          await client.query("UPDATE job_application_routes SET last_observation_id=$2 WHERE id=$1",[a.route,id]);
        };
        if(platform==="glassdoor")await observe();
        expect(await portalPermission(a.ticket,"prepare")).toBeTruthy();
        await client.query("UPDATE ai_apply_portal_grants SET revoked_at=clock_timestamp() WHERE application_id=$1",[a.ticket]);
        await client.query("UPDATE applications SET assigned_to_user_id=$2 WHERE id=$1",[a.ticket,actor]);
        await client.query(`UPDATE job_application_routes SET route_kind='board_native',destination_url=null,
          destination_platform_id=null,observation_method='verified_native_form_on_posting',route_version=route_version+1
          WHERE id=$1`,[a.route]);
        if(platform==="glassdoor")await observe();
        for(const operation of ["claim","navigate","prepare","facts","upload","capture"] as const)
          expect(await portalPermission(a.ticket,operation)).toBeNull();
        const route=await routeAiApplyTicket(a.ticket,actor,randomUUID(),a.pc);
        expect(route).toMatchObject({requestId:null,status:"routing_blocked"});
        expect(route.reason).toBe(platform+"_human_only");
        const packet=await readManualPacket(a.ticket,staff);
        expect(packet).toMatchObject({state:"available",canChange:true,source,destination:null,routeKind:"board_native"});
        await changeManualPacket(a.ticket,staff,"take_over",packet.revision);
        expect(await readManualPacket(a.ticket,staff)).toMatchObject({state:"manual",destination:null});
        expect((await client.query(`SELECT a.application_stage,a.applied_at,
          (SELECT count(*)::int FROM browser_worker_queue_jobs WHERE application_id=a.id) AS requests,
          (SELECT count(*)::int FROM browser_worker_submission_attempts WHERE application_id=a.id) AS attempts
          FROM applications a WHERE a.id=$1`,[a.ticket])).rows).toEqual([
          {application_stage:"ready_for_application",applied_at:null,requests:0,attempts:0}]);
      });
    } finally {
      vi.stubEnv("AI_APPLY_MANUAL_PACKETS",packets);
      vi.stubEnv("JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED",observations);
    }
  });

  it("visual rounds serialize reservations, reject replays and quarantine an interrupted authorized change",async()=>{
    await withVisualLease("933300","recover",async({post,request,requestId})=>{
      await expect(post("reserve",{...visualInput(1),image:"personal"})).rejects.toMatchObject({status:400});
      const race=await visualRace(i=>post("reserve",visualInput(i+1)));
      expect(race.filter(v=>v.status==="fulfilled")).toHaveLength(1);
      const winner=race.findIndex(v=>v.status==="fulfilled");
      const body=visualInput(winner+1), reserved=await post("reserve",body);
      expect(reserved).toMatchObject({round:1});
      expect(reserved).toMatchObject((race[winner] as PromiseFulfilledResult<Record<string,unknown>>).value);
      const action={...body,reservation:reserved.reservation,action:"reopen"};
      const grantRace=await visualRace(()=>post("authorize",action));
      if (grantRace.every(v=>v.status==="rejected")) throw (grantRace[0] as PromiseRejectedResult).reason;
      expect(grantRace.filter(v=>v.status==="fulfilled")).toHaveLength(1);
      await expect(post("authorize",action)).rejects.toMatchObject({status:409});
      await expect(post("reserve",visualInput(3))).rejects.toMatchObject({status:409});
      await expect(withQueueLease(request,requestId,async()=>true,"facts")).rejects.toMatchObject({status:409});
      const result={reservation:reserved.reservation,...resultInput};
      expect(await post("outcome",result)).toEqual({recorded:true});
      expect(await post("outcome",result)).toEqual({recorded:true});
      expect(await withQueueLease(request,requestId,async()=>true,"facts")).toBe(true);
      await expect(post("reserve",{...body,observation:visualInput(5).observation})).rejects.toMatchObject({status:409});
      await expect(post("outcome",{...result,outcome:"uncertain"})).rejects.toMatchObject({status:409});
      await expect(post("outcome",{...result,outcome:"uncertain"})).rejects.toMatchObject({status:409});
      const rows=await db.client!.query(`SELECT outcome,conflict_at IS NOT NULL AS conflict FROM ai_apply_visual_rounds WHERE request_id=$1`,[requestId]);
      expect(rows.rows).toEqual([{outcome:"verified",conflict:true}]);
      await expect(withQueueLease(request,requestId,async()=>true,"facts")).rejects.toMatchObject({status:409});
    });
  });

  it("visual rounds count timeouts, deny shadow interactions and accept terminal reporting after pause",async()=>{
    await withVisualLease("933301","shadow",async({post,policy,requestId})=>{
      for(let i=10;i<=12;i++) {
        const body=visualInput(i);
        const {reservation}=await post("reserve",body);
        await expect(post("authorize",{...body,reservation,action:"wait"})).rejects.toMatchObject({status:409});
        await expect(post("outcome",{reservation,...resultInput})).rejects.toMatchObject({status:409});
        if(i===12)vi.stubEnv("AI_APPLY_VISUAL_RECOVERY_V1","false");
        expect(await post("outcome",{reservation,...resultInput,decision:"unknown",outcome:"timeout"})).toEqual({recorded:true});
      }
      vi.stubEnv("AI_APPLY_VISUAL_RECOVERY_V1","true");
      await expect(post("reserve",visualInput(13))).rejects.toMatchObject({status:409});
      expect((await db.client!.query("SELECT count(*)::int n FROM ai_apply_visual_rounds WHERE request_id=$1 AND policy_id=$2",
        [requestId,policy])).rows[0].n).toBe(3);
    });
  });
  it("visual rounds require a matching live scope and never exceed the ticket action ceiling",async()=>{
    await withVisualLease("933302","inspect",async({post})=>{
      for(let i=20;i<=22;i++){
        const input=visualInput(i);
        const {reservation}=await post("reserve",input);
        const base={...input,reservation};
        await expect(post("authorize",{...base,action:"reopen"})).rejects.toMatchObject({status:409});
        if(i===22) {
          await expect(post("authorize",{...base,action:"reread"})).rejects.toMatchObject({status:409});
          break;
        }
        expect(await post("authorize",{...base,action:"reread"})).toMatchObject({authorized:true});
        await post("outcome",{reservation,...resultInput});
      }
    });
  });

  it("visual rounds API accepts only authenticated codes, expires stale reservations and blocks a revoked policy",async()=>{
    const client=db.client!;
    await withVisualLease("933303","recover",async({grant,request,requestId,policy})=>{
      const {POST}=await import("@/app/api/browser-worker/v3/jobs/[id]/visual-recovery/[operation]/route");
      const call=(operation:string,payload:object,headers:HeadersInit=request.headers)=>{
        const opts=new Headers(headers);opts.set("content-type","application/json");
        return POST(new Request("http://127.0.0.1/round",{headers:opts,method:"POST",body:JSON.stringify({grant,...payload})}),
          {params:{id:requestId,operation}});
      };
      const body=visualInput(61);
      expect((await call("reserve",body,{})).status).toBe(401);
      expect((await call("reserve",{...body,label:"test"})).status).toBe(400);
      expect((await call("click",body)).status).toBe(400);
      const response=await call("reserve",body);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toContain("no-store");
      const {reservation}=await response.json();
      await client.query(`UPDATE ai_apply_visual_rounds SET reserved_at=now()-interval '10 seconds',
        expires_at=now()-interval '4 seconds' WHERE id=$1`,[reservation]);
      expect((await call("authorize",{...body,reservation,action:"reopen"})).status).toBe(409);
      expect((await call("reserve",body)).status).toBe(409);
      const another=visualInput(62);
      const fresh=await (await call("reserve",another)).json();
      expect(fresh.round).toBe(2);
      await client.query("UPDATE ai_apply_visual_policies SET revoked_by=$2,revoked_at=now() WHERE id=$1",[policy,actor]);
      expect((await call("authorize",{...another,reservation:fresh.reservation,action:"reopen"})).status).toBe(409);
      const outcome={...resultInput,reservation:fresh.reservation,decision:"unknown",outcome:"paused"};
      expect((await call("outcome",outcome)).status).toBe(200);
      expect((await call("outcome",outcome)).status).toBe(200);
    });
  });

  it("visual rounds never extend a decision deadline while checking a slow lease",async()=>{
    await withVisualLease("934480","inspect",async({post})=>{
      const grants=await import("@/server/services/visualRecoveryService");
      const readGrant=grants.currentVisualGrant;
      const delayed=vi.spyOn(grants,"currentVisualGrant").mockImplementationOnce(async(...args)=>{
        await new Promise(resolve=>setTimeout(resolve,1150));
        return readGrant(...args);
      });
      try{
        const input=visualInput(22380);
        const start=Date.now();
        const first=await post("reserve",input);
        expect(delayed).toHaveBeenCalledOnce();
        expect(new Date(first.expiresAt as string).getTime()).toBeLessThanOrEqual(start+6100);
        expect(await post("reserve",input)).toEqual(first);
        await post("outcome",{reservation:first.reservation,...resultInput,outcome:"paused"});
      }finally{delayed.mockRestore();}
    });
  });

  it("visual rounds enforce the shared hourly portal limit across resets",async()=>{
    const client=db.client!;
    const count=async()=>Number((await client.query(`SELECT count(*) AS n FROM ai_apply_visual_rounds
      WHERE portal='workday' AND reserved_at>now()-interval '1 hour'`)).rows[0].n);
    const before=await count();
    await withVisualLease("933304","shadow",async({post})=>{
      const {reservation}=await post("reserve",visualInput(71));
      await post("outcome",{...resultInput,reservation,decision:"unknown",outcome:"timeout"});
      await expect(post("reserve",visualInput(72))).rejects.toMatchObject({status:409});
    },before+1);
    await withVisualLease("933305","shadow",async({post})=>{
      await expect(post("reserve",visualInput(73))).rejects.toMatchObject({status:409});
    },before+1);
    expect(await count()).toBe(before+1);
  });

  it.skipIf(!process.env.AI_APPLY_WORKER_TEST_ROOT).each(["shadow","inspect","recover"] as const)(
    "visual worker negotiates %s through v3 without any page or ticket changes",async(mode)=>{
    const root=process.env.AI_APPLY_WORKER_TEST_ROOT!;
    const {createDedicatedBrowserWorker}=createRequire(join(root,"package.json"))("./dist/applications/dedicated-browser-worker");
    const {execFileSync}=await import("node:child_process");
    const python=execFileSync("python",["-I","-B","-S","-c","import sys;print(sys.executable)"],{encoding:"utf8"}).trim();
    const {POST:available}=await import("@/app/api/browser-worker/v3/availability/route");
    const {POST:round}=await import("@/app/api/browser-worker/v3/jobs/[id]/visual-recovery/[operation]/route");
    const source={shadow:"933306",inspect:"933307",recover:"933308"}[mode];
    const f=await visualFixture("https://www.linkedin.com/jobs/view/"+source+"/");
    try {
      await withGuardedRoutes(async({add})=>{
        await f.setup(add);
        vi.stubEnv("AI_APPLY_VISUAL_MODE",mode);
        const calls:string[]=[];
        const bridge:typeof fetch=async(input,init)=>{
          const req=new NextRequest(String(input),init as ConstructorParameters<typeof NextRequest>[1]);
          const parts=req.nextUrl.pathname.split("/");
          const operation=parts.at(-1)!;
          calls.push(operation);
          if(operation==="availability")return available(req);
          if(operation==="claims")return claimQueueRoute(req);
          if(parts.at(-2)!=="visual-recovery")throw Error("Unexpected worker request");
          return round(req,{params:{id:parts.at(-3)!,operation}});
        };
        const worker=createDedicatedBrowserWorker("linkedin",{
          TALENTOS_DEDICATED_BASE_URL:"https://talent.skarion.com",TALENTOS_DEDICATED_WORKER_KEY:f.auth.Authorization.slice(7),
          TALENTOS_ATS_PREPARATION_ORIGINS:JSON.stringify(["https://acme.wd5.myworkdayjobs.com"]),
          TALENTOS_ATS_PREPARATION_ONLY:"true",TALENTOS_APPLICATION_ROUTES_ENABLED:"true",TALENTOS_PORTAL_ACCESS_V1:"true",
          TALENTOS_PORTAL_PLAYBOOKS_ENABLED:"true",TALENTOS_AI_APPLY_MAX_CONCURRENT_JOBS:"1"
        },{fetch:bridge,visualLab:{mode,python}});
        const profiles=[{candidateId:f.item.owner,profileRef:f.item.owner,profileVersion:"synthetic"}];
        expect(await worker.availability(profiles,{timeZone:"UTC",acceptingClaims:true,nextOpenAt:null})).toBe(true);
        const claim=await worker.claim(profiles);
        const session=claim.job.visualRecovery;
        expect(session?.mode).toBe(mode);
        if(mode==="shadow")expect(session.authorize).toBeUndefined();
        const state=async()=> (await db.client!.query(`SELECT q.status,q.result,a.application_stage,
          (SELECT count(*) FROM notifications) AS messages FROM browser_worker_queue_jobs q JOIN applications a
          ON q.application_id=a.id WHERE q.id=$1`,[claim.requestId])).rows;
        const before=await state();
        const target=visualInput(Number(source));
        const reservation=await session.reserve(target);
        expect(reservation?.round).toBe(1);
        if(mode!=="shadow"){
          const action=mode==="recover"?"reopen":"wait";
          expect(await session.authorize(reservation.reservation,target,action)).toBe(true);
          expect(await session.authorize(reservation.reservation,target,action)).toBe(false);
        }
        expect(await session.outcome(reservation.reservation,{
          outcome:mode==="shadow"?"observed":"no_progress",decision:"loading",durationMs:67
        })).toBe(true);
        expect(await state()).toEqual(before);
        expect(calls).toEqual(["availability","claims","reserve",...(mode==="shadow"?[]:["authorize"]),"outcome"]);
      });
    } finally { await f.cleanup(); }
  });

  it("visual scorecards retain timeouts, count false positives and never count shadow as a correction",async()=>{
    const client=db.client!;
    const {visualScorecards,reviewVisualRound}=await import("@/server/services/visualScorecards");
    const reviewer=randomUUID();
    await client.query("INSERT INTO profiles(user_id,role,is_active) VALUES($1,'manager',true)",[reviewer]);
    const read=async()=> (await visualScorecards(7)).find(r=>r.mode==="shadow" && r.tenant==="acme" && r.portal==="workday");
    const first=await read();
    let id="";
    await withVisualLease("933385","shadow",async({post,requestId,ticket})=>{
      id=requestId;
      for (const i of [101,102,103]){
        const {reservation}=await post("reserve",{...visualInput(i),target:visualInput(101).target});
        await post("outcome",{reservation,decision:i===103?"unknown":"loading",
          outcome:i===103?"timeout":"observed",durationMs:i===103?6000:120,costMicros:0});
        const label={round:reservation,expected:i===101?"loading":i===102?"negative":"detached",verified:false,critical:false};
        expect(await reviewVisualRound(actor,label)).toBe(false);
        expect(await reviewVisualRound(reviewer,{...label,verified:true})).toBe(false);
        expect(await reviewVisualRound(reviewer,{...label,notes:"private"})).toBe(false);
        expect(await reviewVisualRound(reviewer,label)).toBe(true);
        expect(await reviewVisualRound(reviewer,{...label,expected:"ambiguous"})).toBe(false);
      }
      for (let i=0;i<2;i++) await client.query(`INSERT INTO ai_apply_interventions
        (id,application_id,run_id,actor_id,actor_role,checkpoint,reason_family,portal,outcome,started_at,ended_at)
        VALUES($1,$2,$3,$4,'manager','preparation','technical','workday','leased',
          date_trunc('minute',now())-interval '90 seconds',date_trunc('minute',now())-interval '60 seconds')`,
        [randomUUID(),ticket,requestId,reviewer]);
    });
    const row=(await read())!;
    expect(row).toMatchObject({handler:"workday_menu_v1",model:"synthetic-v1",synthetic:true,
      opportunities:(first?.opportunities??0)+3,timeouts:(first?.timeouts??0)+1,
      correct:1,falsePositives:1,missed:1,precision:0.5,p95Ms:6000,staffMinutes:0.5,verifiedSteps:0,
      recoveryYield:0,labels:3,critical:0});
    expect(row.repeats).toContainEqual({issue:"menu_stale",fingerprint:visualInput(101).target,count:3});
    expect(JSON.stringify(row)).not.toContain(id);
    expect(JSON.stringify(row)).not.toContain(reviewer);
    await expect(visualScorecards(0)).rejects.toThrow(/window/);
  });

  it("visual scorecards require independent verification for recovered steps",async()=>{
    const {visualScorecards,reviewVisualRound}=await import("@/server/services/visualScorecards");
    const reviewer=randomUUID();
    await db.client!.query("INSERT INTO profiles(user_id,role,is_active) VALUES($1,'manager',true)",[reviewer]);
    await withVisualLease("933386","recover",async({post})=>{
      const body=visualInput(170);
      const {reservation}=await post("reserve",body);
      await post("authorize",{...body,reservation,action:"reopen"});
      await post("outcome",{reservation,...resultInput});
      const row=async()=> (await visualScorecards(1)).find(r=>r.mode==="recover" && r.handler==="workday_menu_v1");
      expect((await row())?.verifiedSteps).toBe(0);
      expect(await reviewVisualRound(reviewer,{round:reservation,expected:"detached",verified:true,critical:false})).toBe(true);
      expect((await row())?.verifiedSteps).toBe(1);
    });
  });

  it("visual scorecards restrict the report to staff and keep unobserved stops separate",async()=>{
    const {GET,POST}=await import("@/app/api/automation/visual-recovery/scorecards/route");
    const login=vi.spyOn(auth,"requireCurrentUser").mockResolvedValue({context:null,response:new NextResponse(null,{status:403})});
    const url="http://127.0.0.1/api/automation/visual-recovery/scorecards";
    const flag=process.env.AI_APPLY_VISUAL_REPORTS_V1;
    try {
      await withVisualLease("933387","shadow",async({requestId})=>{
        expect((await GET(new Request(url))).status).toBe(403);
        expect(login).toHaveBeenCalledWith(["admin","manager"]);
        login.mockResolvedValue({context:{profile:{user_id:actor,role:"manager"}} as NonNullable<Awaited<ReturnType<typeof auth.requireCurrentUser>>["context"]>,response:null});
        vi.stubEnv("AI_APPLY_VISUAL_REPORTS_V1","false");
        expect((await GET(new Request(url))).status).toBe(404);
        vi.stubEnv("AI_APPLY_VISUAL_REPORTS_V1","true");
        expect((await GET(new Request(url+"?days=32"))).status).toBe(400);
        expect((await POST(new Request(url,{method:"POST"}))).status).toBe(403);
        await db.client!.query(`UPDATE browser_worker_queue_jobs SET status='needs_human',completed_at=now(),
          result='{"status":"needs_human","reason":"unsupported_question_control"}',result_hash=repeat('b',64)
          WHERE id=$1`,[requestId]);
        const response=await GET(new Request(url));
        expect(response.headers.get("cache-control")).toContain("no-store");
        expect(await response.json()).toMatchObject({unobservedStops:[{tenant:"acme",handler:"workday_menu_v1",stops:1}]});
      });
    } finally {login.mockRestore();vi.stubEnv("AI_APPLY_VISUAL_REPORTS_V1",flag);}
  });

  async function stopForShift(f:{ticket:string;pc:string},choices=["Day","Night"]) {
    const queued=await routeAiApplyTicket(f.ticket,actor,"shift:"+f.ticket,f.pc);
    expect(queued.status).toBe("queued");
    const result={status:"needs_human",reason:"missing_required_answers",missingQuestions:[sharedPrompt],
      missingQuestionChoices:[{question:sharedPrompt,choices}]};
    await db.client!.query(`UPDATE browser_worker_queue_jobs SET status='needs_human',attempt=1,completed_at=clock_timestamp(),
      result=$2::jsonb,result_hash=repeat('e',64) WHERE id=$1`,[queued.requestId,JSON.stringify(result)]);
    return queued.requestId!;
  }

  it("binds held answer reads to the approved employer route even when the source is a board",async()=>{
    const prev=process.env.AI_APPLY_QUESTION_GROUPS_V1;
    try {
      await withGuardedRoutes(async({add})=>{
        const f=await add("https://www.linkedin.com/jobs/view/922201/");
        const runId=await stopForShift(f);
        vi.stubEnv("AI_APPLY_QUESTION_GROUPS_V1","true");
        const { getAiTicketQuestionsForApplications }=await import("@/server/services/aiApplyTicketAnswers");
        expect(await getAiTicketQuestions(f.ticket)).toMatchObject({candidateId:f.owner,runId,questions:[sharedPrompt]});
        expect((await getAiTicketQuestionsForApplications([f.ticket],undefined,{questionsOnly:true})).get(f.ticket))
          .toMatchObject({candidateId:f.owner,runId,questions:[sharedPrompt]});
        expect((await getAiTicketQuestions(f.ticket,randomUUID())).questions).toEqual([]);
        await db.client!.query("UPDATE job_application_routes SET route_version=route_version+1 WHERE id=$1",[f.route]);
        expect((await getAiTicketQuestions(f.ticket)).questions).toEqual([]);
        await expect(approveAiTicketAnswer(f.ticket,actor,{question:sharedPrompt,runId,valueType:"option",answer:"Day"}))
          .rejects.toMatchObject({status:409});
      });
    } finally { vi.stubEnv("AI_APPLY_QUESTION_GROUPS_V1",prev); }
  });

  it("one scoped decision resumes two compatible tickets once and holds a changed option set even with the same answer",async()=>{
    const client=db.client!;
    const prev=process.env.AI_APPLY_QUESTION_GROUPS_V1;
    try {
      await withGuardedRoutes(async({add,destination})=>{
        vi.stubEnv("AI_APPLY_QUESTION_GROUPS_V1","true");
        const owner=randomUUID();
        const make=async(i:number,choices:string[],person:string=owner)=>{
          const req="JR9230"+i;
          const f=await add("https://www.linkedin.com/jobs/view/9230"+i+"/",person,destination.replace(/JR[A-Z0-9]+$/,req),req);
          return {...f,run:await stopForShift(f,choices)};
        };
        const a=await make(1,["Day","Night"]),b=await make(2,["Night","Day"]);
        const changed=await make(3,["Day","Weekend"]),other=await make(4,["Day","Night"],randomUUID());
        const decision={question:sharedPrompt,runId:a.run,valueType:"option",answer:"Day"};
        const {getAiTicketQuestionsForApplications}=await import("@/server/services/aiApplyTicketAnswers");
        const visible=[a,b,changed,other].map(f=>f.ticket);
        for (const [i,id] of visible.entries()) await client.query("UPDATE applications SET app_number=$1 WHERE id=$2",[9100+i,id]);
        const desk=await getAiTicketQuestionsForApplications(visible,undefined,{questionsOnly:true});
        expect(desk.get(a.ticket)).toMatchObject({decisions:[{question:sharedPrompt,primary:true,
          affected:[9100,9101],separate:[9102],source:"none",expiresAt:null}]});
        expect(desk.get(b.ticket)).toMatchObject({decisions:[{primary:false,affected:[9100,9101]}]});
        expect(desk.get(changed.ticket)).toMatchObject({decisions:[{primary:true,affected:[9102]}]});
        expect(desk.get(other.ticket)).toMatchObject({decisions:[{primary:true,affected:[9103],separate:[]}]});
        expect((await getAiTicketQuestionsForApplications(visible,randomUUID(),{questionsOnly:true})).size).toBe(0);
        await expect(approveAiTicketAnswer(a.ticket,actor,{...decision,applyGlobally:true})).rejects.toMatchObject({status:400});
        await approveAiTicketAnswer(a.ticket,actor,decision);
        const current=async()=> (await client.query(`SELECT application_id,status,attempt FROM browser_worker_queue_jobs
          WHERE application_id=ANY($1::uuid[]) AND status='queued' ORDER BY application_id`,
          [[a.ticket,b.ticket,changed.ticket,other.ticket]])).rows;
        const expected=[a.ticket,b.ticket].sort().map(application_id=>({application_id,status:"queued",attempt:0}));
        expect(await current()).toEqual(expected);
        await expect(approveAiTicketAnswer(a.ticket,actor,decision)).rejects.toMatchObject({status:409});
        expect(await resumeAnsweredAiRuns(owner)).toBe(false);
        expect(await current()).toEqual(expected);
        for (const f of [changed,other]) {
          expect(await getAiTicketQuestions(f.ticket)).toMatchObject({candidateId:f.owner,runId:f.run,questions:[sharedPrompt]});
        }
        const links=await client.query(`SELECT request_id,source_request_id,fact_revision FROM ai_apply_question_links
          WHERE candidate_id=$1 ORDER BY request_id`,[owner]);
        expect(links.rows).toEqual([a.run,b.run].sort().map(request_id=>({request_id,source_request_id:a.run,fact_revision:1})));
        const {profileDecisionHistory}=await import("@/server/services/aiApplyTicketAnswers");
        const history=await profileDecisionHistory(owner);
        expect(history?.approved).toHaveLength(1);
        expect(history?.approved[0]).toMatchObject({question:sharedPrompt,revision:1,affected:[9100,9101],choices:["Day","Night"]});
        expect(history?.pending).toMatchObject([{question:sharedPrompt,affected:[9102],choices:["Day","Weekend"]}]);
        for (const secret of [owner,other.owner,other.ticket,"9103",a.run,a.ticket,"https://","scope_digest","sourceRef","answer"])
          expect(JSON.stringify(history)).not.toContain(secret);
        expect((await profileDecisionHistory(other.owner))?.approved).toEqual([]);
        vi.stubEnv("AI_APPLY_QUESTION_GROUPS_V1","false");
        expect(await profileDecisionHistory(owner)).toBeUndefined();
      });
    } finally { vi.stubEnv("AI_APPLY_QUESTION_GROUPS_V1",prev); }
  });

  it.each(["before pickup","after pickup"])("rejects a revoked grouped answer %s",async timing=>{
    const prev=process.env.AI_APPLY_QUESTION_GROUPS_V1;
    try {
      await withGuardedRoutes(async({add,destination})=>{
        const client=db.client!;
        vi.stubEnv("AI_APPLY_QUESTION_GROUPS_V1","true");
        const f=await add("https://www.linkedin.com/jobs/view/"+(timing==="before pickup"?"923091":"923092")+"/");
        const runId=await stopForShift(f);
        await approveAiTicketAnswer(f.ticket,actor,{question:sharedPrompt,runId,valueType:"option",answer:"Day"});
        const fresh=(await client.query("SELECT id FROM browser_worker_queue_jobs WHERE application_id=$1 AND status='queued'",[f.ticket])).rows[0];
        expect(fresh.id).not.toBe(runId);
        const key="tbwq_"+createHash("sha256").update(randomUUID()).digest("hex");
        await client.query("UPDATE browser_worker_queue_workers SET credential_hash=$2 WHERE id=$1",
          [f.pc,createHash("sha256").update(key).digest("hex")]);
        const headers={Authorization:"Bearer "+key};
        const poll=()=>claimBrowserQueueJob(new Request("http://127.0.0.1/claims",{headers}),{
          profiles:[{candidateId:f.owner,profileRef:f.owner,profileVersion:"question-fixture"}],
          atsPreparationOrigins:[new URL(destination).origin],atsPreparationOnly:true,applicationRouteSupport:1,portalAccessSupport:1,
        });
        const revoke=()=>client.query(`UPDATE candidate_application_facts SET review_state='revoked',revoked_at=now(),
           revoked_by_user_id=$1 WHERE candidate_id=$2`,[actor,f.owner]);
        if (timing==="before pickup") {
          await revoke();
          expect(await poll()).toBeNull();
        } else {
          const claim=await poll();
          expect(claim).toMatchObject({requestId:fresh.id,jobUrl:destination});
          const request=new Request("http://127.0.0.1/facts",{headers:{...headers,"x-browser-worker-lease":claim!.leaseToken}});
          expect(await withQueueLease(request,fresh.id,async()=>"ok","facts")).toBe("ok");
          await revoke();
          const read=vi.fn(async()=>"unexpected");
          await expect(withQueueLease(request,fresh.id,read,"facts")).rejects.toMatchObject({status:409});
          expect(read).not.toHaveBeenCalled();
        }
      });
    } finally { vi.stubEnv("AI_APPLY_QUESTION_GROUPS_V1",prev); }
  });

  it("serializes one verified requisition across three sources and PCs without merging candidates",async()=>{
    await withGuardedRoutes(async({add,destination})=>{
      const sources=["https://www.linkedin.com/jobs/view/921101/","https://www.indeed.com/viewjob?jk=0000000000921102",
        "https://www.ziprecruiter.com/jobs/921103"];
      const a=await add(sources[0]);
      const b=await add(sources[1],a.owner,destination+"?source=second");
      const c=await add(sources[2],a.owner);
      const clients = [new Client({connectionString:url}),new Client({connectionString:url})];
      const route=(x:typeof a)=>routeAiApplyTicket(x.ticket,actor,"race:"+x.ticket,x.pc);
      try {
        await Promise.all(clients.map(async client=>{await client.connect();await client.query("SET search_path="+schema+",public");}));
        const results = await Promise.all([a,b].map((x,i)=>connectionContext.run(clients[i],()=>route(x))));
        expect(results.map(r=>r.status).sort()).toEqual(["queued","routing_blocked"]);
        expect(results.find(r=>!r.requestId)?.reason).toBe("application_route_duplicate");
        const winner=results[0].requestId?a:b;
        expect((await route(winner)).requestId).toBe(results.find(r=>r.requestId)!.requestId);
        for(let i=0;i<2;i++) expect(await route(c)).toMatchObject({reason:"application_route_duplicate",requestId:null});
        const {explainPreparation}=await import("@/server/services/aiApplyRoutingService");
        expect(await explainPreparation(c.ticket)).toMatchObject({reason:"application_route_duplicate",owner:"Portal review team"});
        const client=db.client!;
        expect((await client.query("SELECT * FROM browser_worker_queue_jobs WHERE candidate_id=$1",[a.owner])).rows).toHaveLength(1);
        expect((await client.query("SELECT * FROM job_application_route_cases WHERE route_id=$1",[c.route])).rows).toHaveLength(1);
        const urls=await client.query("SELECT source_url,apply_url FROM jobs WHERE id=ANY($1::uuid[])",[[a.job,b.job,c.job]]);
        expect(urls.rows.map(x=>x.source_url).sort()).toEqual([...sources].sort());
        expect(urls.rows.every(x=>x.source_url===x.apply_url)).toBe(true);
        const other=await add(sources[0]);
        expect((await route(other)).status).toBe("queued");
      } finally {await Promise.all(clients.map(client=>client.end()));}
    });
  });

  it("manual packet keeps the assigned human in control across refresh, restart and proof pending",async()=>{
    const {readManualPacket,changeManualPacket}=await import("@/server/services/aiApplyManualPacket");
    const previous=process.env.AI_APPLY_MANUAL_PACKETS;
    const client=db.client!;
    const staff={id:actor,manager:false};
    try {
      await withGuardedRoutes(async({add,destination})=>{
        const a=await add("https://www.linkedin.com/jobs/view/909919/");
        const b=await add("https://www.indeed.com/viewjob?jk=0000000000909920",a.owner,destination+"?second=1");
        await client.query("UPDATE applications SET assigned_to_user_id=$2 WHERE id=$1",[a.ticket,actor]);
        vi.stubEnv("AI_APPLY_MANUAL_PACKETS",undefined);
        await expect(readManualPacket(a.ticket,staff)).rejects.toMatchObject({status:404});
        vi.stubEnv("AI_APPLY_MANUAL_PACKETS","true");
        await expect(readManualPacket(a.ticket,{id:randomUUID(),manager:false})).rejects.toMatchObject({status:403});
        const question="Available for posted schedule?";
        await client.query(`INSERT INTO candidate_application_facts(candidate_id,section,question,question_key,value_kind,
          disposition,answer_value,source_kind,source_ref,created_by_user_id,review_state,reviewed_by_user_id,reviewed_at)
          VALUES($1,'Screening',$2,$3,'boolean','known','true'::jsonb,'document','private evidence ref',
            $4,'approved',$4,now())`,[a.owner,question,applicationQuestionKey(question),actor]);
        await client.query(`INSERT INTO candidate_application_facts(candidate_id,job_id,section,question,question_key,value_kind,
          disposition,answer_value,source_kind,source_ref,created_by_user_id,review_state,reviewed_by_user_id,reviewed_at)
          VALUES($1,$2,'Screening','Another opening?','another opening?','boolean','known','true'::jsonb,'document','other job',
            $3,'approved',$3,now()),($1,NULL,'Screening','Password?','password?','boolean','known','true'::jsonb,'document','never display',
            $3,'approved',$3,now())`,[a.owner,b.job,actor]);
        const packet=await readManualPacket(a.ticket,staff);
        expect(JSON.stringify(packet)).not.toMatch(/Another opening|Password/);
        expect(packet).toMatchObject({state:"available",owner:"Fixture staff",source:"https://www.linkedin.com/jobs/view/909919/",
          destination,canChange:true,answers:[{question,value:"Yes"}]});
        expect(packet.resumeVersion).toBeTruthy();
        expect(JSON.stringify(packet)).not.toMatch(/private evidence ref|fixture\.pdf|credential_hash/);
        await changeManualPacket(a.ticket,staff,"take_over",packet.revision);
        await expect(changeManualPacket(a.ticket,staff,"take_over",packet.revision)).rejects.toMatchObject({status:409});
        const handoff=await readManualPacket(a.ticket,staff);
        expect(handoff.state).toBe("manual");
        expect(handoff.revision).not.toBe(packet.revision);
        await changeManualPacket(a.ticket,staff,"candidate_action",handoff.revision);
        const candidate=await readManualPacket(a.ticket,staff);
        expect(candidate.state).toBe("candidate_action");
        await changeManualPacket(a.ticket,staff,"proof_pending",candidate.revision);
        const proof=await readManualPacket(a.ticket,staff);
        expect(proof).toMatchObject({state:"proof_pending",canChange:false});
        await expect(changeManualPacket(a.ticket,staff,"release",proof.revision)).rejects.toMatchObject({status:409});
        vi.stubEnv("AI_APPLY_MANUAL_PACKETS","false");
        await expect(routeAiApplyTicket(a.ticket,actor,randomUUID(),a.pc)).rejects.toMatchObject({status:409});
        const other=await routeAiApplyTicket(b.ticket,actor,randomUUID(),b.pc);
        expect(other.requestId).toBeNull();
        expect((await client.query("SELECT * FROM browser_worker_queue_jobs WHERE candidate_id=$1",[a.owner])).rows).toHaveLength(0);
        expect((await client.query("SELECT application_stage,applied_at FROM applications WHERE id=$1",[a.ticket])).rows[0])
          .toMatchObject({application_stage:"ready_for_application",applied_at:null});
      });
    } finally {vi.stubEnv("AI_APPLY_MANUAL_PACKETS",previous);}
  });

  it("manual packet checks revisions, explicit release, no automatic dispatch, and worker ownership",async()=>{
    const {readManualPacket,changeManualPacket}=await import("@/server/services/aiApplyManualPacket");
    const previous=process.env.AI_APPLY_MANUAL_PACKETS;
    vi.stubEnv("AI_APPLY_MANUAL_PACKETS","true");
    const staff={id:actor,manager:true};
    try {
      await withGuardedRoutes(async({add})=>{
        const a=await add("https://www.linkedin.com/jobs/view/909921/");
        const packet=await readManualPacket(a.ticket,staff);
        await db.client!.query("UPDATE applications SET assigned_to_user_id=$2 WHERE id=$1",[a.ticket,actor]);
        await expect(changeManualPacket(a.ticket,staff,"take_over",packet.revision)).rejects.toMatchObject({status:409});
        await changeManualPacket(a.ticket,staff,"take_over",(await readManualPacket(a.ticket,staff)).revision);
        await changeManualPacket(a.ticket,staff,"release",(await readManualPacket(a.ticket,staff)).revision);
        expect((await db.client!.query("SELECT * FROM browser_worker_queue_jobs WHERE application_id=$1",[a.ticket])).rows).toHaveLength(0);
        const fresh=await readManualPacket(a.ticket,staff);
        expect(fresh.state).toBe("available");
        expect((await routeAiApplyTicket(a.ticket,actor,randomUUID(),a.pc)).status).toBe("queued");
        await expect(changeManualPacket(a.ticket,staff,"take_over",fresh.revision)).rejects.toMatchObject({status:409});
      });
    } finally {vi.stubEnv("AI_APPLY_MANUAL_PACKETS",previous);}
  });

  it("manual packet allows one manager to claim an unassigned ticket and survives a fresh connection",async()=>{
    const {readManualPacket,changeManualPacket}=await import("@/server/services/aiApplyManualPacket");
    const previous=process.env.AI_APPLY_MANUAL_PACKETS;
    const other=randomUUID();
    vi.stubEnv("AI_APPLY_MANUAL_PACKETS","true");
    const clients=[new Client({connectionString:url}),new Client({connectionString:url})];
    try {
      await withGuardedRoutes(async({add})=>{
        const a=await add("https://www.linkedin.com/jobs/view/942211/");
        await db.client!.query("INSERT INTO profiles(user_id,display_name,role,is_active) VALUES($1,'Other staff','manager',true)",[other]);
        const viewers=[actor,other].map(id=>({id,manager:true}));
        const packet=await readManualPacket(a.ticket,viewers[0]);
        for(const c of clients) {await c.connect();await c.query("SET search_path="+schema+",public");}
        const outcomes=await Promise.allSettled(viewers.map((staff,i)=>connectionContext.run(clients[i],()=>
          changeManualPacket(a.ticket,staff,"take_over",packet.revision))));
        expect(outcomes.filter(x=>x.status==="fulfilled")).toHaveLength(1);
        const loser=viewers[outcomes.findIndex(x=>x.status==="rejected")];
        const next=await readManualPacket(a.ticket,loser);
        expect(next).toMatchObject({state:"manual",canChange:false});
        await expect(changeManualPacket(a.ticket,loser,"release",next.revision)).rejects.toMatchObject({status:409});
        const fresh=new Client({connectionString:url});
        await fresh.connect();
        try {
          await fresh.query("SET search_path="+schema+",public");
          await expect(connectionContext.run(fresh,()=>routeAiApplyTicket(a.ticket,actor,randomUUID(),a.pc)))
            .rejects.toMatchObject({status:409});
        } finally {await fresh.end();}
      });
    } finally {
      await Promise.all(clients.map(c=>c.end()));
      vi.stubEnv("AI_APPLY_MANUAL_PACKETS",previous);
    }
  });

  it.each(["board_native","unknown","closed"])("chooses the scoped LinkedIn %s path without offering browser access",async kind=>{
    const {explainPreparation}=await import("@/server/services/aiApplyRoutingService");
    const {enqueueBrowserQueueJob}=await import("@/server/services/browserWorkerQueueService");
    const client=db.client!;
    const previous=process.env.JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED;
    vi.stubEnv("JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED","true");
    try {
      await withGuardedRoutes(async({add})=>{
        const a=await add("https://www.linkedin.com/jobs/view/927971/");
        await client.query("UPDATE ai_apply_portal_grants SET revoked_at=now() WHERE application_id=$1",[a.ticket]);
        await client.query(`UPDATE job_application_routes SET route_kind=$2,destination_url=null,destination_platform_id=null,
          observation_method='verified_native_form_on_posting',route_version=route_version+1,
          destination_status=CASE $2 WHEN 'board_native' THEN 'verified' WHEN 'unknown' THEN 'unresolved' ELSE 'none' END
          WHERE id=$1`,[a.route,kind]);
        vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES",JSON.stringify([{portal:"linkedin",origin:"https://www.linkedin.com"}]));
        const reason=kind==="closed"?"application_route_closed":kind==="unknown"?"application_route_unresolved":"linkedin_human_only";
        const inspect=await explainPreparation(a.ticket);
        expect(inspect.reason).toBe(reason);
        if(kind==="board_native") expect(inspect.owner).toBe("AE");
        for(let pass=0;pass<2;pass++) expect(await routeAiApplyTicket(a.ticket,actor,randomUUID(),a.pc))
          .toMatchObject({reason,status:"routing_blocked",requestId:null});
        await expect(enqueueBrowserQueueJob({applicationId:a.ticket,workerId:a.pc},actor,randomUUID())).rejects.toMatchObject({status:409});
        expect((await client.query("SELECT id FROM browser_worker_queue_jobs WHERE application_id=$1",[a.ticket])).rows).toHaveLength(0);
        expect((await client.query("SELECT id FROM job_application_route_cases WHERE route_id=$1",[a.route])).rows)
          .toHaveLength(kind==="unknown"?1:0);
      });
    } finally {vi.stubEnv("JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED",previous);}
  });

  it.each(["board_native","unknown","closed"])("chooses the scoped Indeed %s path without offering browser access",async kind=>{
    const {explainPreparation}=await import("@/server/services/aiApplyRoutingService");
    const {enqueueBrowserQueueJob}=await import("@/server/services/browserWorkerQueueService");
    const client=db.client!;
    const previous=process.env.JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED;
    vi.stubEnv("JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED","true");
    try {
      await withGuardedRoutes(async({add})=>{
        const a=await add("https://uk.indeed.co.uk/viewjob?jk=1122334455667788");
        await client.query("UPDATE ai_apply_portal_grants SET revoked_at=now() WHERE application_id=$1",[a.ticket]);
        await client.query(`UPDATE job_application_routes SET route_kind=$2,destination_url=null,destination_platform_id=null,
          observation_method='verified_native_form_on_posting',route_version=route_version+1,
          destination_status=CASE $2 WHEN 'board_native' THEN 'verified' WHEN 'unknown' THEN 'unresolved' ELSE 'none' END
          WHERE id=$1`,[a.route,kind]);
        vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES",JSON.stringify([{portal:"generic",origin:"https://uk.indeed.co.uk"}]));
        const reason=kind==="closed"?"application_route_closed":kind==="unknown"?"application_route_unresolved":"indeed_human_only";
        const inspect=await explainPreparation(a.ticket);
        expect(inspect.reason).toBe(reason);
        if(kind==="board_native") expect(inspect.owner).toBe("AE");
        for(let pass=0;pass<2;pass++) expect(await routeAiApplyTicket(a.ticket,actor,randomUUID(),a.pc))
          .toMatchObject({reason,status:"routing_blocked",requestId:null});
        await expect(enqueueBrowserQueueJob({applicationId:a.ticket,workerId:a.pc},actor,randomUUID())).rejects.toMatchObject({status:409});
        expect((await client.query("SELECT id FROM browser_worker_queue_jobs WHERE application_id=$1",[a.ticket])).rows).toHaveLength(0);
        expect((await client.query("SELECT id FROM job_application_route_cases WHERE route_id=$1",[a.route])).rows)
          .toHaveLength(kind==="unknown"?1:0);
      });
    } finally {vi.stubEnv("JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED",previous);}
  });

  it.each(["native","Indeed","missing evidence","wrong job ID","employer"])("checks Glassdoor destination evidence for %s",async route=>{
    const {explainPreparation}=await import("@/server/services/aiApplyRoutingService");
    const previous=process.env.JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED;
    vi.stubEnv("JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED","true");
    const client=db.client!;
    try {
      await withGuardedRoutes(async({add,destination})=>{
        const a=await add("https://www.glassdoor.co.uk/job-listing/engineer.htm?jl=339900123");
        if(route==="native" || route==="Indeed") {
          await client.query("UPDATE ai_apply_portal_grants SET revoked_at=now() WHERE application_id=$1",[a.ticket]);
          await client.query(`UPDATE job_application_routes SET route_kind=$2,destination_url=$3,destination_platform_id=null,
            observation_method=$4,route_version=route_version+1 WHERE id=$1`,
            [a.route,route==="native"?"board_native":"external",route==="native"?null:"https://apply.indeed.com/job/12345",
              route==="native"?"verified_native_form_on_posting":"verified_final_main_frame_url"]);
        }
        if(route!=="missing evidence") {
          const observation=randomUUID();
          await client.query(`INSERT INTO job_application_route_observations(id,job_id,route_id,posting_key,idempotency_key,
            request_digest,route_kind,candidate_destination_url,destination_status,observation_method,evidence_source,observed_at,outcome)
            SELECT $2,job_id,id,posting_key,'fixture:'||id,repeat('e',64),route_kind,
              CASE WHEN $3::boolean THEN destination_url||'99' ELSE destination_url END,
              destination_status,observation_method,evidence_source,observed_at,'accepted' FROM job_application_routes WHERE id=$1`,
            [a.route,observation,route==="wrong job ID"]);
          await client.query("UPDATE job_application_routes SET last_observation_id=$2 WHERE id=$1",[a.route,observation]);
        }
        const reason=route==="native"?"glassdoor_human_only":route==="Indeed"?"indeed_human_only":
          route==="employer"?null:"application_route_unresolved";
        expect((await explainPreparation(a.ticket)).reason).toBe(reason);
        const result=await routeAiApplyTicket(a.ticket,actor,randomUUID(),a.pc);
        expect(result).toMatchObject({reason,status:reason?"routing_blocked":"queued"});
        const requests=await client.query("SELECT job_url FROM browser_worker_queue_jobs WHERE application_id=$1",[a.ticket]);
        expect(requests.rows).toEqual(reason?[]:[{job_url:destination}]);
        if(route==="employer") {
          const workerKey="tbwq_"+createHash("sha256").update(randomUUID()).digest("hex");
          await client.query("UPDATE browser_worker_queue_workers SET credential_hash=$2 WHERE id=$1",
            [a.pc,createHash("sha256").update(workerKey).digest("hex")]);
          const headers={Authorization:"Bearer "+workerKey};
          const poll=()=>claimBrowserQueueJob(new Request("http://127.0.0.1/claims",{headers}),{
            profiles:[{candidateId:a.owner,profileRef:a.owner,profileVersion:"glassdoor-fixture"}],
            atsPreparationOrigins:[new URL(destination).origin],atsPreparationOnly:true,applicationRouteSupport:1,portalAccessSupport:1,
          });
          await client.query("UPDATE job_application_routes SET last_observation_id=NULL WHERE id=$1",[a.route]);
          expect(await poll()).toBeNull();
          await client.query("UPDATE job_application_routes SET last_observation_id=(SELECT id FROM job_application_route_observations WHERE route_id=$1) WHERE id=$1",[a.route]);
          const claim=await poll();
          expect(claim).toMatchObject({jobUrl:destination,requestId:result.requestId});
          const request=new Request("http://127.0.0.1/facts",{headers:{...headers,"x-browser-worker-lease":claim!.leaseToken}});
          expect(await withQueueLease(request,result.requestId,async()=>"ok","facts")).toBe("ok");
          await client.query("UPDATE job_application_routes SET last_observation_id=NULL WHERE id=$1",[a.route]);
          const callback=vi.fn(async()=>"never");
          await expect(withQueueLease(request,result.requestId,callback,"facts")).rejects.toMatchObject({status:409});
          expect(callback).not.toHaveBeenCalled();
          const {portalPermission}=await import("@/server/services/portalPermission");
          expect(await portalPermission(a.ticket,"request")).toBeNull();
        }
      });
    } finally {vi.stubEnv("JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED",previous);}
  });

  it("issues one inspection per grant, pinning the route without granting a job or accepting candidate data",async()=>{
    const {POST}=await import("@/app/api/browser-worker/v3/portal-profiles/inspect/route");
    const client=db.client!;
    const flags=["AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","AI_APPLY_PORTAL_INSPECTION_V1","BROWSER_WORKER_QUEUE_ENABLED"];
    const previous=flags.map(k=>process.env[k]);
    flags.forEach(k=>vi.stubEnv(k,"true"));
    try {
      await withGuardedRoutes(async({add})=>{
        const destination="https://inspect.example.org/acme/jobs/ABC-123";
        const item=await add("https://www.linkedin.com/jobs/view/929331/",undefined,destination,"ABC-123");
        await client.query("UPDATE ai_apply_portal_grants SET revoked_at=now() WHERE application_id=$1",[item.ticket]);
        await client.query("UPDATE job_application_routes SET destination_platform_id=NULL WHERE id=$1",[item.route]);
        await routeAiApplyTicket(item.ticket,actor,randomUUID(),item.pc);
        const caseId=(await client.query("SELECT id FROM portal_discovery_cases WHERE first_application_id=$1",[item.ticket])).rows[0].id;
        const run=randomUUID();
        const token="tins_"+createHash("sha256").update(randomUUID()).digest("hex");
        const call=(step:number,operation:string,extra:Record<string,unknown>={},credential=token)=>
          POST(new Request("https://talent.skarion.com/api/browser-worker/v3/portal-profiles/inspect",
            {method:"POST",headers:{authorization:"Bearer "+credential,"content-type":"application/json"},
             body:JSON.stringify({run,step,operation,...extra})}));
        expect((await call(1,"request")).status).toBe(403);
        const {rows:[grant]}=await client.query(`INSERT INTO ai_apply_inspections
          (case_id,route_id,route_version,destination,posting,employer_name,employer,tenant,requisition,region,version,
           credential_hash,evidence,approved_by,source_authorized,expires_at)
          SELECT $1,id,route_version,destination_url,source_url,'Acme','acme','acme','ABC-123','US',1,$2,'synthetic',$3,true,
          now()+interval '5 minutes' FROM job_application_routes WHERE id=$4 RETURNING id`,
          [caseId,createHash("sha256").update(token).digest("hex"),actor,item.route]);
        await expect(client.query("UPDATE ai_apply_inspections SET tenant='other' WHERE id=$1",[grant.id])).rejects.toThrow(/immutable/);
        expect((await call(1,"request",{},key)).status).toBe(403);
        expect((await call(1,"facts")).status).toBe(403);
        expect((await call(2,"request")).status).toBe(403);
        expect((await call(1,"request",{candidateId:item.owner})).status).toBe(403);
        const attempts=await Promise.all([call(1,"request"),call(1,"request",{run:randomUUID()})]);
        expect(attempts.map(r=>r.status).sort()).toEqual([200,403]);
        const response=attempts.find(x=>x.ok)!;
        expect(response.headers.get("Cache-Control")).toContain("no-store");
        const scope=await response.json();
        expect(scope).toMatchObject({candidateAuthority:false,behavior:"inspect",url:destination,employerName:"Acme",
          grant:{purpose:"inspection",operations:["request","navigate","discovery"]}});
        for(const value of [item.ticket,item.owner,item.job,actor,key,token,"linkedin","profile","resume","facts"])
          expect(JSON.stringify(scope)).not.toContain(value);
        const bound=(await client.query("SELECT run_id FROM ai_apply_inspections WHERE id=$1",[grant.id])).rows[0].run_id;
        const step=(n:number,op:string,patch={})=>call(n,op,{run:bound,...patch});
        expect((await step(2,"request",{run:randomUUID()})).status).toBe(403);
        vi.stubEnv("AI_APPLY_PORTAL_INSPECTION_V1","false");
        expect((await step(2,"request")).status).toBe(403);
        vi.stubEnv("AI_APPLY_PORTAL_INSPECTION_V1","true");
        expect((await step(2,"request")).status).toBe(200);
        await client.query("UPDATE jobs SET company='Other Company' WHERE id=$1",[item.job]);
        expect((await step(3,"navigate")).status).toBe(403);
        await client.query("UPDATE jobs SET company='Acme' WHERE id=$1",[item.job]);
        expect((await step(3,"navigate")).status).toBe(200);
        const result={reason:"observed_form",fields:2,upload:true};
        expect((await step(4,"result",{result})).status).toBe(403);
        for(const [n,op] of [[4,"navigate"],[5,"discovery"],[6,"discovery"]] as const)
          expect((await step(n,op)).status).toBe(200);
        expect((await step(7,"result",{result:{...result,email:"test@example.invalid"}})).status).toBe(403);
        expect((await step(7,"result",{result})).status).toBe(200);
        expect((await step(7,"result",{result})).status).toBe(403);
        const row=(await client.query("SELECT result FROM ai_apply_inspections WHERE id=$1",[grant.id])).rows[0];
        expect(row.result).toEqual(result);
        const freshToken="tins_"+createHash("sha256").update(randomUUID()).digest("hex");
        await client.query(`INSERT INTO ai_apply_inspections(case_id,route_id,route_version,destination,posting,
          employer_name,employer,tenant,requisition,region,version,credential_hash,evidence,approved_by,source_authorized,expires_at)
          SELECT case_id,route_id,route_version,destination,posting,employer_name,employer,tenant,requisition,region,2,$2,
            evidence,approved_by,true,now()+interval '5 minutes' FROM ai_apply_inspections WHERE id=$1`,
          [grant.id,createHash("sha256").update(freshToken).digest("hex")]);
        expect((await call(1,"request",{},freshToken)).status).toBe(200);
        await client.query("UPDATE ai_apply_inspections SET revoked_at=now() WHERE case_id=$1 AND version=2",[caseId]);
        expect((await call(2,"request",{},freshToken)).status).toBe(403);
        expect((await client.query("SELECT status FROM portal_discovery_cases WHERE id=$1",[caseId])).rows[0].status).toBe("open");
        expect((await client.query("SELECT 1 FROM browser_worker_queue_jobs WHERE application_id=$1",[item.ticket])).rowCount).toBe(0);
      });
    } finally {flags.forEach((k,i)=>vi.stubEnv(k,previous[i]));}
  });

  it.skipIf(!process.env.AI_APPLY_WORKER_TEST_ROOT)("connects the isolated inspection runner to the real handler without external requests",async()=>{
    const {POST}=await import("@/app/api/browser-worker/v3/portal-profiles/inspect/route");
    const requireWorker=createRequire(join(process.env.AI_APPLY_WORKER_TEST_ROOT!,"package.json"));
    const dns=requireWorker("node:dns/promises");
    const https=requireWorker("node:https");
    const {Readable}=requireWorker("node:stream");
    const {EventEmitter}=requireWorker("node:events");
    const {runInspection}=requireWorker("./scripts/run-portal-inspection.cjs");
    const flags=["AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","AI_APPLY_PORTAL_INSPECTION_V1","BROWSER_WORKER_QUEUE_ENABLED"];
    const previous=flags.map(k=>process.env[k]);
    const client=db.client!;
    const target="https://isolated.example.org/acme/jobs/ABC-123";
    const html='<script type="application/ld+json">'+JSON.stringify({"@type":"JobPosting",
      hiringOrganization:{name:"Acme"},identifier:{value:"ABC-123"}})+'</script>'+
      '<form><h1>Job application</h1><label>Full Name<input></label><input type="email">'+
      '<input type="file"><button>Submit application</button></form>';
    const lookup=vi.spyOn(dns,"lookup").mockResolvedValue([{address:"8.8.8.8",family:4}]);
    const requests=vi.spyOn(https,"request").mockImplementation((...args:unknown[])=>{
      const receive=args[2] as (response:unknown)=>void;
      const req=new EventEmitter();
      req.end=()=>queueMicrotask(()=>receive(Object.assign(Readable.from([Buffer.from(html)]),{
        headers:{"content-type":"text/html"},statusCode:200})));
      return req;
    });
    const api=vi.spyOn(globalThis,"fetch").mockImplementation(async(input,init)=>{
      if(typeof input!=="string" || input!=="https://talent.skarion.com/api/browser-worker/v3/portal-profiles/inspect")
        throw Error("Unexpected request");
      return POST(new Request(input,init));
    });
    try {
      flags.forEach(k=>vi.stubEnv(k,"true"));
      await withGuardedRoutes(async({add})=>{
        const item=await add("https://www.linkedin.com/jobs/view/929332/",undefined,target,"ABC-123");
        await client.query("UPDATE ai_apply_portal_grants SET revoked_at=now() WHERE application_id=$1",[item.ticket]);
        await client.query("UPDATE job_application_routes SET destination_platform_id=NULL WHERE id=$1",[item.route]);
        await routeAiApplyTicket(item.ticket,actor,randomUUID(),item.pc);
        const token="tins_"+createHash("sha256").update(randomUUID()).digest("hex");
        const {rows:[grant]}=await client.query(`INSERT INTO ai_apply_inspections
          (case_id,route_id,route_version,destination,posting,employer_name,employer,tenant,requisition,region,version,
           credential_hash,evidence,approved_by,source_authorized,expires_at)
          SELECT d.id,r.id,r.route_version,r.destination_url,r.source_url,'Acme','acme','acme','ABC-123','US',1,$2,
            'synthetic',$3,true,now()+interval '5 minutes' FROM portal_discovery_cases d,job_application_routes r
          WHERE d.first_application_id=$1 AND r.id=$4 RETURNING id`,
          [item.ticket,createHash("sha256").update(token).digest("hex"),actor,item.route]);
        const env={TALENTOS_ISOLATED_INSPECTION_V1:"true",TALENTOS_INSPECTION_KEY:token};
        expect(await runInspection(env)).toBe("observed_form");
        expect(api).toHaveBeenCalledTimes(7);
        expect(await runInspection(env)).toBe("unavailable");
        expect(requests).toHaveBeenCalledTimes(1);
        expect(lookup).toHaveBeenCalledTimes(1);
        expect((requests.mock.calls[0][0] as URL).href).toBe(target);
        expect((await client.query("SELECT step,result FROM ai_apply_inspections WHERE id=$1",[grant.id])).rows[0])
          .toEqual({step:7,result:{reason:"observed_form",fields:2,upload:true}});
      });
    } finally {
      api.mockRestore();requests.mockRestore();lookup.mockRestore();
      flags.forEach((k,i)=>vi.stubEnv(k,previous[i]));
    }
  });

  it("keeps native preparation grantless while the reviewed generic lane is enabled",async()=>{
    const keys=["AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","AI_APPLY_GENERIC_FORMS_V1","AI_APPLY_REVIEWED_GENERIC_FORMS_V1"];
    const previous=keys.map(k=>process.env[k]);
    try {
      await withGuardedRoutes(async({add,destination})=>{
        keys.forEach(k=>vi.stubEnv(k,"true"));
        vi.stubEnv("AI_APPLY_PORTAL_ACCESS_V1","false");
        const item=await add("https://www.linkedin.com/jobs/view/929346/");
        await db.client!.query("UPDATE ai_apply_portal_grants SET revoked_at=now() WHERE application_id=$1",[item.ticket]);
        const token="tbwq_"+createHash("sha256").update(randomUUID()).digest("hex");
        await db.client!.query("UPDATE browser_worker_queue_workers SET credential_hash=$2 WHERE id=$1",
          [item.pc,createHash("sha256").update(token).digest("hex")]);
        expect(await routeAiApplyTicket(item.ticket,actor,randomUUID(),item.pc)).toMatchObject({status:"queued"});
        const headers={Authorization:"Bearer "+token};
        const lease=await claimBrowserQueueJob(new Request("http://127.0.0.1/claims",{headers}),{
          profiles:[{candidateId:item.owner,profileRef:item.owner,profileVersion:"native-mixed"}],
          atsPreparationOnly:true,atsPreparationOrigins:[new URL(destination).origin],applicationRouteSupport:1,
          portalPlaybookSupport:1,reviewedGenericPreparationSupport:1});
        expect(lease?.browserPolicy).toMatchObject({portal:"workday"});
        expect(lease).not.toHaveProperty("portalAccess");
        const read=vi.fn(async()=>true);
        expect(await withQueueLease(new Request("http://127.0.0.1/facts",{headers:{...headers,
          "x-browser-worker-lease":lease!.leaseToken}}),lease!.requestId,read,"facts")).toBe(true);
        expect(read).toHaveBeenCalledTimes(1);
      });
    } finally {keys.forEach((k,i)=>vi.stubEnv(k,previous[i]));}
  });

  it.each(["strict","mixed"])("requires an independent generic write playbook and stops a live lease on drift (%s)",async(mode)=>{
    const client=db.client!;
    const keys=["AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","AI_APPLY_GENERIC_FORMS_V1","AI_APPLY_REVIEWED_GENERIC_FORMS_V1"];
    const previous=keys.map(k=>process.env[k]);
    try {
      await withGuardedRoutes(async({add})=>{
        vi.stubEnv(keys[0],"true");
        vi.stubEnv(keys[1],undefined);
        vi.stubEnv(keys[2],mode==="mixed"?"true":undefined);
        if(mode==="mixed")vi.stubEnv("AI_APPLY_PORTAL_ACCESS_V1","false");
        const origin=`https://${mode}-forms.example.org`, destination=origin+"/acme/jobs/REQ-41";
        const item=await add("https://www.linkedin.com/jobs/view/929345/",undefined,destination,"REQ-41");
        const token="tbwq_"+createHash("sha256").update(randomUUID()).digest("hex");
        vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES",JSON.stringify([{portal:"generic",origin}]));
        await client.query("UPDATE job_application_routes SET destination_platform_id=NULL WHERE id=$1",[item.route]);
        await client.query("UPDATE ai_apply_portal_grants SET revoked_at=now() WHERE application_id=$1",[item.ticket]);
        await client.query(`UPDATE browser_worker_queue_workers SET ats_preparation_origins=ARRAY[$2::text],
          portal_playbook_support=true,credential_hash=$3 WHERE id=$1`,
          [item.pc,origin,createHash("sha256").update(token).digest("hex")]);
        const profile=randomUUID(),book=randomUUID(),author=randomUUID(),capture=randomUUID();
        const steps=["f".repeat(64),"a".repeat(64)];
        await client.query("INSERT INTO profiles(user_id,role,is_active) VALUES($1,'admin',true)",[author]);
        await client.query(`INSERT INTO portal_profiles(id,profile_key,origin,route_prefix,status)
          VALUES($1,$3,$2,'/acme','pending')`,[profile,origin,'generic_acme_'+mode]);
        await client.query(`INSERT INTO portal_step_fingerprint_captures(id,capture_key,source,origin,route_prefix,
          worker_version,step_form_fingerprints,status,submitted_by,reviewed_by,reviewed_at)
          VALUES($1,'generic-test-'||$6,'synthetic_sandbox',$2,'/acme','test',$3,'approved',$4,$5,now())`,
          [capture,origin,steps,author,actor,mode]);
        await client.query(`INSERT INTO portal_playbook_versions(id,profile_id,version,status,behaviors,step_form_fingerprints,
          capture_id,change_summary,created_by,approved_by,approved_at)
          VALUES($1,$2,1,'approved',ARRAY['generic_form_inspect_v1'],$3,$4,'test',$5,$6,now())`,
          [book,profile,steps,capture,author,actor]);
        await client.query("UPDATE portal_profiles SET status='approved',active_playbook_version=1 WHERE id=$1",[profile]);
        await client.query(`INSERT INTO ai_apply_portal_grants
          (application_id,candidate_id,job_id,route_id,route_version,destination,adapter,version,tenant,employer,requisition,
           region,evidence,approved_by,expires_at,operations,source_authorized,candidate_authorized,
           generic_playbook_id,generic_playbook_version,generic_steps,generic_employer_name)
          VALUES($1,$2,$3,$4,1,$5,'generic',2,'acme','acme','REQ-41','US','fixture',$6,now()+interval '1 hour',
           ARRAY['request','claim','navigate','prepare','facts','resume','upload'],true,true,$7,1,$8,'Acme')`,
          [item.ticket,item.owner,item.job,item.route,destination,actor,book,steps]);
        const request=()=>routeAiApplyTicket(item.ticket,actor,randomUUID(),item.pc);
        const {portalPermission}=await import("@/server/services/portalPermission");
        const granted=()=>portalPermission(item.ticket,"request");
        expect(await granted()).toBeNull();
        vi.stubEnv(keys[1],"true");
        expect(await granted()).toBeNull();
        await client.query("UPDATE portal_playbook_versions SET behaviors=ARRAY['generic_form_apply_v1'],approved_by=$2 WHERE id=$1",[book,author]);
        expect(await granted()).toBeNull();
        await client.query("UPDATE portal_playbook_versions SET approved_by=$2 WHERE id=$1",[book,actor]);
        await client.query("UPDATE portal_profiles SET route_prefix='/acme-other' WHERE id=$1",[profile]);
        expect(await granted()).toBeNull();
        await client.query("UPDATE portal_profiles SET route_prefix='/acme' WHERE id=$1",[profile]);
        expect(await granted()).toMatchObject({context:{generic:{employerName:"Acme",playbookId:book,steps}}});
        const auth={Authorization:"Bearer "+token};
        const presence={profiles:[{candidateId:item.owner,profileRef:item.owner,profileVersion:"generic-test"}],
          atsPreparationOnly:true,atsPreparationOrigins:[origin],applicationRouteSupport:1,portalPlaybookSupport:1,
          timeZone:"UTC",acceptingClaims:true,nextOpenAt:null};
        if(mode==="mixed") {
          // A matching origin and playbook alone cannot route to an older worker.
          const {explainPreparation}=await import("@/server/services/aiApplyRoutingService");
          expect(await explainPreparation(item.ticket)).toMatchObject({reason:"application_route_worker_unavailable"});
          await updateBrowserWorkerAvailability(new Request("http://127.0.0.1/availability",{headers:auth}),
            {...presence,reviewedGenericPreparationSupport:1});
        }
        const queued=await request();
        expect(queued).toMatchObject({status:"queued"});
        const claim=(extra={})=>claimBrowserQueueJob(new Request("http://127.0.0.1/claims",{headers:auth}),{
          profiles:[{candidateId:item.owner,profileRef:item.owner,profileVersion:"generic-test"}],
          atsPreparationOnly:true,atsPreparationOrigins:[origin],applicationRouteSupport:1,
          portalAccessSupport:1,portalPlaybookSupport:1,...extra});
        expect(await claim()).toBeNull();
        const laneSupport=mode==="mixed"?{portalAccessSupport:undefined,reviewedGenericPreparationSupport:1}:{genericPreparationSupport:1};
        const lease=await claim(laneSupport);
        expect(lease).toMatchObject({playbookRequired:true,portalProfile:{playbookId:book,stepFormFingerprints:steps},
          portalAccess:{generic:{jobId:item.job,routeId:item.route,employerName:"Acme",steps}}});
        if(process.env.AI_APPLY_WORKER_TEST_ROOT){
          const {createDedicatedBrowserWorker}=createRequire(join(process.env.AI_APPLY_WORKER_TEST_ROOT,"package.json"))(
            "./dist/applications/dedicated-browser-worker");
          const {middleware}=await import("@/middleware");
          const {GET}=await import("@/app/api/browser-worker/v3/jobs/[id]/portal-access/route");
          const seen:string[]=[];
          const bridge:typeof fetch=async(input,init)=>{
            const req=new NextRequest(String(input),init as ConstructorParameters<typeof NextRequest>[1]);
            seen.push(req.nextUrl.pathname);
            if(req.nextUrl.pathname==="/api/browser-worker/v3/claims"){
              const offered=await req.json();
              expect(offered).toMatchObject(mode==="mixed"?{reviewedGenericPreparationSupport:1,portalPlaybookSupport:1}:
                {genericPreparationSupport:1,portalPlaybookSupport:1,portalAccessSupport:1});
              if(mode==="mixed")expect(offered).not.toHaveProperty("portalAccessSupport");
              return Response.json(lease);
            }
            if(req.nextUrl.pathname!=="/api/browser-worker/v3/jobs/"+lease!.requestId+"/portal-access")
              throw Error("Unexpected material request");
            expect((await middleware(req)).headers.get("x-middleware-next")).toBe("1");
            return GET(req,{params:{id:lease!.requestId}});
          };
          const worker=createDedicatedBrowserWorker("linkedin",{
            TALENTOS_DEDICATED_BASE_URL:"https://talent.skarion.com",TALENTOS_DEDICATED_WORKER_KEY:token,
            TALENTOS_ATS_PREPARATION_ORIGINS:JSON.stringify([origin]),TALENTOS_ATS_PREPARATION_ONLY:"true",
            TALENTOS_APPLICATION_ROUTES_ENABLED:"true",TALENTOS_PORTAL_ACCESS_V1:mode==="mixed"?"false":"true",
            TALENTOS_REVIEWED_GENERIC_FORMS_V1:mode==="mixed"?"true":undefined,
            TALENTOS_PORTAL_PLAYBOOKS_ENABLED:"true",TALENTOS_GENERIC_FORMS_V1:"true",
          },{fetch:bridge});
          const actual=await worker.claim([{candidateId:item.owner,profileRef:item.owner,profileVersion:"generic-test"}]);
          expect(actual.job.genericPreparation).toMatchObject({employerName:"Acme",requisition:"REQ-41"});
          await actual.job.authorizePortal("prepare",destination);
          await expect(actual.downloadArtifact()).rejects.toThrow(/current form/);
          expect(seen).toHaveLength(2);
        }
        const incoming=new Request("http://127.0.0.1/",{headers:{...auth,"x-browser-worker-lease":lease!.leaseToken}});
        const read=vi.fn(async()=>true);
        expect(await withQueueLease(incoming,lease!.requestId,read,"facts")).toBe(true);
        if(mode==="mixed") {
          await updateBrowserWorkerAvailability(new Request("http://127.0.0.1/availability",{headers:auth}),presence);
          await expect(withQueueLease(incoming,lease!.requestId,read,"facts")).rejects.toThrow(/capability/);
          await updateBrowserWorkerAvailability(new Request("http://127.0.0.1/availability",{headers:auth}),
            {...presence,reviewedGenericPreparationSupport:1});
          vi.stubEnv(keys[2],"false");
          await expect(withQueueLease(incoming,lease!.requestId,read,"facts")).rejects.toThrow(/capability/);
          vi.stubEnv(keys[2],"true");
        }
        await client.query("UPDATE portal_step_fingerprint_captures SET status='rejected' WHERE id=$1",[capture]);
        await expect(withQueueLease(incoming,lease!.requestId,read,"resume")).rejects.toThrow(/permission/);
        await client.query("UPDATE portal_step_fingerprint_captures SET status='approved' WHERE id=$1",[capture]);
        await client.query("UPDATE portal_playbook_versions SET step_form_fingerprints=$2 WHERE id=$1",[book,[...steps].reverse()]);
        await expect(withQueueLease(incoming,lease!.requestId,read,"prepare")).rejects.toThrow(/permission/);
        await client.query("UPDATE portal_playbook_versions SET step_form_fingerprints=$2,status='retired' WHERE id=$1",[book,steps]);
        await expect(withQueueLease(incoming,lease!.requestId,read,"upload")).rejects.toThrow(/permission/);
        expect(read).toHaveBeenCalledTimes(1);
      });
    } finally {keys.forEach((k,i)=>vi.stubEnv(k,previous[i]));}
  });

  it("denies candidate reads on a legacy public discovery lease even if an older client asks",async()=>{
    const client=db.client!;
    const saved=process.env.AI_APPLY_PUBLIC_HTTPS_PREPARATION;
    try {
      await withGuardedRoutes(async({add})=>{
        const item=await add("https://www.linkedin.com/jobs/view/929341/");
        // This older source has no canonical route, only the literal public URL.
        await client.query("DELETE FROM job_application_routes WHERE id=$1",[item.route]);
        await client.query("UPDATE jobs SET apply_url=$2,source_url=$2 WHERE id=$1",
          [item.job,"https://public.example.org/acme/jobs/9999"]);
        const workerKey="tbwq_"+createHash("sha256").update(randomUUID()).digest("hex");
        vi.stubEnv("AI_APPLY_PUBLIC_HTTPS_PREPARATION","true");
        vi.stubEnv("AI_APPLY_PORTAL_ACCESS_V1",undefined);
        vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED",undefined);
        await client.query("UPDATE ai_apply_portal_grants SET revoked_at=now() WHERE application_id=$1",[item.ticket]);
        await client.query(`UPDATE browser_worker_queue_workers SET ats_preparation_origins=ARRAY['public-https'],
          credential_hash=$2 WHERE id=$1`,[item.pc,createHash("sha256").update(workerKey).digest("hex")]);
        const queued=await routeAiApplyTicket(item.ticket,actor,randomUUID(),item.pc);
        expect(queued).toMatchObject({status:"queued"});
        const auth={Authorization:"Bearer "+workerKey};
        const claim=await claimBrowserQueueJob(new Request("http://127.0.0.1/claims",{headers:auth}),{
          profiles:[{candidateId:item.owner,profileRef:item.owner,profileVersion:"public-test"}],
          atsPreparationOnly:true,atsPreparationOrigins:["public-https"]});
        expect(claim?.browserPolicy).toMatchObject({portal:"public"});
        const request=new Request("http://127.0.0.1/",{headers:{...auth,"x-browser-worker-lease":claim!.leaseToken}});
        const read=vi.fn(async()=>null);
        for(const operation of ["facts","resume","account"] as const)
          await expect(withQueueLease(request,claim!.requestId,read,operation)).rejects.toThrow(/Public discovery/);
        expect(read).not.toHaveBeenCalled();
      });
    } finally {vi.stubEnv("AI_APPLY_PUBLIC_HTTPS_PREPARATION",saved);}
  });

  // Public HTTPS preparation with JOB_APPLICATION_ROUTES_ENABLED. Only a ticket
  // without a verified external route keeps the ordinary policies of its posting.
  async function withPublicPreparation(rollout:string,run:(fixture:{
    add:(posting:string,destination?:string)=>Promise<{ticket:string;owner:string;pc:string;key:string}>;
  })=>Promise<void>) {
    const client=db.client!;
    const names=["AI_APPLY_PUBLIC_HTTPS_PREPARATION","AI_APPLY_PORTAL_ACCESS_V1","AI_APPLY_PORTAL_PLAYBOOKS_ENABLED",
      "JOB_APPLICATION_ROUTES_ENABLED","AI_APPLY_ATS_PREPARATION_ENABLED","AI_APPLY_ATS_PREPARATION_SITES",
      "AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED"];
    const saved=names.map(name=>[name,process.env[name]] as const);
    try {
      await withGuardedRoutes(async({add})=>{
        vi.stubEnv("AI_APPLY_PUBLIC_HTTPS_PREPARATION","true");
        vi.stubEnv("AI_APPLY_PORTAL_ACCESS_V1",undefined);
        vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED",undefined);
        vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED",rollout);
        // A held verified route opens a central route case.
        vi.stubEnv("JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED","true");
        await run({add:async(posting,destination)=>{
          const item=await add("https://www.linkedin.com/jobs/view/"+Math.floor(1e8+Math.random()*8e8)+"/");
          await client.query("UPDATE ai_apply_portal_grants SET revoked_at=now() WHERE application_id=$1",[item.ticket]);
          await client.query("DELETE FROM job_application_routes WHERE id=$1",[item.route]);
          await client.query("UPDATE jobs SET apply_url=$2,source_url=$2 WHERE id=$1",[item.job,posting]);
          if(destination) await client.query(`INSERT INTO job_application_routes(job_id,posting_key,source_url,route_kind,
              destination_url,destination_platform_id,destination_status,observation_method,evidence_source,observed_at,route_version)
            VALUES($1,job_application_posting_key($2),$2,'external',$3,NULL,'verified',
              'verified_final_main_frame_url','background_verifier',now(),1)`,[item.job,posting,destination]);
          const key="tbwq_"+createHash("sha256").update(randomUUID()).digest("hex");
          await client.query(`UPDATE browser_worker_queue_workers SET ats_preparation_origins=ARRAY['public-https'],
            application_route_support=true,last_seen_at=now(),credential_hash=$2 WHERE id=$1`,
          [item.pc,createHash("sha256").update(key).digest("hex")]);
          return {ticket:item.ticket,owner:item.owner,pc:item.pc,key};
        }});
      });
    } finally { for(const [name,value] of saved) vi.stubEnv(name,value); }
  }

  it.each([
    {rollout:"false",linkedIn:"true"},
    {rollout:"verified-external",linkedIn:"true"},
    {rollout:"verified-external",linkedIn:"false"},
  ])("prepares a public posting that has no verified route, rollout=$rollout linkedInSubmit=$linkedIn",async({rollout,linkedIn})=>{
    const client=db.client!;
    await withPublicPreparation(rollout,async({add})=>{
      vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED",linkedIn);
      const posting="https://public.example.org/acme/jobs/"+randomUUID();
      const item=await add(posting);
      expect((await listAiApplyCandidateWorkers(item.ticket)).workers.map(w=>w.id)).toEqual([item.pc]);
      // The same poll discovers, routes and leases the ticket, so both must agree.
      const response=await claimQueueRoute(new Request("http://127.0.0.1/api/browser-worker/v3/claims",{
        method:"POST",headers:{Authorization:"Bearer "+item.key,"Content-Type":"application/json"},
        body:JSON.stringify({profiles:[{candidateId:item.owner,profileRef:item.owner,profileVersion:"public-route"}],
          atsPreparationOnly:true,atsPreparationOrigins:["public-https"],applicationRouteSupport:1}),
      }));
      expect(response.status).toBe(200);
      const claim=await response.json();
      expect(claim).toMatchObject({jobUrl:posting,manifest:{applicationId:item.ticket,mode:"prepare"},
        browserPolicy:{kind:"ats_preparation",portal:"public",origin:"https://public.example.org",jobUrl:posting}});
      expect((await client.query("SELECT application_route_id FROM browser_worker_queue_jobs WHERE id=$1",[claim.requestId]))
        .rows[0]).toEqual({application_route_id:null});
      // Public pickup stays discovery only and never releases candidate material.
      const request=new Request("http://127.0.0.1/",{headers:{Authorization:"Bearer "+item.key,
        "x-browser-worker-lease":claim.leaseToken}});
      const read=vi.fn(async()=>null);
      for(const operation of ["facts","resume","account"] as const)
        await expect(withQueueLease(request,claim.requestId,read,operation)).rejects.toThrow(/Public discovery/);
      expect(read).not.toHaveBeenCalled();
      // A posting with a reviewed form releases answers and the resume, never an account.
      const reviewed=await add("https://acme"+randomUUID().slice(0,8)+".teamtailor.com/jobs/8905418-engineer");
      const taken=await (await claimQueueRoute(new Request("http://127.0.0.1/api/browser-worker/v3/claims",{
        method:"POST",headers:{Authorization:"Bearer "+reviewed.key,"Content-Type":"application/json"},
        body:JSON.stringify({profiles:[{candidateId:reviewed.owner,profileRef:reviewed.owner,profileVersion:"public-route"}],
          atsPreparationOnly:true,atsPreparationOrigins:["public-https"],applicationRouteSupport:1}),
      }))).json();
      expect(taken).toMatchObject({browserPolicy:{portal:"public"},manifest:{applicationId:reviewed.ticket}});
      const lease=new Request("http://127.0.0.1/",{headers:{Authorization:"Bearer "+reviewed.key,
        "x-browser-worker-lease":taken.leaseToken}});
      for(const operation of ["facts","resume"] as const) await withQueueLease(lease,taken.requestId,read,operation);
      expect(read).toHaveBeenCalledTimes(2);
      await expect(withQueueLease(lease,taken.requestId,read,"account")).rejects.toThrow(/Public discovery/);
      // The exact embedded Greenhouse employer pages also arrive through this lane.
      const embedded=await add("https://formlabs.com/careers/job/1234567/apply?gh_jid=1234567");
      const queued=await routeAiApplyTicket(embedded.ticket,actor,"embedded:"+embedded.ticket,embedded.pc);
      expect(queued).toMatchObject({status:"queued",reason:null});
      expect((await client.query("SELECT browser_policy->>'portal' AS portal FROM browser_worker_queue_jobs WHERE id=$1",
        [queued.requestId])).rows[0]).toEqual({portal:"public"});
    });
  });

  it("keeps every other public preparation gate with verified external routes",async()=>{
    const client=db.client!;
    await withPublicPreparation("verified-external",async({add})=>{
      const refused=async(item:{ticket:string;pc:string},reason:string)=>{
        // Each step starts from a ticket with no earlier handoff.
        await client.query("DELETE FROM browser_worker_queue_handoffs WHERE application_id=$1",[item.ticket]);
        const outcome=await routeAiApplyTicket(item.ticket,actor,"refused:"+randomUUID(),item.pc);
        expect(outcome).toMatchObject({requestId:null,reason});
        expect((await client.query("SELECT id FROM browser_worker_queue_jobs WHERE application_id=$1",[item.ticket])).rows)
          .toHaveLength(0);
      };
      // Restricted boards never enter the public lane.
      for(const posting of ["https://www.indeed.com/viewjob?jk=abc123","https://www.glassdoor.com/job-listing/x?jl=1",
        "https://www.linkedin.com/company/acme/jobs"]) {
        const board=await add(posting);
        expect((await listAiApplyCandidateWorkers(board.ticket)).workers).toEqual([]);
        await refused(board,"unsupported_platform");
      }
      // A verified route to an unregistered destination is held for staff. It gets
      // no public lane and no fallback to the public posting it came from.
      const routed=await add("https://jobs.lever.co/acme/"+randomUUID(),
        "https://destination.example.org/acme/apply/"+randomUUID());
      expect((await listAiApplyCandidateWorkers(routed.ticket)).workers).toEqual([]);
      await refused(routed,"application_route_platform_not_qualified");

      const item=await add("https://public.example.org/acme/jobs/"+randomUUID());
      await client.query("UPDATE browser_worker_queue_workers SET ats_preparation_origins='{}' WHERE id=$1",[item.pc]);
      await refused(item,"employer_worker_unavailable");
      await client.query("UPDATE browser_worker_queue_workers SET ats_preparation_origins=ARRAY['public-https'] WHERE id=$1",[item.pc]);
      await client.query("UPDATE applications SET ae_reviewed_at=NULL,review_status='pending' WHERE id=$1",[item.ticket]);
      await refused(item,"review_incomplete");
      await client.query("UPDATE applications SET ae_reviewed_at=now(),review_status='approved' WHERE id=$1",[item.ticket]);
      vi.stubEnv("AI_APPLY_PUBLIC_HTTPS_PREPARATION","false");
      await refused(item,"unsupported_platform");
      vi.stubEnv("AI_APPLY_PUBLIC_HTTPS_PREPARATION","true");
    });
  });

  // Verified-external routes with route observations off, as configured. There is
  // no central case queue, so a held ticket must stay a normal staff handoff.
  async function withObservationsOff(run:(fixture:Parameters<Parameters<typeof withGuardedRoutes>[0]>[0])=>Promise<void>) {
    const names=["AI_APPLY_PORTAL_ACCESS_V1","AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","JOB_APPLICATION_ROUTES_ENABLED",
      "JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED"];
    const saved=names.map(name=>[name,process.env[name]] as const);
    try {
      await withGuardedRoutes(async fixture=>{
        vi.stubEnv("AI_APPLY_PORTAL_ACCESS_V1",undefined);
        vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED",undefined);
        vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED","verified-external");
        vi.stubEnv("JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED",undefined);
        await run(fixture);
      });
    } finally { for(const [name,value] of saved) vi.stubEnv(name,value); }
  }

  it("holds a verified route without a route case while observations are off",async()=>{
    const client=db.client!;
    await withObservationsOff(async({add})=>{
      const item=await add("https://www.linkedin.com/jobs/view/931001/");
      await client.query("UPDATE applications SET assigned_to_user_id=$2 WHERE id=$1",[item.ticket,actor]);
      await client.query("UPDATE browser_worker_queue_workers SET application_route_support=false WHERE id=$1",[item.pc]);
      const observations=async()=>(await client.query("SELECT id FROM job_source_observations WHERE job_id=$1 ORDER BY id",[item.job])).rows;
      const before=await observations();
      expect(await routeAiApplyTicket(item.ticket,actor,"held:"+item.ticket,item.pc))
        .toMatchObject({status:"routing_blocked",requestId:null,reason:"application_route_worker_unavailable"});
      expect((await client.query("SELECT reason FROM browser_worker_queue_handoffs WHERE application_id=$1",[item.ticket]))
        .rows).toEqual([{reason:"application_route_worker_unavailable"}]);
      // Nothing is written to the disabled observation tables; the hold reaches staff as usual.
      expect((await client.query("SELECT id FROM job_application_route_cases WHERE job_id=$1",[item.job])).rows).toHaveLength(0);
      expect(await observations()).toEqual(before);
      const {rows:[event]}=await client.query("SELECT id FROM browser_worker_queue_routing_events WHERE application_id=$1",[item.ticket]);
      expect((await client.query("SELECT user_id FROM notifications WHERE link=$1",[aiApplyRunHref(event.id)])).rows)
        .toContainEqual({user_id:actor});
    });
  });

  it("keeps serving a PC whose earlier verified-route ticket is now held",async()=>{
    const client=db.client!;
    await withObservationsOff(async({add,destination})=>{
      const held=await add(destination+"?held=1",undefined,destination+"?held=1");
      const key="tbwq_"+createHash("sha256").update(randomUUID()).digest("hex");
      await client.query("UPDATE browser_worker_queue_workers SET credential_hash=$2 WHERE id=$1",
        [held.pc,createHash("sha256").update(key).digest("hex")]);
      const origin=new URL(destination).origin;
      const poll=(profileVersion:string,routeSupport:boolean)=>claimQueueRoute(new Request(
        "http://127.0.0.1/api/browser-worker/v3/claims",{method:"POST",
          headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},
          body:JSON.stringify({profiles:[{candidateId:held.owner,profileRef:held.owner,profileVersion}],
            atsPreparationOnly:true,atsPreparationOrigins:[origin],...(routeSupport&&{applicationRouteSupport:1})})}));
      const first=await routeAiApplyTicket(held.ticket,actor,"held-run:"+held.ticket,held.pc);
      expect(first.status).toBe("queued");
      expect((await poll("before",true)).status).toBe(200);
      await client.query(`UPDATE browser_worker_queue_jobs SET status='needs_human',completed_at=clock_timestamp(),
        lease_token_hash=NULL,lease_expires_at=NULL,result_hash=repeat('d',64),
        result='{"status":"needs_human","reason":"chrome_profile_not_active"}' WHERE id=$1`,[first.requestId]);
      // A second ready ticket for the same PC, with no route of its own.
      const next=await add("https://www.linkedin.com/jobs/view/931003/",held.owner);
      await client.query("UPDATE browser_worker_queue_workers SET revoked_at=now() WHERE id=$1",[next.pc]);
      await client.query("DELETE FROM job_application_routes WHERE id=$1",[next.route]);
      await client.query("UPDATE jobs SET apply_url=$2,source_url=$2 WHERE id=$1",[next.job,destination+"?next=1"]);
      // The changed profile makes recovery retry the held ticket, now without route support.
      const response=await poll("after",false);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({manifest:{applicationId:next.ticket}});
    });
  });

  // One registered lab PC polling the real claim route for a candidate's ATS preparation work.
  async function labPoll(item:{owner:string;pc:string},destination:string) {
    const key="tbwq_"+createHash("sha256").update(randomUUID()).digest("hex");
    await db.client!.query("UPDATE browser_worker_queue_workers SET credential_hash=$2 WHERE id=$1",
      [item.pc,createHash("sha256").update(key).digest("hex")]);
    return async(routeSupport=true)=>{
      const response=await claimQueueRoute(new Request("http://127.0.0.1/api/browser-worker/v3/claims",{method:"POST",
        headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},
        body:JSON.stringify({profiles:[{candidateId:item.owner,profileRef:item.owner,profileVersion:"lab-profile"}],
          atsPreparationOnly:true,atsPreparationOrigins:[new URL(destination).origin],
          ...(routeSupport&&{applicationRouteSupport:1})})}));
      expect([200,204]).toContain(response.status);
      return response.status===200 ? (await response.json()).manifest.applicationId as string : null;
    };
  }

  it.each([["Indeed","https://www.indeed.com/viewjob?jk=0000000000932001"],
    ["Glassdoor","https://www.glassdoor.com/job-listing/engineer?jl=932002"],
    ["LinkedIn","https://www.linkedin.com/jobs/view/932003/"]])(
    "discovers a backlog %s posting by its verified destination",async(_board,source)=>{
    const client=db.client!;
    await withObservationsOff(async({add,destination})=>{
      const item=await add(source);
      const poll=await labPoll(item,destination);
      // A PC without route support cannot take it, and the hold stays retryable.
      expect(await poll(false)).toBeNull();
      expect((await client.query("SELECT reason FROM browser_worker_queue_handoffs WHERE application_id=$1",[item.ticket]))
        .rows).toEqual([{reason:"employer_worker_unavailable"}]);
      expect(await poll()).toBe(item.ticket);
      expect((await client.query(`SELECT job_url,application_route_id,browser_policy->>'kind' AS kind
        FROM browser_worker_queue_jobs WHERE application_id=$1`,[item.ticket])).rows)
        .toEqual([{job_url:destination,application_route_id:item.route,kind:"ats_preparation"}]);
    });
  });

  it("reports an unsupported verified destination as routing would",async()=>{
    const client=db.client!;
    await withObservationsOff(async({add})=>{
      const item=await add("https://www.indeed.com/viewjob?jk=0000000000932004",undefined,
        "https://careers.unsupported.example/jobs/932004");
      const key="tbwq_"+createHash("sha256").update(randomUUID()).digest("hex");
      await client.query("UPDATE browser_worker_queue_workers SET credential_hash=$2 WHERE id=$1",
        [item.pc,createHash("sha256").update(key).digest("hex")]);
      // A full (not preparation-only) poll also assesses tickets with no usable policy.
      expect(await discoverReviewedTicket(new Request("http://127.0.0.1/claims",{headers:{Authorization:"Bearer "+key}}),
        {profiles:[{candidateId:item.owner}]})).toBe(false);
      expect((await client.query("SELECT reason FROM browser_worker_queue_handoffs WHERE application_id=$1",[item.ticket]))
        .rows).toEqual([{reason:"application_route_platform_not_qualified"}]);
    });
  });

  it("hands a reset Indeed ticket to a PC by its verified destination",async()=>{
    const client=db.client!;
    await withObservationsOff(async({add,destination})=>{
      const item=await add("https://www.indeed.com/viewjob?jk=0000000000932005");
      const poll=await labPoll(item,destination);
      const first=await routeAiApplyTicket(item.ticket,actor,"reset-routed:"+item.ticket,item.pc);
      expect(first.status).toBe("queued");
      await client.query(`UPDATE browser_worker_queue_jobs SET status='needs_human',attempt=1,completed_at=clock_timestamp(),
        result='{"status":"needs_human","reason":"unsupported_open_control"}',result_hash=repeat('d',64) WHERE id=$1`,[first.requestId]);
      const {details}=await read(item.ticket);
      expect(await resetAiApplyActivity(item.ticket,actor,
        {runId:details.requestId??details.routingEventId??null,createdAt:details.createdAt}))
        .toMatchObject({status:"queued",requestId:null});
      expect(await poll(false)).toBeNull();
      // The PC without route support must leave the reset waiting, not consume it.
      expect((await client.query("SELECT reason FROM browser_worker_queue_handoffs WHERE application_id=$1",[item.ticket]))
        .rows).toEqual([{reason:"staff_reset_waiting_worker"}]);
      expect(await poll()).toBe(item.ticket);
    });
  });

  it("groups unknown employer metadata before a worker request without opening candidate resources",async()=>{
    const {explainPreparation}=await import("@/server/services/aiApplyRoutingService");
    const client=db.client!;
    const previous=process.env.AI_APPLY_PORTAL_INSPECTION_V1,books=process.env.AI_APPLY_PORTAL_PLAYBOOKS_ENABLED;
    vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","true");
    try {
      await withGuardedRoutes(async({add})=>{
        const origin="https://careers.example.org";
        const a=await add("https://www.linkedin.com/jobs/view/927111/");
        const b=await add("https://www.linkedin.com/jobs/view/927112/");
        const c=await add("https://www.linkedin.com/jobs/view/927113/");
        const other=await add("https://www.linkedin.com/jobs/view/927114/");
        for(const [item,target] of [
          [a,origin+"/tenant-a/jobs/910001"],[b,origin+"/tenant-a/jobs/910002"],
          [c,"https://apply.indeed.com/jobs/910003"],[other,origin+"/tenant-b/jobs/910004"],
        ] as const) {
          await client.query("UPDATE ai_apply_portal_grants SET revoked_at=now() WHERE application_id=$1",[item.ticket]);
          await client.query("UPDATE job_application_routes SET destination_url=$2,destination_platform_id=NULL WHERE id=$1",[item.route,target]);
        }
        const dispatch=(f:typeof a)=>routeAiApplyTicket(f.ticket,actor,randomUUID(),f.pc);
        const cases=async()=>(await client.query("SELECT * FROM portal_discovery_cases WHERE origin=$1",[origin])).rows;
        vi.stubEnv("AI_APPLY_PORTAL_INSPECTION_V1",undefined);
        expect((await dispatch(a)).reason).toBe("portal_permission_required");
        vi.stubEnv("AI_APPLY_PORTAL_INSPECTION_V1","true");
        expect((await explainPreparation(a.ticket)).reason).toBe("portal_discovery_needed");
        expect(await cases()).toHaveLength(0);
        const clients=[new Client({connectionString:url}),new Client({connectionString:url})];
        try {
          for(const x of clients){await x.connect();await x.query("SET search_path="+schema+",public");}
          const attempts=await Promise.all([a,b].map((x,i)=>connectionContext.run(clients[i],()=>dispatch(x))));
          for(const attempt of attempts) expect(attempt).toMatchObject({reason:"portal_discovery_needed",requestId:null});
        } finally {await Promise.all(clients.map(x=>x.end()));}
        expect((await dispatch(a)).requestId).toBeNull();
        const rows=await cases();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({owner_label:"Portal Operations",first_queue_job_id:null,status:"open",case_type:"novel_route"});
        expect(JSON.stringify([rows[0].route_prefix,rows[0].evidence])).not.toMatch(/91000|tenant-a|candidate|linkedin/i);
        expect(await explainPreparation(a.ticket)).toMatchObject({owner:"Portal Operations",portalCaseId:rows[0].id});
        const oldView=process.env.AI_APPLY_HANDOFF_VIEW_V1;
        try{
          vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1","true");
          for(const ticket of [a.ticket,b.ticket]){
            expect(await readHandoff(ticket)).toMatchObject({requestId:null,routingEventId:null,
              handoff:{caseId:rows[0].id,caseOwner:"Portal Operations",stage:"portal_review",canOpenCase:false}});
            expect((await readHandoff(ticket,true)).handoff).toMatchObject({caseId:rows[0].id,canOpenCase:true});
            expect((await read(ticket)).details).toBeNull();
            expect(await matchesHandoff(ticket,"portal_review")).toBe(true);
          }
        }finally{vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1",oldView);}
        expect((await client.query("SELECT id FROM portal_discovery_case_occurrences WHERE case_id=$1",[rows[0].id])).rows).toHaveLength(2);
        expect((await client.query("SELECT id FROM portal_discovery_case_events WHERE case_id=$1",[rows[0].id])).rows).toHaveLength(1);
        await dispatch(other);
        expect(await cases()).toHaveLength(2);
        expect((await dispatch(c)).requestId).toBeNull();
        expect((await client.query("SELECT id FROM portal_discovery_cases WHERE origin='https://apply.indeed.com'")).rows).toHaveLength(0);
        expect((await client.query("SELECT id FROM browser_worker_queue_jobs WHERE application_id=ANY($1::uuid[])",
          [[a.ticket,b.ticket,c.ticket,other.ticket]])).rows).toHaveLength(0);
      });
    } finally {
      vi.stubEnv("AI_APPLY_PORTAL_INSPECTION_V1",previous);
      vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED",books);
    }
  });

  it.each(["applied","review expired","uncertain"])("blocks cross-source repeat after %s without reusing a second candidate",async state=>{
    await withGuardedRoutes(async({add,destination})=>{
      const client=db.client!;
      const a=await add("https://www.linkedin.com/jobs/view/927811/");
      const b=await add("https://www.indeed.com/viewjob?jk=0000000000927812",a.owner,destination+"?alternate=1");
      if (state==="applied") {
        await client.query("UPDATE applications SET applied_at=now() WHERE id=$1",[a.ticket]);
      } else {
        const queued=await routeAiApplyTicket(a.ticket,actor,randomUUID(),a.pc);
        expect(queued.status).toBe("queued");
        if(state==="review expired") await client.query(`UPDATE browser_worker_queue_jobs SET status='prepared',attempt=1,
          completed_at=now(),lease_expires_at=now()-interval '1 minute',
          result='{"status":"prepared","reason":"final_review_ready"}',result_hash=repeat('d',64) WHERE id=$1`,[queued.requestId]);
        else {
          await client.query(`UPDATE browser_worker_queue_jobs SET status='failed',attempt=1,completed_at=now(),
            result='{"status":"failed","reason":"partner_timeout"}',result_hash=repeat('d',64) WHERE id=$1`,[queued.requestId]);
          await client.query(`INSERT INTO browser_worker_submission_attempts(request_id,application_id,provider,receipt_public_key,
            facts_digest,expires_at,status) VALUES($1,$2,'fixture','fixture',repeat('a',64),now()+interval '5 minutes','submission_unknown')`,
            [queued.requestId,a.ticket]);
        }
      }
      await client.query("UPDATE ai_apply_portal_grants SET revoked_at=now() WHERE application_id=$1",[a.ticket]);
      const {explainPreparation}=await import("@/server/services/aiApplyRoutingService");
      expect((await explainPreparation(b.ticket)).reason).toBe("application_route_duplicate");
      expect((await client.query("SELECT id FROM job_application_route_cases WHERE route_id=$1",[b.route])).rows).toHaveLength(0);
      expect(await routeAiApplyTicket(b.ticket,actor,randomUUID(),b.pc)).toMatchObject({reason:"application_route_duplicate",requestId:null});
    });
  });

  it.each(["changed source","stale","job changed","shared destination","conflicting observation","version changed","untrusted evidence"])
  ("holds disputed routes once for staff on %s",async change=>{
    await withGuardedRoutes(async({add,destination})=>{
      const a=await add("https://www.linkedin.com/jobs/view/928811/");
      const client=db.client!;
      if(change==="shared destination") await add("https://www.indeed.com/viewjob?jk=0000000000928822",a.owner,destination,"JR999909");
      if(change==="changed source") await client.query("UPDATE jobs SET source_url=source_url||'?source=other' WHERE id=$1",[a.job]);
      if(change==="job changed") await client.query("UPDATE jobs SET location='Boston' WHERE id=$1",[a.job]);
      if(change==="stale") await client.query("UPDATE job_application_routes SET destination_status='stale' WHERE id=$1",[a.route]);
      if(change==="version changed") await client.query("UPDATE job_application_routes SET route_version=2 WHERE id=$1",[a.route]);
      if(change==="untrusted evidence") await client.query("UPDATE job_application_routes SET evidence_source='extension' WHERE id=$1",[a.route]);
      if(change==="conflicting observation") await client.query(`INSERT INTO job_application_route_cases(route_id,job_id,posting_key,reason_code)
        SELECT id,job_id,posting_key,'conflicting_route_observation' FROM job_application_routes WHERE id=$1`,[a.route]);
      for(let i=0;i<2;i++) {
        const result=await routeAiApplyTicket(a.ticket,actor,randomUUID(),a.pc);
        expect(result).toMatchObject({status:"routing_blocked",reason:"application_route_identity_review",requestId:null});
      }
      const cases=await client.query("SELECT status,reason_code FROM job_application_route_cases WHERE route_id=$1",[a.route]);
      expect(cases.rows).toHaveLength(1);
      expect(cases.rows[0].status).toBe("open");
      if(change==="conflicting observation") expect(cases.rows[0].reason_code).toBe("conflicting_route_observation");
      expect((await client.query("SELECT * FROM browser_worker_queue_jobs WHERE application_id=$1",[a.ticket])).rows).toHaveLength(0);
    });
  });

  // A ticket Muse stops on goes to AE Queue and, when nothing speaks against it, to the lab worker once.
  describe("Muse-stuck tickets and the lab worker", () => {
    const origin = "https://job-boards.greenhouse.io";
    const reason = "CAPTCHA blocked the form, so nothing was submitted";
    const staff = { userId: actor, name: "Fixture staff" };
    const muse = { userId: actor, name: "MUSE1" };
    const handover = () => import("@/server/services/museHandoverService");
    const museQueue = () => import("@/server/services/museQueueService");
    let serial = 1000;

    beforeAll(async () => {
      for (const file of ["224_muse_apply_queue", "225_muse_claims"]) {
        await db.client!.query(await readFile("sql/neon_fixes/" + file + ".sql", "utf8"));
      }
      await db.client!.query(`ALTER TABLE applications ADD COLUMN IF NOT EXISTS application_stage_changed_at timestamptz,
        ADD COLUMN IF NOT EXISTS application_stage_changed_by_user_id uuid, ADD COLUMN IF NOT EXISTS application_stage_changed_by_name text,
        ADD COLUMN IF NOT EXISTS ae_stage_updated_at timestamptz, ADD COLUMN IF NOT EXISTS ae_stage_updated_by_user_id uuid,
        ADD COLUMN IF NOT EXISTS ae_stage_updated_by_name text, ADD COLUMN IF NOT EXISTS updated_at timestamptz,
        ADD COLUMN IF NOT EXISTS proof_url text;
        ALTER TABLE jobs ADD COLUMN IF NOT EXISTS description_text text;
        ALTER TABLE application_resume_versions ADD COLUMN IF NOT EXISTS release_receipt jsonb;
        CREATE TABLE IF NOT EXISTS very_large_companies(match_name text PRIMARY KEY, name text, added_by uuid);
        INSERT INTO very_large_companies(match_name,name) VALUES('amazon','Amazon') ON CONFLICT DO NOTHING`);
      // The queue listing reads more than routing does. An earlier test adds these when the whole file runs.
      await db.client!.query(`ALTER TABLE candidates ADD COLUMN IF NOT EXISTS resume_url text, ADD COLUMN IF NOT EXISTS resume_filename text,
        ADD COLUMN IF NOT EXISTS avatar_url text;
        ALTER TABLE jobs ADD COLUMN IF NOT EXISTS work_mode text,
        ADD COLUMN IF NOT EXISTS job_category text, ADD COLUMN IF NOT EXISTS category_relevance_score numeric, ADD COLUMN IF NOT EXISTS eligibility_restricted boolean,
        ADD COLUMN IF NOT EXISTS requires_citizenship boolean, ADD COLUMN IF NOT EXISTS citizenship_countries text[], ADD COLUMN IF NOT EXISTS export_control_restricted boolean,
        ADD COLUMN IF NOT EXISTS eligibility_restriction_evidence jsonb;
        ALTER TABLE applications ADD COLUMN IF NOT EXISTS priority text, ADD COLUMN IF NOT EXISTS assigned_by text, ADD COLUMN IF NOT EXISTS assigned_by_user_id uuid,
        ADD COLUMN IF NOT EXISTS assignment_note text, ADD COLUMN IF NOT EXISTS assignment_due_at date, ADD COLUMN IF NOT EXISTS review_note text,
        ADD COLUMN IF NOT EXISTS reviewed_at timestamptz, ADD COLUMN IF NOT EXISTS next_action text, ADD COLUMN IF NOT EXISTS notes text, ADD COLUMN IF NOT EXISTS proof_url text,
        ADD COLUMN IF NOT EXISTS proof_filename text, ADD COLUMN IF NOT EXISTS proof_uploaded_at timestamptz, ADD COLUMN IF NOT EXISTS ae_stage_updated_at timestamptz,
        ADD COLUMN IF NOT EXISTS ae_stage_updated_by_user_id uuid, ADD COLUMN IF NOT EXISTS ae_stage_updated_by_name text, ADD COLUMN IF NOT EXISTS ae_reviewed_by_name text,
        ADD COLUMN IF NOT EXISTS ae_applied_by_user_id uuid, ADD COLUMN IF NOT EXISTS ae_applied_by_name text, ADD COLUMN IF NOT EXISTS application_stage_changed_at timestamptz,
        ADD COLUMN IF NOT EXISTS resume_generation_status text, ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();
        ALTER TABLE application_ai_workflows ADD COLUMN IF NOT EXISTS application_id uuid, ADD COLUMN IF NOT EXISTS status text, ADD COLUMN IF NOT EXISTS current_stage text,
        ADD COLUMN IF NOT EXISTS updated_at timestamptz, ADD COLUMN IF NOT EXISTS created_at timestamptz;
        ALTER TABLE application_resume_versions ADD COLUMN IF NOT EXISTS title text, ADD COLUMN IF NOT EXISTS base_resume_id uuid, ADD COLUMN IF NOT EXISTS one_page_fit_score numeric,
        ADD COLUMN IF NOT EXISTS page_fit_metrics jsonb, ADD COLUMN IF NOT EXISTS updated_at timestamptz;
        CREATE TABLE IF NOT EXISTS application_ai_artifacts(id uuid, workflow_id uuid, automation_id text, created_at timestamptz, data jsonb);`);
      await db.client!.query(await readFile("sql/neon_fixes/137_application_resume_qc.sql", "utf8"));
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "true");
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", JSON.stringify([{ portal: "greenhouse", origin }]));
    });
    afterAll(() => {
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", undefined);
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", undefined);
      vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER", undefined);
    });

    /** A reviewed ticket with no worker run, held by Muse, with its own candidate and lab PC. */
    async function museTicket(options: { url?: string; siteOrigin?: string; easyApply?: boolean } = {}) {
      const client = db.client!;
      const owner = randomUUID(), posting = randomUUID(), ticket = randomUUID(), version = randomUUID(), lane = randomUUID();
      const pc = randomUUID(), workerKey = "tbwq_" + createHash("sha256").update(randomUUID()).digest("hex");
      const siteOrigin = options.siteOrigin ?? origin;
      const url = options.url ?? `${siteOrigin}/acme/jobs/${++serial}`;
      await client.query("INSERT INTO candidates VALUES($1,'active','applying','Muse candidate')", [owner]);
      await client.query("INSERT INTO jobs(id,company,title,apply_url,source_url,is_active) VALUES($1,'Muse employer','Engineer',$2,null,true)", [posting, url]);
      if (options.easyApply) await client.query(`INSERT INTO job_easy_apply_checks(job_id,posting_key,mode,checked_by_user_id)
        VALUES($1,'linkedin:5550002','native',$2)`, [posting, actor]);
      await client.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,
          tailored_resume_version_id,ae_reviewed_at,ae_reviewed_by_user_id)
        VALUES($1,$2,$3,'ready_for_muse','ready_for_muse','in_progress','approved',$4,now(),$5)`, [ticket, owner, posting, version, actor]);
      await client.query("INSERT INTO target_jobs VALUES($1,$2,$3)", [lane, owner, posting]);
      await client.query("INSERT INTO application_resume_versions VALUES($1,$2,$3,$4,$5,NULL,'approved')", [version, owner, ticket, posting, lane]);
      const exportId = randomUUID(), workflow = randomUUID();
      await client.query(`INSERT INTO application_resume_exports VALUES($1,$2,$3,'created','pdf',$4,60,'sharepoint',
        'https://files.example/muse.pdf','muse.pdf',now(),now())`, [exportId, ticket, version, "c".repeat(64)]);
      // The Muse queue only takes a ticket whose approved résumé has a release receipt.
      await client.query("UPDATE applications SET ai_workflow_id=$2 WHERE id=$1", [ticket, workflow]);
      await client.query(`UPDATE application_resume_versions SET workflow_id=$2,
        release_receipt=jsonb_build_object('exportId',$3::text,'pdfHash',$4::text) WHERE id=$1`, [version, workflow, exportId, "c".repeat(64)]);
      await client.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,advertised_candidate_ids,ats_preparation_origins)
        VALUES($1,'Muse fallback PC',$2,$3,ARRAY[$4::uuid],ARRAY[$5::text])`,
      [pc, createHash("sha256").update(workerKey).digest("hex"), actor, owner, siteOrigin]);
      const stuck = async (why = reason) => (await museQueue()).moveMuseStage(ticket, "grunter_apply", muse, why);
      const claimAsMuse = () => client.query("INSERT INTO muse_claims(application_id,muse_number) VALUES($1,1)", [ticket]);
      await claimAsMuse();
      const stage = async () => (await client.query("SELECT application_stage AS stage FROM applications WHERE id=$1", [ticket])).rows[0].stage;
      const runs = async () => (await client.query("SELECT id,status,attempt FROM browser_worker_queue_jobs WHERE application_id=$1 ORDER BY created_at", [ticket])).rows;
      const waiting = async () => (await client.query("SELECT reason FROM browser_worker_queue_handoffs WHERE application_id=$1", [ticket])).rows;
      const poll = () => pollResetPool(workerKey, owner, siteOrigin, "muse-profile", true);
      const worker = { key: workerKey, pc };
      return { owner, posting, ticket, version, pc, url, worker, stuck, stage, runs, waiting, poll, claimAsMuse };
    }
    type MuseFixture = Awaited<ReturnType<typeof museTicket>>;
    const blockerOf = async (ticket: string) => (await (await handover()).handoverBlockers([ticket])).get(ticket);
    const stop = async (f: MuseFixture, claim: NonNullable<Awaited<ReturnType<typeof pollResetPool>>>, why: string) =>
      recordBrowserQueueResult(new Request("http://127.0.0.1/result", { headers: {
        Authorization: "Bearer " + f.worker.key, "x-browser-worker-lease": claim.leaseToken } }), claim.requestId,
      { status: "needs_human", reason: why });

    async function freshReview() {
      const f = await museTicket();
      await (await museQueue()).releaseMuseTicket(f.ticket);
      await db.client!.query("UPDATE applications SET application_stage='ready_for_application',ae_stage='ready_for_application' WHERE id=$1", [f.ticket]);
      await db.client!.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by) VALUES($1,$2)", [f.ticket, actor]);
      await db.client!.query("UPDATE browser_worker_queue_workers SET last_seen_at=now() WHERE id=$1", [f.pc]);
      return f;
    }

    describe("Apply Desk", () => {
      const desk = () => import("@/server/services/applyDesk");
      beforeAll(async () => {
        vi.stubEnv("AI_APPLY_DESK_ENABLED","true");
        vi.stubEnv("ACCOUNT_RECOVERY_ENABLED","false");
        await db.client!.query("CREATE TABLE IF NOT EXISTS extension_api_keys(id uuid PRIMARY KEY)");
        for(const file of ["163_candidate_employer_account_ledger","168_candidate_employer_credentials",
          "171_ae_employer_credential_versions","177_employer_account_recovery","193_recovery_verification_link"]) {
          try { await db.client!.query(await readFile("sql/neon_fixes/"+file+".sql","utf8")); }
          catch(error) { await db.client!.query("ROLLBACK"); throw error; }
        }
      });
      afterAll(() => {
        vi.stubEnv("AI_APPLY_DESK_ENABLED",undefined);
        vi.stubEnv("ACCOUNT_RECOVERY_ENABLED",undefined);
      });

      async function fixture() {
        const f = await freshReview();
        await db.client!.query("DELETE FROM browser_worker_queue_handoffs WHERE application_id=$1",[f.ticket]);
        await db.client!.query("UPDATE candidates SET email='test@example.test' WHERE id=$1",[f.owner]);
        return f;
      }

      it("includes assigned Ready and returned tickets without taking an active Muse claim",async()=>{
        const {deskDetail,deskInbox,deskConfirm}=await desk();
        const a=await fixture(), b=await museTicket(), ae=randomUUID();
        const client=db.client!;
        await client.query("INSERT INTO profiles(user_id,role) VALUES($1,'application_engineer')",[ae]);
        await client.query("UPDATE applications SET assigned_to_user_id=$1 WHERE id=ANY($2::uuid[])",[ae,[a.ticket,b.ticket]]);
        expect((await deskInbox(ae)).tickets.map(t=>t.application_id)).toEqual([a.ticket]);
        await expect(deskDetail(ae,b.ticket)).rejects.toMatchObject({status:404});
        await expect(deskConfirm(ae,b.ticket,"a".repeat(64))).rejects.toMatchObject({status:404});
        const old=process.env.AI_APPLY_MUSE_STUCK_HANDOVER;
        vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER","true");
        try {
          await b.stuck("Submission may have succeeded. Private fixture text.");
          expect((await deskInbox(ae)).tickets).toHaveLength(2);
          expect((await deskInbox(ae,10,undefined,"ready")).tickets.map(t=>t.application_id)).toEqual([a.ticket]);
          expect((await deskInbox(ae,10,undefined,"returned")).tickets.map(t=>t.application_id)).toEqual([b.ticket]);
          await expect(deskInbox(ae,10,undefined,"other")).rejects.toMatchObject({status:400});
          const hold=await deskDetail(ae,b.ticket);
          expect(hold).toMatchObject({owner:"ae",decision:"ae_return",queue:"returned",blocker:"may_be_submitted",can_prepare:false});
          expect(JSON.stringify(hold)).not.toContain("Private fixture text");
          await expect(deskConfirm(ae,b.ticket,hold.revision)).rejects.toMatchObject({status:409});
          expect(await b.runs()).toHaveLength(0);
        } finally {vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER",old);}
      });

      it("pins each ticket to its own candidate PC and refuses stale, ambiguous or unavailable assignments",async()=>{
        const {deskDetail,deskConfirm,deskStaffPreview}=await desk();
        const a=await fixture(),b=await fixture(),client=db.client!;
        const first=await deskStaffPreview(actor,a.ticket);
        expect(first).toMatchObject({worker:a.pc,lab_profile:"registered",can_prepare:true});
        expect(await deskStaffPreview(actor,b.ticket)).toMatchObject({worker:b.pc,can_prepare:true});
        await client.query("UPDATE browser_worker_queue_workers SET advertised_candidate_ids=ARRAY[$2::uuid,$3::uuid] WHERE id=$1",[b.pc,b.owner,a.owner]);
        expect(await deskDetail(actor,a.ticket)).toMatchObject({decision:"ambiguous_pc",can_prepare:false});
        await expect(deskConfirm(actor,a.ticket,first.revision)).rejects.toMatchObject({status:409});
        await client.query("UPDATE browser_worker_queue_workers SET advertised_candidate_ids=ARRAY[$2::uuid] WHERE id=$1",[b.pc,b.owner]);
        await client.query("UPDATE browser_worker_queue_workers SET last_seen_at=now()-interval '10 minutes' WHERE id=$1",[a.pc]);
        expect(await deskDetail(actor,a.ticket)).toMatchObject({decision:"capacity",can_prepare:false});
        await expect(deskConfirm(actor,a.ticket,first.revision)).rejects.toMatchObject({status:409});
        await client.query("UPDATE browser_worker_queue_workers SET last_seen_at=now() WHERE id=$1",[a.pc]);
        for (const item of [a,b]) await deskConfirm(actor,item.ticket,(await deskDetail(actor,item.ticket)).revision);
        for (const item of [b,a]) {
          expect(await item.poll()).toMatchObject({manifest:{applicationId:item.ticket}});
          const result=await client.query("SELECT worker_id,candidate_id FROM browser_worker_queue_jobs WHERE application_id=$1",[item.ticket]);
          expect(result.rows).toEqual([{worker_id:item.pc,candidate_id:item.owner}]);
        }
      });

      it("keeps automatic returns on their dedicated PC, including a duplicate registration before pickup",async()=>{
        const {deskDetail}=await desk();
        const a=await museTicket(), b=await museTicket(), client=db.client!;
        const old=process.env.AI_APPLY_MUSE_STUCK_HANDOVER;
        vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER","true");
        try {
          await a.stuck();
          expect(await deskDetail(actor,a.ticket)).toMatchObject({queue:"returned",decision:"waiting_lab",owner:"lab",can_prepare:false});
          await client.query("UPDATE browser_worker_queue_workers SET advertised_candidate_ids=ARRAY[$2::uuid,$3::uuid] WHERE id=$1",[b.pc,b.owner,a.owner]);
          expect(await deskDetail(actor,a.ticket)).toMatchObject({decision:"ambiguous_pc",can_prepare:false});
          expect(await a.poll()).toBeNull();
          expect(await a.runs()).toHaveLength(0);
          await client.query("UPDATE browser_worker_queue_workers SET advertised_candidate_ids=ARRAY[$2::uuid] WHERE id=$1",[b.pc,b.owner]);
          expect(await b.poll()).toBeNull();
          expect(await a.poll()).toMatchObject({manifest:{applicationId:a.ticket}});
          expect(await a.runs()).toHaveLength(1);
        } finally {vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER",old);}
      });

      it("checks public URLs, restricts staff access and rejects stale ownership even under lock", async () => {
        const {deskDetail,deskConfirm,deskCheckLink,deskInbox} = await desk();
        const f = await fixture();
        const ae = randomUUID();
        await db.client!.query("INSERT INTO profiles(user_id,role) VALUES($1,'application_engineer')",[ae]);
        await expect(deskDetail(ae,f.ticket)).rejects.toMatchObject({status:404});
        expect(await deskCheckLink(actor,f.ticket,f.url)).toMatchObject({match:"saved_posting",eligible_site:true});
        expect(await deskCheckLink(actor,f.ticket,f.url+"1")).toMatchObject({match:"unverified"});
        await expect(deskCheckLink(actor,f.ticket,"http://localhost")).rejects.toMatchObject({status:400});
        const preview=await deskDetail(actor,f.ticket);
        expect(preview).toMatchObject({can_prepare:true,decision:"prepare",owner:"ae"});
        await db.client!.query("UPDATE applications SET assigned_to_user_id=$2 WHERE id=$1",[f.ticket,ae]);
        expect((await deskInbox(ae)).tickets.map(t=>t.application_id)).toContain(f.ticket);
        expect((await deskDetail(actor,f.ticket)).decision).toBe("assigned_elsewhere");
        expect(await deskDetail(ae,f.ticket)).toMatchObject({can_prepare:true,assigned_to_me:true});
        await expect(deskConfirm(actor,f.ticket,preview.revision)).rejects.toMatchObject({status:409});
        const raced=await routeAiApplyTicket(f.ticket,actor,"desk:"+preview.revision,f.pc,false,false,undefined,undefined,
          "ae",[origin],{deskRevision:preview.revision});
        expect(raced.reason).toBe("staff_handoff_changed");
        expect(await f.runs()).toHaveLength(0);
        expect(await f.waiting()).toHaveLength(0);
      });

      it("requires a mapped OAuth staff member and a separate same-origin dashboard confirmation", async()=>{
        const f=await fixture();
        const {POST}=await import("@/app/api/mcp/apply-desk/route");
        const {GET}=await import("@/app/.well-known/oauth-protected-resource/api/mcp/apply-desk/route");
        const dashboard=await import("@/app/api/ai-apply-queue/desk/[id]/route");
        const issuer="https://issuer.example.test";
        const origin="https://talent.example.test";
        const resource=origin+"/api/mcp/apply-desk";
        const config:Record<string,string>={APPLY_DESK_ORIGIN:origin,APPLY_DESK_ISSUER:issuer,APPLY_DESK_INTROSPECTION_ID:"fixture",
          APPLY_DESK_INTROSPECTION_SECRET:"synthetic",APPLY_DESK_INTROSPECTION_URL:issuer+"/introspect",
          APPLY_DESK_ACTORS:JSON.stringify({tester:actor}),TALENTOS_BASE_URL:origin};
        const old=Object.fromEntries(Object.keys(config).map(k=>[k,process.env[k]]));
        for(const [key,value] of Object.entries(config)) vi.stubEnv(key,value);
        const token={active:true,sub:"tester",iss:issuer,aud:resource,exp:Date.now()/1000+120,scope:"apply-desk:read"};
        const lookup=vi.spyOn(globalThis,"fetch").mockImplementation(async()=>Response.json(token));
        const login=vi.spyOn(auth,"requireCurrentUser").mockResolvedValue({context:null,response:new NextResponse(null,{status:403})});
        const post=(method:string,params={},auth=true,clientOrigin?:string)=>POST(new Request(resource,{method:"POST",
          headers:{"content-type":"application/json",...(auth?{authorization:"Bearer fixture"}:{}),
            ...(clientOrigin===undefined?{}:{origin:clientOrigin})},
          body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})}));
        const call=async(name:string,args={})=>(await (await post("tools/call",{name,arguments:{application_id:f.ticket,...args}})).json()).result;
        const params={params:{id:f.ticket}};
        const confirm=(revision:string,from=origin,extra={})=>dashboard.POST(new Request(origin+"/api/ai-apply-queue/desk/"+f.ticket,
          {method:"POST",headers:{origin:from},body:JSON.stringify({confirm:true,revision,...extra})}),params);
        try {
          expect(await GET().json()).toMatchObject({resource,authorization_servers:[issuer]});
          expect((await post("initialize",{},false)).headers.get("www-authenticate")).toContain("oauth-protected-resource");
          for(const invalid of [{active:false},{aud:origin},{iss:origin},{sub:"unknown"},{scope:"write"},{exp:1}]) {
            lookup.mockResolvedValueOnce(Response.json({...token,...invalid}));
            expect((await post("initialize")).status).toBe(401);
          }
          expect((await (await post("initialize",{protocolVersion:"2025-06-18"})).json()).result.protocolVersion).toBe("2025-06-18");
          const list=(await (await post("tools/list")).json()).result.tools;
          expect(list.map((t:{name:string})=>t.name)).toEqual(["get_apply_inbox","explain_apply_ticket","check_employer_link","get_account_status","preview_preparation"]);
          expect(list.every((t:{annotations:{readOnlyHint:boolean}})=>t.annotations.readOnlyHint)).toBe(true);
          expect((await call("check_employer_link",{url:f.url})).structuredContent.match).toBe("saved_posting");
          expect((await call("get_account_status")).structuredContent.account.access).toBe("no_automatic_access_indicated");
          expect((await call("explain_apply_ticket")).structuredContent.owner).toBe("ae");
          expect((await call("preview_preparation",{worker_id:f.pc})).isError).toBe(true);
          expect((await call("submit")).isError).toBe(true);
          const data=(await call("preview_preparation")).structuredContent;
          for(const clientOrigin of ["https://claude.ai","https://chatgpt.com"]) {
            expect((await post("tools/list",{},false,clientOrigin)).status).toBe(401);
            const response=await post("tools/call",{name:"preview_preparation",arguments:{application_id:f.ticket}},true,clientOrigin);
            const {result}=await response.json();
            expect(result.structuredContent).toEqual(data);
            expect(JSON.parse(result.content[0].text)).toEqual(data);
          }
          for(const badOrigin of ["https://claude.ai.example.test","http://claude.ai","null",""])
            expect((await post("tools/list",{},true,badOrigin)).status).toBe(403);
          expect(data.review_url).toBe(origin+"/ai-apply-queue/desk?applicationId="+f.ticket+"&revision="+data.revision);
          for(const forbidden of ["test@example.test",f.owner,f.pc,"candidate_name","leaseToken","encrypted_password"])
            expect(JSON.stringify(data)).not.toContain(forbidden);
          expect((await confirm(data.revision)).status).toBe(403);
          login.mockResolvedValue({context:{user:{id:actor},profile:{user_id:actor,role:"manager"}} as NonNullable<Awaited<ReturnType<typeof auth.requireCurrentUser>>["context"]>,response:null});
          expect((await confirm(data.revision,issuer)).status).toBe(403);
          expect((await confirm(data.revision,"https://claude.ai")).status).toBe(403);
          expect((await confirm(data.revision,"https://chatgpt.com")).status).toBe(403);
          expect((await confirm(data.revision,origin,{submit:true})).status).toBe(400);
          const view=await dashboard.GET(new Request(origin),params);
          expect(await view.json()).toMatchObject({revision:data.revision,candidate_id:f.owner,worker:f.pc});
          expect(await f.runs()).toHaveLength(0);
          const accepted=await confirm(data.revision);
          expect(accepted.status).toBe(200);
          expect(await accepted.json()).toMatchObject({status:"queued"});
          expect((await call("preview_preparation")).structuredContent.review_url).toBeNull();
          expect(await f.runs()).toHaveLength(1);
          expect(lookup.mock.calls.every(([target])=>String(target)===issuer+"/introspect")).toBe(true);
        } finally {
          lookup.mockRestore(); login.mockRestore();
          for(const [key,value] of Object.entries(old)) vi.stubEnv(key,value);
        }
      });

      it("serializes simultaneous confirmations from separate connections",async()=>{
        const {deskDetail,deskConfirm}=await desk();
        const f=await fixture();
        const preview=await deskDetail(actor,f.ticket);
        const second=new Client({connectionString:url});
        await second.connect();
        try {
          await second.query("SET search_path TO "+schema+",public");
          const run=()=>deskConfirm(actor,f.ticket,preview.revision);
          const confirmed=await Promise.allSettled([run(),connectionContext.run(second,run)]);
          const successes=confirmed.filter(r=>r.status==="fulfilled");
          expect(successes.length).toBeGreaterThan(0);
          expect(new Set(successes.map(r=>r.status==="fulfilled" && r.value.request_id)).size).toBe(1);
          for(const result of confirmed) if(result.status==="rejected") expect(result.reason).toMatchObject({status:409});
          expect(await f.runs()).toHaveLength(1);
        } finally { await second.end(); }
      });

      it("honors an existing reservation and a withdrawn PDF",async()=>{
        const {deskDetail,deskConfirm}=await desk();
        const f=await freshReview();
        expect((await deskDetail(actor,f.ticket)).decision).toBe("existing_handoff");
        const g=await fixture();
        const preview=await deskDetail(actor,g.ticket);
        await db.client!.query("UPDATE application_resume_versions SET status='draft' WHERE id=$1",[g.version]);
        expect((await deskDetail(actor,g.ticket)).decision).toBe("resume");
        await expect(deskConfirm(actor,g.ticket,preview.revision)).rejects.toMatchObject({status:409});
        expect(await g.runs()).toHaveLength(0);
      });

      it("queues once, hands off to the leased lab and keeps verification with humans",async()=>{
        const {deskDetail,deskConfirm} = await desk();
        const f=await fixture();
        const preview=await deskDetail(actor,f.ticket);
        const queued=await deskConfirm(actor,f.ticket,preview.revision);
        expect(await deskConfirm(actor,f.ticket,preview.revision)).toMatchObject({request_id:queued.request_id,replayed:true});
        const job=await f.poll();
        expect(job).toMatchObject({manifest:{applicationId:f.ticket},browserPolicy:{kind:"ats_preparation"}});
        expect(await deskDetail(actor,f.ticket)).toMatchObject({owner:"lab",decision:"working",can_prepare:false});
        await stop(f,job!,"captcha_required");
        const held=await deskDetail(actor,f.ticket);
        expect(held).toMatchObject({owner:"ae",decision:"verify",can_prepare:false});
        await expect(deskConfirm(actor,f.ticket,held.revision)).rejects.toMatchObject({status:409});
        expect(await f.runs()).toHaveLength(1);
      });

      it("only accepts a newer verified employer route and never falls back through a stale record",async()=>{
        const {deskDetail,deskCheckLink,deskConfirm}=await desk();
        const old=process.env.JOB_APPLICATION_ROUTES_ENABLED;
        vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED","verified-external");
        try {
          const f=await fixture();
          const source="https://www.linkedin.com/jobs/view/12345/";
          const client=db.client!;
          await client.query("UPDATE jobs SET source_url=$2 WHERE id=$1",[f.posting,source]);
          await client.query("UPDATE browser_worker_queue_workers SET application_route_support=true WHERE id=$1",[f.pc]);
          await client.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason) VALUES($1,$2,'application_route_unresolved')",[f.ticket,actor]);
          await client.query(`INSERT INTO job_application_routes(job_id,posting_key,source_url,route_kind,
              destination_url,destination_platform_id,destination_status,observation_method,evidence_source,observed_at,route_version)
              VALUES($1,job_application_posting_key($2),$2,'external',$3,'greenhouse','verified','verified_final_main_frame_url','background_verifier',now()-interval '1 hour',1)`,
            [f.posting,source,f.url]);
          expect(await deskDetail(actor,f.ticket)).toMatchObject({decision:"research",can_prepare:false});
          await client.query("UPDATE job_application_routes SET observed_at=now(),route_version=2 WHERE job_id=$1",[f.posting]);
          const view=await deskDetail(actor,f.ticket);
          expect(view).toMatchObject({decision:"prepare",change:"verified_route_after_stop",requisition:f.url.split("/").pop()});
          expect(await deskCheckLink(actor,f.ticket,f.url)).toMatchObject({match:"verified_route"});
          await client.query("UPDATE job_application_routes SET destination_status='stale',route_version=3 WHERE job_id=$1",[f.posting]);
          expect(await deskCheckLink(actor,f.ticket,f.url)).toMatchObject({match:"unverified",eligible_site:false});
          await expect(deskConfirm(actor,f.ticket,view.revision)).rejects.toMatchObject({status:409});
          expect(await f.runs()).toHaveLength(0);
          await client.query("UPDATE job_application_routes SET destination_status='verified',route_version=4 WHERE job_id=$1",[f.posting]);
          await deskConfirm(actor,f.ticket,(await deskDetail(actor,f.ticket)).revision);
          expect(await f.runs()).toHaveLength(1);
          expect(await f.waiting()).toHaveLength(0);
        } finally { vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED",old); }
      });

      it("honors durable hold, assignment, pause and current review presence",async()=>{
        const {deskDetail,deskConfirm}=await desk();
        const f=await fixture(),client=db.client!;
        const preview=await deskDetail(actor,f.ticket);
        const controls=await import("@/server/services/automationControls");
        const paused=vi.spyOn(controls,"isAiApplyPaused").mockResolvedValue(true);
        try {
          expect((await deskDetail(actor,f.ticket)).decision).toBe("paused");
          await expect(deskConfirm(actor,f.ticket,preview.revision)).rejects.toMatchObject({status:409});
        } finally {paused.mockRestore();}
        await client.query(`INSERT INTO ai_apply_manual_packets(application_id,candidate_id,job_id,owner_id,state)
          VALUES($1,$2,$3,$4,'manual')`,[f.ticket,f.owner,f.posting,actor]);
        expect((await deskDetail(actor,f.ticket)).decision).toBe("staff_hold");
        await expect(deskConfirm(actor,f.ticket,preview.revision)).rejects.toMatchObject({status:409});
        const g=await fixture();
        const queued=await deskConfirm(actor,g.ticket,(await deskDetail(actor,g.ticket)).revision);
        await client.query("UPDATE browser_worker_queue_jobs SET pickup_after=now()-interval '16 minutes' WHERE id=$1",[queued.request_id]);
        expect((await deskDetail(actor,g.ticket)).decision).toBe("inspect_queue");
        await client.query(`UPDATE browser_worker_queue_jobs SET status='prepared',attempt=1,
          completed_at=now()-interval '4 minutes',lease_token_hash=repeat('b',64),lease_expires_at=now()-interval '1 minute',
          result='{"status":"prepared","reason":"final_review_ready","manualReview":true}',result_hash=repeat('c',64)
          WHERE id=$1`, [queued.request_id]);
        expect((await deskDetail(actor,g.ticket)).decision).toBe("inspect_draft");
        await currentReviewPresence(queued.request_id);
        expect(await deskDetail(actor,g.ticket)).toMatchObject({decision:"review",owner:"ae",can_prepare:false,review_tab_current:true});
        await client.query("UPDATE browser_worker_queue_workers SET lab_controls=lab_controls-'reviewPresence' WHERE id=$1",[g.pc]);
        expect((await deskDetail(actor,g.ticket)).decision).toBe("inspect_draft");
      });

      it("fails closed on disabled rollout, matching openings and withdrawn pilot access",async()=>{
        const {deskDetail,deskConfirm,deskInbox}=await desk();
        const f=await fixture(),client=db.client!;
        const preview=await deskDetail(actor,f.ticket);
        const rollout=process.env.AI_APPLY_ROLLOUT;
        try {
          vi.stubEnv("AI_APPLY_DESK_ENABLED","false");
          await expect(deskInbox(actor)).rejects.toMatchObject({status:404});
          vi.stubEnv("AI_APPLY_DESK_ENABLED","true");
          vi.stubEnv("AI_APPLY_ROLLOUT","off");
          expect((await deskDetail(actor,f.ticket)).decision).toBe("outside_pilot");
          await expect(deskConfirm(actor,f.ticket,preview.revision)).rejects.toMatchObject({status:409});
        } finally {
          vi.stubEnv("AI_APPLY_DESK_ENABLED","true"); vi.stubEnv("AI_APPLY_ROLLOUT",rollout);
        }
        await client.query("INSERT INTO applications(id,candidate_id,job_id,application_stage,status) VALUES($1,$2,$3,'applied','applied')",
          [randomUUID(),f.owner,f.posting]);
        expect((await deskDetail(actor,f.ticket)).decision).toBe("duplicate");
        await expect(deskConfirm(actor,f.ticket,preview.revision)).rejects.toMatchObject({status:409});
      });

      it("shows a masked reset only after the leased worker opens it in the real account broker",async()=>{
        const {deskDetail,deskConfirm}=await desk();
        const {requestEmployerAccountRecovery}=await import("@/server/services/accountRecoveryBroker");
        const mailbox=await import("@/server/repositories/gmailIntegrationRepository");
        const crypto=await import("@/server/security/secretCrypto");
        const settings={ACCOUNT_RECOVERY_ENABLED:"true",ACCOUNT_RECOVERY_ORIGINS:origin,AI_APPLY_EMAIL_MOCK:""};
        const old=Object.fromEntries(Object.keys(settings).map(key=>[key,process.env[key]]));
        const available=vi.spyOn(crypto,"isEncryptionAvailable").mockReturnValue(true);
        const connected=vi.spyOn(mailbox,"hasActiveSharedGmailAccount").mockResolvedValue(true);
        const inbox=vi.spyOn(mailbox,"listActiveSharedGmailAccount").mockResolvedValue({
          id:randomUUID(),status:"active",email:"mailbox@example.test",
        } as NonNullable<Awaited<ReturnType<typeof mailbox.listActiveSharedGmailAccount>>>);
        for(const [key,value] of Object.entries(settings)) vi.stubEnv(key,value);
        try {
          const f=await fixture(), preview=await deskDetail(actor,f.ticket);
          expect(preview.account).toMatchObject({access:"worker_lease_required",status:null,operation:null});
          expect(inbox).not.toHaveBeenCalled();
          const queued=await deskConfirm(actor,f.ticket,preview.revision);
          const request=(token:string)=>new Request("http://127.0.0.1/",{headers:{Authorization:"Bearer "+f.worker.key,
            "x-browser-worker-lease":token}});
          const operation={origin,kind:"password_reset"};
          await expect(requestEmployerAccountRecovery(request("a".repeat(64)),queued.request_id,operation)).rejects.toThrow();
          const job=await f.poll();
          const open=()=>requestEmployerAccountRecovery(request(job!.leaseToken),job!.requestId,operation);
          const record=await open();
          expect(record.status).toBe("requested");
          const current=await deskDetail(actor,f.ticket);
          expect(current).toMatchObject({owner:"lab",can_prepare:false,account:{
            operation:"password_reset",status:"requested",recovery_in_progress:true}});
          for(const hidden of [job!.leaseToken,record.recoveryId,"@example.test",f.worker.key])
            expect(JSON.stringify(current)).not.toContain(hidden);
          await expect(open()).rejects.toMatchObject({status:409});
          expect(await f.runs()).toHaveLength(1);
        } finally {
          available.mockRestore(); connected.mockRestore(); inbox.mockRestore();
          for(const [key,value] of Object.entries(old))vi.stubEnv(key,value);
        }
      });

      it("only resumes the PDF blocker for the new approved release on this exact ticket",async()=>{
        const {deskDetail,deskConfirm}=await desk();
        const f=await fixture(),client=db.client!;
        await deskConfirm(actor,f.ticket,(await deskDetail(actor,f.ticket)).revision);
        await stop(f,(await f.poll())!,"approved_pdf_unavailable");
        expect(await deskDetail(actor,f.ticket)).toMatchObject({can_prepare:false,decision:"resume"});
        const next=randomUUID();
        await client.query(`INSERT INTO application_resume_exports VALUES($1,$2,$3,'created','pdf',$4,60,'sharepoint',
          'https://files.example/updated.pdf','updated.pdf',now(),now())`,[next,f.ticket,f.version,"d".repeat(64)]);
        expect((await deskDetail(actor,f.ticket)).decision).toBe("resume");
        await client.query(`UPDATE application_resume_versions SET
          release_receipt=jsonb_build_object('exportId',$2::text,'pdfHash',$3::text) WHERE id=$1`,[f.version,next,"d".repeat(64)]);
        const permitted=await deskDetail(actor,f.ticket);
        expect(permitted).toMatchObject({change:"new_approved_export",can_prepare:true});
        const queued=await deskConfirm(actor,f.ticket,permitted.revision);
        expect((await client.query("SELECT export_id,worker_id FROM browser_worker_queue_jobs WHERE id=$1",[queued.request_id])).rows)
          .toEqual([{export_id:next,worker_id:f.pc}]);
      });

      it("requires newer confirmed access for this candidate, login and origin after a sign-in stop",async()=>{
        const {deskDetail,deskConfirm} = await desk();
        const f=await fixture();
        await deskConfirm(actor,f.ticket,(await deskDetail(actor,f.ticket)).revision);
        const job=await f.poll();
        await stop(f,job!,"employer_sign_in_required");
        const seen=await deskDetail(actor,f.ticket);
        expect(seen).toMatchObject({decision:"account",can_prepare:false});
        await expect(deskConfirm(actor,f.ticket,seen.revision)).rejects.toMatchObject({status:409});
        const record=async (site:string,email:string,age:string) => db.client!.query(
          `INSERT INTO candidate_employer_credential_versions(id,candidate_id,login_email,portal_origin,confirmed_at,state,
            application_id,source,created_by_user_id,idempotency_key,encrypted_password)
            VALUES($1,$2,$3,$4,now()-$5::interval,'confirmed',$6,'ae_login',$7,gen_random_uuid(),'enc:fixture')`,
          [randomUUID(),f.owner,email,site,age,f.ticket,actor]);
        await record(origin,"test@example.test","1 hour");
        await record(origin,"else@example.test","0 seconds");
        await record("https://example.test","test@example.test","0 seconds");
        expect((await deskDetail(actor,f.ticket)).decision).toBe("account");
        await record(origin,"test@example.test","0 seconds");
        const changed=await deskDetail(actor,f.ticket);
        expect(changed).toMatchObject({change:"confirmed_login_after_stop",can_prepare:true});
        expect(JSON.stringify(changed)).not.toContain("test@example.test");
        const client=db.client!;
        await client.query(`INSERT INTO candidate_employer_credential_versions(id,candidate_id,login_email,portal_origin,state,
          application_id,source,created_by_user_id,idempotency_key,encrypted_password)
          VALUES($1,$2,'test@example.test',$3,'pending',$4,'ae_login',$5,gen_random_uuid(),'enc:fixture')`,
          [randomUUID(),f.owner,origin,f.ticket,actor]);
        expect((await deskDetail(actor,f.ticket)).decision).toBe("account");
        await expect(deskConfirm(actor,f.ticket,changed.revision)).rejects.toMatchObject({status:409});
        await client.query("UPDATE candidate_employer_credential_versions SET state='superseded' WHERE candidate_id=$1 AND state='pending'",[f.owner]);
        const other=await fixture();
        await deskConfirm(actor,other.ticket,(await deskDetail(actor,other.ticket)).revision);
        const otherRun=(await other.runs())[0];
        await client.query(`INSERT INTO employer_account_recovery_requests(id,candidate_id,portal_origin,kind,state,requested_at,
          application_id,request_id,worker_id,login_email,lease_token_hash)
          VALUES($1,$2,$3,'password_reset','requested',now(),$4,$5,$6,'test@example.test',repeat('d',64))`,
          [randomUUID(),f.owner,origin,other.ticket,otherRun.id,other.pc]);
        expect((await deskDetail(actor,f.ticket)).account).toMatchObject({recovery_in_progress:true,status:null,operation:null});
        await expect(deskConfirm(actor,f.ticket,changed.revision)).rejects.toMatchObject({status:409});
        await client.query("UPDATE employer_account_recovery_requests SET state='completed' WHERE candidate_id=$1",[f.owner]);
        await deskConfirm(actor,f.ticket,changed.revision);
        expect(await f.runs()).toHaveLength(2);
      });
    });

    describe("dedicated AE return sweep", () => {
      const poll = async (f: MuseFixture, busy = false, advance = true) => {
        if(advance) await db.client!.query(`UPDATE browser_worker_queue_workers SET
          lab_controls=coalesce(lab_controls,'{}')-'aeReturnRecheckAt' WHERE id=$1`,[f.pc]);
        const response = await claimQueueRoute(new Request("http://127.0.0.1/api/browser-worker/v3/claims", {
          method:"POST", headers:{Authorization:"Bearer "+f.worker.key,"Content-Type":"application/json"},
          body:JSON.stringify({profiles:[{candidateId:f.owner,profileRef:f.owner,profileVersion:"muse-profile",busy}],
            atsPreparationOnly:true, applicationRouteSupport:1,browserSubmissionOrigins:[],atsPreparationOrigins:[origin]}),
        }));
        if (response.status === 204) return null;
        const body = await response.json();
        expect({status:response.status,error:body.error}).toEqual({status:200,error:undefined});
        return body;
      };
      async function backlog(why = "The public employer form was unavailable; nothing was submitted") {
        const f = await museTicket();
        await db.client!.query("UPDATE candidates SET candidate_number=10057 WHERE id=$1",[f.owner]);
        await db.client!.query("UPDATE browser_worker_queue_workers SET label=$2 WHERE id=$1",[f.pc,process.env.AI_APPLY_RETURN_RECHECK_LAB_LABEL]);
        vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER","false");
        await f.stuck(why);
        vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER","true");
        return f;
      }
      const scopedTest = async (run:()=>Promise<void>) => {
        const old = process.env.AI_APPLY_MUSE_STUCK_HANDOVER;
        const ids = process.env.AI_APPLY_RETURN_RECHECK_CANDIDATES;
        const label = process.env.AI_APPLY_RETURN_RECHECK_LAB_LABEL;
        vi.stubEnv("AI_APPLY_RETURN_RECHECK_CANDIDATES","10057,10090");
        vi.stubEnv("AI_APPLY_RETURN_RECHECK_LAB_LABEL","Return sweep "+randomUUID());
        try {await run();} finally {
          vi.stubEnv("AI_APPLY_RETURN_RECHECK_CANDIDATES",ids);
          vi.stubEnv("AI_APPLY_RETURN_RECHECK_LAB_LABEL",label);
          vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER",old);
        }
      };
      it("picks up a previously blocked return once, only with a restored approved PDF",()=>scopedTest(async()=>{
        const f=await backlog();
        const client=db.client!;
        await client.query("UPDATE application_resume_versions SET status='draft' WHERE id=$1",[f.version]);
        expect(await poll(f)).toBeNull();
        expect(await f.stage()).toBe("grunter_apply");
        await client.query("UPDATE application_resume_versions SET status='approved' WHERE id=$1",[f.version]);
        expect(await poll(f)).toMatchObject({manifest:{applicationId:f.ticket},jobUrl:f.url});
        expect(await poll(f)).toBeNull();
        expect(await f.runs()).toHaveLength(1);
        expect((await client.query("SELECT source FROM application_stage_history WHERE application_id=$1 AND source='muse_handover'",[f.ticket])).rowCount).toBe(1);
      }));
      it.each([
        "Role requires US citizenship and there is no citizenship evidence. Do not claim.",
        "Hold for AE review until eligibility evidence changes.",
        "Penske posting expired / no longer available; job page shows no opening. No submission.",
      ])("does not automatically claim a return with a human hold or closed job: %s",why=>scopedTest(async()=>{
        const f=await backlog(why);
        expect(await poll(f)).toBeNull();
        expect(await f.stage()).toBe("grunter_apply");
        expect(await f.runs()).toEqual([]);
        expect(await f.waiting()).toEqual([]);
      }));
      it.each(['verified_destination_duplicate','changed_revision'])(
        'does not starve a second return on the same PC after %s',kind=>scopedTest(async()=>{
          const old=process.env.JOB_APPLICATION_ROUTES_ENABLED;
          vi.stubEnv('JOB_APPLICATION_ROUTES_ENABLED','verified-external');
          let change: ReturnType<typeof vi.spyOn> | undefined;
          try {
            const first=await backlog(),second=await backlog(),client=db.client!;
            await client.query('UPDATE browser_worker_queue_workers SET revoked_at=now() WHERE id=$1',[second.pc]);
            await client.query('UPDATE applications SET candidate_id=$2 WHERE id=$1',[second.ticket,first.owner]);
            await client.query('UPDATE application_resume_versions SET candidate_id=$2 WHERE id=$1',[second.version,first.owner]);
            await client.query('UPDATE target_jobs SET candidate_id=$2 WHERE job_id=$1',[second.posting,first.owner]);
            await client.query("UPDATE jobs SET company='Separate employer' WHERE id=$1",[second.posting]);
            const [blocked,clean]=[first,second].sort((a,b)=>a.ticket.localeCompare(b.ticket));
            if(kind==='verified_destination_duplicate') {
              const peer=randomUUID(),posting=randomUUID(),source='https://www.linkedin.com/jobs/view/998877665';
              await client.query("INSERT INTO jobs(id,company,title,apply_url,is_active) VALUES($1,'Alias feed','Different title',$2,true)",[posting,source]);
              await client.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,applied_at)
                VALUES($1,$2,$3,'applied','applied','applied',now())`,[peer,first.owner,posting]);
              for(const [job,url] of [[blocked.posting,blocked.url],[posting,source]]) {
                await client.query(`INSERT INTO job_application_routes(id,job_id,posting_key,source_url,route_kind,destination_url,
                  destination_status,observation_method,evidence_source,observed_at,route_version)
                  VALUES($1,$2,job_application_posting_key($3),$3,'external',$4,'verified','ae_override','fixture',now(),1)`,
                  [randomUUID(),job,url,blocked.url]);
              }
            } else {
              const service=await handover(),original=service.handoverBlockers;
              change=vi.spyOn(service,'handoverBlockers').mockImplementationOnce(async ids=>{
                const result=await original(ids);
                await client.query('UPDATE applications SET updated_at=clock_timestamp() WHERE id=$1',[blocked.ticket]);
                return result;
              });
              expect(await poll(first)).toBeNull();
              expect((await client.query("SELECT lab_controls->>'aeReturnRecheckCursor' AS cursor FROM browser_worker_queue_workers WHERE id=$1",[first.pc])).rows[0].cursor)
                .toBe(blocked.ticket);
            }
            expect(await poll(first)).toMatchObject({manifest:{applicationId:clean.ticket},jobUrl:clean.url});
            expect(await blocked.stage()).toBe('grunter_apply');
            expect(await blocked.runs()).toEqual([]);
            expect(await clean.runs()).toHaveLength(1);
          } finally {change?.mockRestore();vi.stubEnv('JOB_APPLICATION_ROUTES_ENABLED',old);}
        }));
      it("takes an idle automatic return through live final Review without submission or another lease",()=>scopedTest(async()=>{
        const previous=process.env.AI_APPLY_HANDOFF_VIEW_V1;
        vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1","true");
        try {
          const f=await backlog(),client=db.client!;
          await client.query("UPDATE applications SET assigned_to_user_id=$2 WHERE id=$1",[f.ticket,actor]);
          const claim=await poll(f);
          expect(claim).toMatchObject({manifest:{applicationId:f.ticket}});
          await recordBrowserQueueResult(new Request("http://127.0.0.1/result",{headers:{
            Authorization:'Bearer '+f.worker.key,'x-browser-worker-lease':claim!.leaseToken}}),claim!.requestId,
          {status:'prepared',reason:'final_review_ready',manualReview:true,
            reviewSnapshot:[{label:'Synthetic field',displayedValue:'Private synthetic answer'}]});
          await currentReviewPresence(claim!.requestId);
          const ready=await readHandoff(f.ticket);
          expect(ready.handoff).toMatchObject({stage:'review_ready',owner:'Fixture staff',reviewFields:1,reviewUntil:expect.any(String)});
          expect(JSON.stringify(ready)).not.toContain('Private synthetic answer');
          expect(await matchesHandoff(f.ticket,'review_ready')).toBe(true);
          expect(await poll(f)).toBeNull();
          expect(await f.runs()).toEqual([{id:claim!.requestId,status:'prepared',attempt:1}]);
          expect((await client.query("SELECT application_stage,ae_stage,applied_at,ae_applied_at FROM applications WHERE id=$1",[f.ticket])).rows)
            .toEqual([{application_stage:'ready_for_application',ae_stage:'ready_for_application',applied_at:null,ae_applied_at:null}]);
          expect((await client.query("SELECT count(*)::int AS n FROM browser_worker_submission_attempts WHERE application_id=$1",[f.ticket])).rows[0].n).toBe(0);
        } finally {vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1",previous);}
      }));
      it("rejects an ambiguous stop, active Muse claim, wrong rollout, busy profile, duplicate registration and disabled switch",()=>scopedTest(async()=>{
        const unsafe=await backlog("Possibly submitted already");
        expect(await poll(unsafe)).toBeNull();
        const f=await backlog(), client=db.client!;
        vi.stubEnv("AI_APPLY_RETURN_RECHECK_CANDIDATES","10085");
        expect(await poll(f)).toBeNull();
        vi.stubEnv("AI_APPLY_RETURN_RECHECK_CANDIDATES","10057");
        vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER","false");
        expect(await poll(f)).toBeNull();
        vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER","true");
        expect(await poll(f,true)).toBeNull();
        await f.claimAsMuse();
        expect(await poll(f)).toBeNull();
        await (await museQueue()).releaseMuseTicket(f.ticket);
        await client.query("UPDATE browser_worker_queue_workers SET advertised_candidate_ids=ARRAY[$2::uuid] WHERE id=$1",[unsafe.pc,f.owner]);
        expect(await poll(f)).toBeNull();
        expect(await f.stage()).toBe("grunter_apply");
        expect(await f.waiting()).toEqual([]);
        expect(await unsafe.waiting()).toEqual([]);
      }));

      async function readyRoute(why:string) {
        const f=await museTicket({url:"https://www.indeed.com/viewjob?jk="+ String(++serial).padStart(16,'0')});
        const client=db.client!;
        await (await museQueue()).releaseMuseTicket(f.ticket);
        await client.query("UPDATE candidates SET candidate_number=10057 WHERE id=$1",[f.owner]);
        await client.query("UPDATE browser_worker_queue_workers SET label=$2,last_seen_at=now(),application_route_support=true WHERE id=$1",
          [f.pc,process.env.AI_APPLY_RETURN_RECHECK_LAB_LABEL]);
        await client.query("UPDATE applications SET application_stage='ready_for_application',ae_stage='ready_for_application' WHERE id=$1",[f.ticket]);
        await client.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason,created_at) VALUES($1,$2,$3,now()-interval '1 hour')",[f.ticket,actor,why]);
        const route=randomUUID(),destination=origin+"/acme/jobs/"+ ++serial;
        await client.query(`INSERT INTO job_application_routes(id,job_id,posting_key,source_url,route_kind,destination_url,
          destination_status,observation_method,evidence_source,observed_at,route_version)
          VALUES($1,$2,job_application_posting_key($3),$3,'external',$4,'verified','ae_override','fixture',now(),1)`,
          [route,f.posting,f.url,destination]);
        return {...f,route,destination};
      }
      it.each(['unsupported_platform','application_route_platform_not_qualified'])(
        "reopens an untouched Ready %s stop only after a newer qualified employer route",why=>scopedTest(async()=>{
          const old=process.env.JOB_APPLICATION_ROUTES_ENABLED;
          vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED","verified-external");
          try {
            const f=await readyRoute(why),client=db.client!;
            await client.query("UPDATE job_application_routes SET destination_status='review' WHERE id=$1",[f.route]);
            expect(await poll(f)).toBeNull();
            expect(await f.waiting()).toEqual([{reason:why}]);
            await client.query("UPDATE job_application_routes SET destination_status='verified',updated_at=now()-interval '2 hours' WHERE id=$1",[f.route]);
            expect(await poll(f)).toBeNull();
            await client.query("UPDATE job_application_routes SET updated_at=clock_timestamp() WHERE id=$1",[f.route]);
            expect(await poll(f)).toMatchObject({manifest:{applicationId:f.ticket},jobUrl:f.destination});
            expect(await poll(f)).toBeNull();
            expect(await f.runs()).toHaveLength(1);
          } finally {vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED",old);}
        }));
      it("retains a human takeover and a previous worker attempt despite a newly qualified Ready route",()=>scopedTest(async()=>{
        const old=process.env.JOB_APPLICATION_ROUTES_ENABLED;
        vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED","verified-external");
        try {
          const f=await readyRoute('unsupported_platform'),client=db.client!;
          await client.query(`INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason)
            VALUES($1,$2,'fixture:hold','approved_pdf_restored_hold')`,[f.ticket,actor]);
          expect(await poll(f)).toBeNull();
          expect(await f.waiting()).toEqual([{reason:'unsupported_platform'}]);
          await client.query("DELETE FROM browser_worker_queue_routing_events WHERE application_id=$1",[f.ticket]);
          const claim=await poll(f); expect(claim).not.toBeNull();
          await stop(f,claim!,"unsupported_platform");
          await client.query(`INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason,created_at)
            VALUES($1,$2,'unsupported_platform',now()-interval '1 hour')`,[f.ticket,actor]);
          expect(await poll(f)).toBeNull();
          expect(await f.runs()).toHaveLength(1);
        } finally {vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED",old);}
      }));
      it.each(['exact','recognized_posting_alias'])("holds distinct board postings for the same verified employer destination before any preparation: %s",kind=>scopedTest(async()=>{
        const old=process.env.JOB_APPLICATION_ROUTES_ENABLED;
        vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED","verified-external");
        vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER","true");
        try {
          const f=await readyRoute('unsupported_platform'),client=db.client!,peer=randomUUID(),posting=randomUUID();
          const source='https://www.linkedin.com/jobs/view/'+String(++serial+9000000);
          await client.query("INSERT INTO jobs(id,company,title,apply_url,is_active) VALUES($1,'Different feed name','Different feed title',$2,true)",[posting,source]);
          await client.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,applied_at)
            VALUES($1,$2,$3,'applied','applied','applied',now())`,[peer,f.owner,posting]);
          await client.query(`INSERT INTO job_application_routes(id,job_id,posting_key,source_url,route_kind,destination_url,
            destination_status,observation_method,evidence_source,observed_at,route_version)
            VALUES($1,$2,job_application_posting_key($3),$3,'external',$4,'verified','ae_override','fixture',now(),1)`,
            [randomUUID(),posting,source,kind==='exact' ? f.destination : f.destination.replace('job-boards.greenhouse.io','boards.greenhouse.io')]);
          expect(await poll(f)).toBeNull();
          expect(await f.runs()).toEqual([]);
          expect(await f.waiting()).toEqual([{reason:'unsupported_platform'}]);
          await client.query("DELETE FROM browser_worker_queue_handoffs WHERE application_id=$1",[f.ticket]);
          await client.query("UPDATE applications SET application_stage='grunter_apply',ae_stage='grunter_apply' WHERE id=$1",[f.ticket]);
          await client.query(`INSERT INTO application_stage_history(application_id,from_stage,to_stage,reason,source)
            VALUES($1,'ready_for_muse','grunter_apply','Public form unavailable; nothing was submitted','queue')`,[f.ticket]);
          await (await handover()).autoHandOver(f.ticket,staff);
          expect(await f.stage()).toBe('grunter_apply');
          expect(await poll(f)).toBeNull();
          expect(await f.runs()).toEqual([]);
          expect(await f.waiting()).toEqual([]);
          // An unrelated verified destination is not a duplicate.
          await client.query("UPDATE job_application_routes SET destination_url=destination_url||'99' WHERE job_id=$1",[posting]);
          expect(await blockerOf(f.ticket)).toBeNull();
          await (await handover()).autoHandOver(f.ticket,staff);
          expect(await f.stage()).toBe('ready_for_application');
          expect(await poll(f)).toMatchObject({manifest:{applicationId:f.ticket},jobUrl:f.destination});
          expect(await f.runs()).toHaveLength(1);
        } finally {vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED",old);}
      }));
      it("throttles a blocked sweep and rechecks changed evidence on the next interval",()=>scopedTest(async()=>{
        const f=await backlog(),client=db.client!;
        await client.query("UPDATE application_resume_versions SET status='draft' WHERE id=$1",[f.version]);
        expect(await poll(f)).toBeNull();
        const stamp=async()=>(await client.query("SELECT lab_controls->>'aeReturnRecheckAt' AS stamp FROM browser_worker_queue_workers WHERE id=$1",[f.pc])).rows[0].stamp;
        const before=await stamp(); expect(before).toBeTruthy();
        await client.query("UPDATE application_resume_versions SET status='approved' WHERE id=$1",[f.version]);
        expect(await poll(f,false,false)).toBeNull(); expect(await stamp()).toBe(before);
        expect(await poll(f)).not.toBeNull();
      }));
      it.each(['CAPTCHA blocked the form','Email verification required','Phone SMS code required','Authenticator MFA required'])(
        'retains the human-only return in both immediate and swept automation: %s',why=>scopedTest(async()=>{
          const f=await backlog(why+'; nothing was submitted');
          await (await handover()).autoHandOver(f.ticket,staff);
          expect(await f.stage()).toBe('grunter_apply');
          expect(await poll(f)).toBeNull();
          expect(await f.runs()).toEqual([]);
          expect(await f.waiting()).toEqual([]);
        }));
      it("checks the exact return revision and holds again under the locked stage move",()=>scopedTest(async()=>{
        const f=await backlog(),client=db.client!;
        const evidence = async (ticket:string) => (await client.query(`SELECT a.candidate_id AS candidate,a.job_id AS job,a.xmin::text AS revision,
          pass.changed_at::text AS returned,pass.reason AS "stopReason"
          FROM applications a JOIN LATERAL (SELECT changed_at,reason FROM application_stage_history
            WHERE application_id=a.id ORDER BY changed_at DESC LIMIT 1) pass ON true WHERE a.id=$1`,[ticket])).rows[0];
        const seen=await evidence(f.ticket);
        expect(seen.stopReason).toBeTruthy();
        await client.query("UPDATE applications SET updated_at=now() WHERE id=$1",[f.ticket]);
        expect(await (await handover()).sendToLabWorker(f.ticket,staff,seen)).toMatchObject({sent:false});
        expect(await f.stage()).toBe('grunter_apply');
        expect(await f.waiting()).toEqual([]);
        await client.query(`INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason)
          VALUES($1,$2,'fixture:hold','approved_pdf_restored_hold')`,[f.ticket,actor]);
        expect(await poll(f)).toBeNull();
        expect(await f.stage()).toBe('grunter_apply');
      }));
      it("accepts the exact current return revision and reason under the locked stage move",()=>scopedTest(async()=>{
        const f=await backlog(),client=db.client!;
        const {rows:[seen]}=await client.query(`SELECT a.candidate_id AS candidate,a.job_id AS job,a.xmin::text AS revision,
          pass.changed_at::text AS returned,pass.reason AS "stopReason"
          FROM applications a JOIN LATERAL (SELECT changed_at,reason FROM application_stage_history
            WHERE application_id=a.id ORDER BY changed_at DESC LIMIT 1) pass ON true WHERE a.id=$1`,[f.ticket]);
        expect(seen.stopReason).toBeTruthy();
        expect(await (await handover()).sendToLabWorker(f.ticket,staff,seen)).toMatchObject({sent:true});
        expect(await f.stage()).toBe('ready_for_application');
        expect(await f.waiting()).toEqual([{reason:'staff_reset_waiting_worker'}]);
      }));
      it.each(['canonical_ready','legacy_ready','missing_canonical','missing_legacy','canonical_muse','legacy_muse','later_history','ambiguous_history','missing_return'])(
        'keeps automatic handover closed for inconsistent return evidence: %s',kind=>scopedTest(async()=>{
          const f=await backlog(),client=db.client!;
          if(kind==='canonical_ready') await client.query("UPDATE applications SET application_stage='ready_for_application' WHERE id=$1",[f.ticket]);
          if(kind==='legacy_ready') await client.query("UPDATE applications SET ae_stage='ready_for_application' WHERE id=$1",[f.ticket]);
          if(kind==='missing_canonical') await client.query("UPDATE applications SET application_stage=NULL WHERE id=$1",[f.ticket]);
          if(kind==='missing_legacy') await client.query("UPDATE applications SET ae_stage=NULL WHERE id=$1",[f.ticket]);
          if(kind==='canonical_muse') await client.query("UPDATE applications SET application_stage='ready_for_muse' WHERE id=$1",[f.ticket]);
          if(kind==='legacy_muse') await client.query("UPDATE applications SET ae_stage='ready_for_muse' WHERE id=$1",[f.ticket]);
          if(kind==='later_history') await client.query(`INSERT INTO application_stage_history(application_id,from_stage,to_stage,reason,source,changed_at)
            VALUES($1,'grunter_apply','ready_for_application','Later staff decision','queue',clock_timestamp())`,[f.ticket]);
          if(kind==='ambiguous_history') await client.query(`INSERT INTO application_stage_history(application_id,from_stage,to_stage,reason,source,changed_at)
            SELECT application_id,'grunter_apply','ready_for_application','Conflicting decision','queue',changed_at
            FROM application_stage_history WHERE application_id=$1`,[f.ticket]);
          if(kind==='missing_return') await client.query("DELETE FROM application_stage_history WHERE application_id=$1",[f.ticket]);
          const before=(await client.query("SELECT application_stage,ae_stage FROM applications WHERE id=$1",[f.ticket])).rows;
          await (await handover()).autoHandOver(f.ticket,staff);
          expect((await client.query("SELECT application_stage,ae_stage FROM applications WHERE id=$1",[f.ticket])).rows).toEqual(before);
          expect(await poll(f)).toBeNull();
          expect(await f.runs()).toEqual([]);
          expect(await f.waiting()).toEqual([]);
        }));
      it("refuses a wrong sole lab, ambiguous label and stale duplicate registration, including after waiting",()=>scopedTest(async()=>{
        const f=await backlog(),client=db.client!;
        await client.query("UPDATE browser_worker_queue_workers SET label='Other lab' WHERE id=$1",[f.pc]);
        expect(await poll(f)).toBeNull();
        const label=process.env.AI_APPLY_RETURN_RECHECK_LAB_LABEL;
        await client.query("UPDATE browser_worker_queue_workers SET label=$2 WHERE id=$1",[f.pc,label]);
        const other=randomUUID();
        await client.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,advertised_candidate_ids)
          VALUES($1,$2,$3,$4,'{}')`,[other,label!.toUpperCase(),createHash('sha256').update(other).digest('hex'),actor]);
        expect(await poll(f)).toBeNull();
        await client.query("UPDATE browser_worker_queue_workers SET label='Other lab',advertised_candidate_ids=ARRAY[$2::uuid],last_seen_at=now()-interval '1 day' WHERE id=$1",[other,f.owner]);
        expect(await poll(f)).toBeNull();
        await client.query("UPDATE browser_worker_queue_workers SET revoked_at=now() WHERE id=$1",[other]);
        expect(await (await handover()).sendToLabWorker(f.ticket,staff)).toMatchObject({sent:true});
        await client.query("UPDATE browser_worker_queue_workers SET revoked_at=null WHERE id=$1",[other]);
        expect(await poll(f)).toBeNull();
        expect(await f.runs()).toEqual([]);
        expect(await f.waiting()).toEqual([{reason:'staff_reset_waiting_worker'}]);
      }));
      it("lets only one concurrent authenticated poll create and lease the returned ticket",()=>scopedTest(async()=>{
        const f=await backlog(),clients=[new Client({connectionString:url}),new Client({connectionString:url})];
        try {
          for(const client of clients){await client.connect();await client.query('SET search_path='+schema+',public');}
          const results=await Promise.all(clients.map(client=>connectionContext.run(client,()=>poll(f,false,false))));
          expect(results.filter(Boolean)).toHaveLength(1);
          expect(await f.runs()).toHaveLength(1);
          expect((await db.client!.query("SELECT application_id FROM application_stage_history WHERE application_id=$1 AND source='muse_handover'",[f.ticket])).rowCount).toBe(1);
        } finally {await Promise.all(clients.map(client=>client.end()));}
      }));
      it("keeps a later explicit staff reset eligible after the original automatic return",()=>scopedTest(async()=>{
        const f=await backlog(),first=await poll(f); expect(first).not.toBeNull();
        await stop(f,first!,"unsupported_open_control");
        const {details}=await read(f.ticket);
        expect(await resetAiApplyActivity(f.ticket,actor,{runId:details.requestId??details.routingEventId??null,createdAt:details.createdAt}))
          .toMatchObject({status:'queued'});
        expect(await poll(f)).toMatchObject({manifest:{applicationId:f.ticket}});
        expect(await f.runs()).toHaveLength(2);
      }));
    });

    describe("Application Queue Muse stage PATCH", () => {
      const patch = async (ticket: string, stage: string | Record<string,string>) => (await import("@/app/api/applications/[id]/route")).PATCH(
        new NextRequest(`http://127.0.0.1/api/applications/${ticket}`, { method: "PATCH",
          headers: { "Content-Type": "application/json" }, body: JSON.stringify(typeof stage==='string' ? { ae_stage: stage } : stage) }),
        { params: { id: ticket } });
      const login = () => vi.spyOn(auth, "getCurrentUserContext").mockResolvedValue({
        user: { id: actor }, profile: { user_id: actor, role: "manager", display_name: "Fixture staff", is_active: true },
      } as never);

      it("rejects contradictory queue stage fields before they can bypass Muse ownership or history", async () => {
        const f=await freshReview(),session=login(),client=db.client!;
        try {
          const before=(await client.query("SELECT application_stage,ae_stage FROM applications WHERE id=$1",[f.ticket])).rows;
          for(const body of [
            {ae_stage:'ready_for_application',application_stage:'ready_for_muse'},
            {ae_stage:'ready_for_muse',application_stage:'ready_for_application'},
          ]) {
            const response=await patch(f.ticket,body);
            expect(response.status).toBe(400);
            expect(await response.json()).toMatchObject({error:expect.stringContaining('same queue stage'),code:'application_stage_conflict'});
            expect((await client.query("SELECT application_stage,ae_stage FROM applications WHERE id=$1",[f.ticket])).rows).toEqual(before);
          }
          expect((await patch(f.ticket,{application_stage:'ready_for_muse'})).status).toBe(200);
          expect((await client.query("SELECT application_stage,ae_stage FROM applications WHERE id=$1",[f.ticket])).rows)
            .toEqual([{application_stage:'ready_for_muse',ae_stage:'ready_for_muse'}]);
          expect((await client.query("SELECT from_stage,to_stage FROM application_stage_history WHERE application_id=$1",[f.ticket])).rows)
            .toEqual([{from_stage:'ready_for_application',to_stage:'ready_for_muse'}]);
          expect(await f.waiting()).toEqual([]);
          expect(await f.runs()).toEqual([]);
        } finally {session.mockRestore();}
      });

      it("moves a reviewed App Queue ticket to Ready for Muse, cancels pending pickup and admits exactly one owner", async () => {
        const f = await freshReview(), session = login();
        try {
          const response = await patch(f.ticket, "ready_for_muse");
          expect(response.status).toBe(200);
          expect(await response.json()).toMatchObject({ id: f.ticket, application_stage: "ready_for_muse", ae_stage: "ready_for_muse" });
          expect(await f.waiting()).toEqual([]);
          expect(await f.poll()).toBeNull();
          expect(await f.runs()).toEqual([]);
          const queue = await museQueue();
          await queue.claimMuseTicket(f.ticket, 1, muse);
          await queue.claimMuseTicket(f.ticket, 1, muse);
          await expect(queue.claimMuseTicket(f.ticket, 2, { ...staff, name: "MUSE2" })).rejects.toThrow(/already claimed/);
          expect((await db.client!.query("SELECT muse_number FROM muse_claims WHERE application_id=$1", [f.ticket])).rows)
            .toEqual([{ muse_number: 1 }]);
          expect((await patch(f.ticket, "ready_for_application")).status).toBe(409);
          expect(await f.stage()).toBe("ready_for_muse");
          await queue.releaseMuseTicket(f.ticket);
          expect((await patch(f.ticket, "ready_for_application")).status).toBe(200);
          expect(await f.runs()).toEqual([]);
        } finally { session.mockRestore(); }
      });

      it("preserves authentication, candidate, approved PDF and active-worker holds on the actual PATCH", async () => {
        const f = await freshReview();
        const session = vi.spyOn(auth, "getCurrentUserContext").mockResolvedValue(null);
        try {
          expect((await patch(f.ticket, "ready_for_muse")).status).toBe(401);
          session.mockResolvedValue({ user: { id: actor }, profile: { user_id: actor, role: "manager", display_name: "Fixture staff" } } as never);
          await db.client!.query("UPDATE candidates SET pipeline_stage='paused' WHERE id=$1", [f.owner]);
          expect((await patch(f.ticket, "ready_for_muse")).status).toBe(409);
          await db.client!.query("UPDATE candidates SET pipeline_stage='applying' WHERE id=$1", [f.owner]);
          await db.client!.query("UPDATE application_resume_versions SET status='draft' WHERE id=$1", [f.version]);
          expect((await patch(f.ticket, "ready_for_muse")).status).toBe(409);
          await db.client!.query("UPDATE application_resume_versions SET status='approved' WHERE id=$1", [f.version]);
          const claim = await f.poll();
          expect(claim).not.toBeNull();
          const response = await patch(f.ticket, "ready_for_muse");
          expect(response.status).toBe(409);
          expect(await response.json()).toMatchObject({ error: expect.stringContaining("AI Apply is working") });
          expect(await f.stage()).toBe("ready_for_application");
          expect(await f.runs()).toHaveLength(1);
          await stop(f, claim!, "captcha_required");
        } finally { session.mockRestore(); }
      });

      it("serializes a Muse claim behind a stage move so it cannot claim a ticket that has left the queue", async () => {
        const f = await museTicket();
        const queue = await museQueue();
        await queue.releaseMuseTicket(f.ticket);
        const clients = [new Client({ connectionString: url }), new Client({ connectionString: url }), new Client({ connectionString: url })];
        let moving: Promise<unknown> | undefined, claiming: Promise<unknown> | undefined;
        try {
          for (let i = 0; i < clients.length; i++) {
            await clients[i].connect();
            await clients[i].query(`SET search_path=${schema}`);
            await clients[i].query("SELECT set_config('application_name',$1,false)", [`muse-stage-${schema}-${i}`]);
          }
          await clients[0].query("BEGIN");
          await clients[0].query("SELECT id FROM applications WHERE id=$1 FOR UPDATE", [f.ticket]);
          moving = connectionContext.run(clients[1], () => queue.moveMuseStage(f.ticket, "ready_for_application", staff));
          // Observe the blocked statement instead of depending on wall-clock sleeps.
          let waiting = false;
          for (let i = 0; i < 200 && !waiting; i++) {
            waiting = (await db.client!.query("SELECT wait_event_type='Lock' AS waiting FROM pg_stat_activity WHERE application_name=$1",
              [`muse-stage-${schema}-1`])).rows[0]?.waiting === true;
          }
          expect(waiting).toBe(true);
          claiming = connectionContext.run(clients[2], () => queue.claimMuseTicket(f.ticket, 1, muse));
          const outcomes = Promise.allSettled([moving, claiming]);
          await clients[0].query("COMMIT");
          expect((await outcomes).map(result => result.status)).toEqual(["fulfilled", "rejected"]);
          expect(await f.stage()).toBe("ready_for_application");
          expect((await db.client!.query("SELECT * FROM muse_claims WHERE application_id=$1", [f.ticket])).rows).toEqual([]);
        } finally {
          await clients[0].query("ROLLBACK").catch(() => undefined);
          await Promise.allSettled([moving, claiming]);
          await Promise.all(clients.map(client => client.end()));
        }
      });
    });

    it("keeps the ticket in the AE queue while automatic handover is off", async () => {
      vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER", undefined);
      const f = await museTicket();
      await f.stuck();
      expect(await f.stage()).toBe("grunter_apply");
      expect(await blockerOf(f.ticket)).toBeNull();
      expect(await f.poll()).toBeNull();
      expect(await f.runs()).toEqual([]);
    });

    it("automatically hands a native LinkedIn posting to the preparation-only worker and stops at AE review", async () => {
      const previousSites=process.env.AI_APPLY_ATS_PREPARATION_SITES;
      const previousHandoffView=process.env.AI_APPLY_HANDOFF_VIEW_V1;
      vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1","true");
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES",JSON.stringify([{portal:"linkedin",origin:"https://www.linkedin.com"}]));
      vi.stubEnv("EASY_APPLY_TAGS_ENABLED","true");
      vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER","true");
      try {
        const f=await museTicket({url:"https://www.linkedin.com/jobs/view/5550002/",siteOrigin:"https://www.linkedin.com",easyApply:true});
        expect(await blockerOf(f.ticket)).toBe("not_stuck");
        await f.stuck("Unsupported portal question; nothing was submitted");
        expect(await f.stage()).toBe("ready_for_application");
        expect(await f.waiting()).toEqual([{reason:"staff_reset_waiting_worker"}]);
        const claim=await f.poll();
        expect(claim).toMatchObject({manifest:{applicationId:f.ticket},jobUrl:f.url.replace(/\/$/,""),browserPolicy:{kind:"ats_preparation",portal:"linkedin"}});
        await recordBrowserQueueResult(new Request("http://127.0.0.1/result",{headers:{
          Authorization:"Bearer "+f.worker.key,"x-browser-worker-lease":claim!.leaseToken}}),claim!.requestId,
        {status:"prepared",reason:"final_review_ready",manualReview:true,
          reviewSnapshot:[{label:"Synthetic field",displayedValue:"Synthetic answer"}]});
        await currentReviewPresence(claim!.requestId);
        expect(await readHandoff(f.ticket)).toMatchObject({handoff:{stage:"review_ready"}});
        expect(await f.runs()).toMatchObject([{id:claim!.requestId,status:"prepared",attempt:1}]);
        const submitted=await (await import("@/server/services/browserWorkerReviewSubmitted")).reportReviewSubmitted(
          new Request("http://127.0.0.1/review-submitted",{headers:{Authorization:"Bearer "+f.worker.key}}),claim!.requestId,
          {applicationId:claim!.manifest.applicationId,candidateId:claim!.manifest.candidateId,jobId:claim!.manifest.jobId,
            profileVersion:claim!.manifest.profileVersion,resumeVersionId:claim!.manifest.artifact.resumeVersionId,
            exportId:claim!.manifest.artifact.exportId,contentSha256:claim!.manifest.artifact.sha256,confirmationUrl:f.url});
        expect(submitted).toMatchObject({status:"applied",duplicate:false});
        expect((await db.client!.query("SELECT application_stage,ae_stage,status,applied_at IS NOT NULL AS applied FROM applications WHERE id=$1",[f.ticket])).rows[0])
          .toMatchObject({application_stage:"applied",ae_stage:"applied",status:"applied",applied:true});
        expect((await db.client!.query("SELECT count(*)::int AS n FROM browser_worker_submission_attempts WHERE application_id=$1",[f.ticket])).rows[0].n)
          .toBe(0);
      } finally {
        vi.stubEnv("AI_APPLY_HANDOFF_VIEW_V1",previousHandoffView);
        vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES",previousSites);
        vi.stubEnv("EASY_APPLY_TAGS_ENABLED",undefined);
        vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER",undefined);
      }
    });

    it.each(["false", "verified-external"])("hands a stuck ticket to a lab PC once and shows both stops, rollout=%s", async rollout => {
      vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", rollout);
      vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER", "true");
      try {
        const f = await museTicket();
        const moved = await f.stuck();
        expect(moved).toMatchObject({ stage: "ready_for_application", handover: { sent: true, reason: null } });
        expect(await f.stage()).toBe("ready_for_application");
        expect(await f.waiting()).toEqual([{ reason: "staff_reset_waiting_worker" }]);
        expect((await db.client!.query("SELECT to_stage,source,reason FROM application_stage_history WHERE application_id=$1 ORDER BY changed_at", [f.ticket])).rows)
          .toEqual([{ to_stage: "grunter_apply", source: "queue", reason }, { to_stage: "ready_for_application", source: "muse_handover", reason: "Sent to the lab worker" }]);

        const claim = await f.poll();
        expect(claim).toMatchObject({ manifest: { applicationId: f.ticket }, jobUrl: f.url });
        // Muse and the worker never hold the same ticket.
        await expect((await museQueue()).moveMuseStage(f.ticket, "ready_for_muse", staff)).rejects.toThrow(/AI Apply is working/);
        await stop(f, claim!, "captcha_required");

        const listed = (await (await museQueue()).listMuseQueue("grunter_apply", "Fixture staff")).tickets.find(t => t.id === f.ticket)!;
        expect(listed).toMatchObject({ stage: "ready_for_application", museStuck: true, handedOver: true, stuckReason: reason, labBlocker: "already_sent" });
        expect((await read(f.ticket)).details).toMatchObject({ status: "needs_human", reason: "captcha_required" });
        expect(await (await handover()).sendToLabWorker(f.ticket, staff)).toMatchObject({ sent: false, reason: "already_sent" });
        expect(await f.poll()).toBeNull();

        // Muse again, stuck again: the earlier run keeps it with a person until Reset.
        await (await museQueue()).moveMuseStage(f.ticket, "ready_for_muse", staff);
        await f.claimAsMuse();
        await f.stuck();
        expect(await f.stage()).toBe("grunter_apply");
        expect(await blockerOf(f.ticket)).toBe("earlier_run");
        expect(await f.runs()).toHaveLength(1);
      } finally {
        vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", "false");
        vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER", undefined);
      }
    });

    it("does not let discovery or a pending review handoff take a stuck ticket that was only moved back", async () => {
      const f = await museTicket();
      await f.stuck();
      await (await museQueue()).moveMuseStage(f.ticket, "ready_for_application", staff);
      await db.client!.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by) VALUES($1,$2)", [f.ticket, actor]);
      await db.client!.query("UPDATE browser_worker_queue_workers SET last_seen_at=now() WHERE id=$1", [f.pc]);
      await dispatchReviewedAiTicket(f.ticket);
      expect(await f.poll()).toBeNull();
      expect(await f.runs()).toEqual([]);
      // The button still works from Ready for AE Application.
      expect(await (await handover()).sendToLabWorker(f.ticket, staff)).toMatchObject({ sent: true });
      expect(await f.poll()).toMatchObject({ manifest: { applicationId: f.ticket } });
    });

    it("sends a Muse-stuck ticket only to its explicitly selected dedicated PC", async () => {
      const f = await museTicket();
      await f.stuck();
      const service = await handover();
      expect(await service.sendToLabWorker(f.ticket, staff, undefined, false, randomUUID()))
        .toMatchObject({ sent: false });
      expect(await f.stage()).toBe("grunter_apply");
      expect(await f.waiting()).toEqual([]);
      expect(await service.sendToLabWorker(f.ticket, staff, undefined, false, f.pc))
        .toMatchObject({ sent: true });
      const { rows: [intent] } = await db.client!.query(`SELECT idempotency_key FROM browser_worker_queue_routing_events
        WHERE application_id=$1 AND idempotency_key LIKE 'muse-stuck:%' ORDER BY created_at DESC LIMIT 1`, [f.ticket]);
      expect(intent.idempotency_key).toMatch(new RegExp(`:pc:${f.pc}$`));
      expect(await f.poll()).toMatchObject({ manifest: { applicationId: f.ticket } });
    });

    it("says why a ticket stays with the AE, for every reason", async () => {
      const f = await museTicket();
      await f.stuck();
      const client = db.client!;
      const where = ` WHERE id='${f.ticket}'`;
      const history = `INSERT INTO application_stage_history(application_id,from_stage,to_stage,reason,source)`;
      const failedRun = `INSERT INTO browser_worker_queue_jobs(application_id,candidate_id,job_id,worker_id,requested_by,idempotency_key,
          job_url,expected_dialog_heading,job_version,resume_revision,export_id,resume_version_id,content_sha256,byte_length,
          status,attempt,completed_at,result,result_hash,queue_lane)
        VALUES('${f.ticket}','${f.owner}','${f.posting}','${f.pc}','${actor}','muse:${f.ticket}','${f.url}','Apply',repeat('a',64),repeat('a',64),
          '${randomUUID()}','${f.version}',repeat('a',64),60,'failed',1,now(),'{"status":"failed"}',repeat('a',64),'ai_apply')`;
      const cases: [string, string | string[]][] = [
        ["not_stuck", `${history} VALUES('${f.ticket}','ready_for_muse','applied',null,'queue')`],
        ["not_open", "UPDATE applications SET status='rejected'" + where],
        ["already_sent", `INSERT INTO application_stage_history(application_id,from_stage,to_stage,source,changed_at)
          VALUES('${f.ticket}','grunter_apply','ready_for_application','muse_handover',now()+interval '1 second')`],
        ["may_be_submitted", `${history.replace("source)", "source,changed_at)")}
          VALUES('${f.ticket}','ready_for_muse','grunter_apply','I submitted it but saw no confirmation','queue',now()+interval '1 second')`],
        ["unconfirmed_submission", [failedRun, `INSERT INTO browser_worker_submission_attempts(request_id,application_id,provider,receipt_public_key,facts_digest,expires_at,status)
            SELECT id,application_id,'fixture','fixture',repeat('a',64),now()+interval '5 minutes','submission_unknown'
              FROM browser_worker_queue_jobs WHERE application_id='${f.ticket}'`]],
        ["earlier_run", failedRun],
        ["easy_apply", [`UPDATE jobs SET apply_url='https://www.linkedin.com/jobs/view/7770001/' WHERE id='${f.posting}'`,
          `INSERT INTO job_easy_apply_checks(job_id,posting_key,mode,checked_by_user_id) VALUES('${f.posting}','linkedin:7770001','native','${actor}')`]],
        ["duplicate", `INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,applied_at)
          VALUES('${randomUUID()}','${f.owner}','${f.posting}','applied','applied','applied',now())`],
        ["staff_took_over", `INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason)
          VALUES('${f.ticket}','${actor}','muse:takeover','manual_takeover')`],
        ["candidate_not_applying", `UPDATE candidates SET pipeline_stage='paused' WHERE id='${f.owner}'`],
        ["review_incomplete", "UPDATE applications SET review_status='pending'" + where],
        ["job_closed", `UPDATE jobs SET is_active=false WHERE id='${f.posting}'`],
        ["no_approved_pdf", `UPDATE application_resume_versions SET status='draft' WHERE id='${f.version}'`],
        ["very_large_company", `UPDATE jobs SET company='Amazon' WHERE id='${f.posting}'`],
        ["employer_link_needed", `UPDATE jobs SET apply_url='https://www.indeed.com/viewjob?jk=1' WHERE id='${f.posting}'`],
        ["site_not_supported", `UPDATE jobs SET apply_url='https://careers.example.org/jobs/1' WHERE id='${f.posting}'`],
        ["no_worker_pc", `UPDATE browser_worker_queue_workers SET revoked_at=now() WHERE id='${f.pc}'`],
        ["site_not_on_pc", `UPDATE browser_worker_queue_workers SET ats_preparation_origins='{}' WHERE id='${f.pc}'`],
      ];
      vi.stubEnv("EASY_APPLY_TAGS_ENABLED", "true");
      await client.query("BEGIN");
      try {
        expect(await blockerOf(f.ticket)).toBeNull();
        for (const [expected, changes] of cases) {
          await client.query("SAVEPOINT scenario");
          for (const change of [changes].flat()) await client.query(change);
          expect(await blockerOf(f.ticket), expected).toBe(expected);
          await client.query("ROLLBACK TO scenario");
        }
        vi.stubEnv("AI_APPLY_ROLLOUT", "off");
        expect(await blockerOf(f.ticket)).toBe("not_enrolled");
        vi.stubEnv("AI_APPLY_ROLLOUT", "all");
        const controls = await import("@/server/services/automationControls");
        const paused = vi.spyOn(controls, "isAiApplyPaused").mockResolvedValueOnce(true);
        expect(await blockerOf(f.ticket)).toBe("paused");
        paused.mockRestore();
        const off = vi.spyOn(controls, "isAutomationEffective").mockResolvedValueOnce(false);
        expect(await blockerOf(f.ticket)).toBe("ats_off");
        off.mockRestore();
      } finally {
        vi.stubEnv("AI_APPLY_ROLLOUT", "all");
        vi.stubEnv("EASY_APPLY_TAGS_ENABLED", undefined);
        await client.query("ROLLBACK");
      }
    });

    it("never hands over a ticket that may have been sent, even with the switch on", async () => {
      vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER", "true");
      try {
        const f = await museTicket();
        await f.stuck("Clicked submit, then the page froze");
        expect(await f.stage()).toBe("grunter_apply");
        expect(await (await handover()).sendToLabWorker(f.ticket, staff)).toMatchObject({ sent: false, reason: "may_be_submitted" });
        expect(await f.waiting()).toEqual([]);
      } finally { vi.stubEnv("AI_APPLY_MUSE_STUCK_HANDOVER", undefined); }
    });

    it("keeps a handed-over ticket blocking a second ticket for the same opening", async () => {
      const f = await museTicket();
      await f.stuck();
      await (await handover()).sendToLabWorker(f.ticket, staff);
      const second = randomUUID();
      await db.client!.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,tailored_resume_version_id)
        VALUES($1,$2,$3,'ready_for_application','ready_for_application','assigned','approved',$4)`, [second, f.owner, f.posting, f.version]);
      const beforeMove = vi.fn(async () => undefined);
      expect(await (await museQueue()).autoSendToMuse(second, staff, beforeMove)).toBe(false);
      expect(beforeMove).not.toHaveBeenCalled();
    });

    it("gives the ticket to one side only when Muse, two clicks and a PC race", async () => {
      const f = await museTicket();
      await f.stuck();
      const clients = [new Client({ connectionString: url }), new Client({ connectionString: url })];
      try {
        for (const client of clients) { await client.connect(); await client.query(`SET search_path=${schema}`); }
        const service = await handover();
        const clicks = await Promise.all(clients.map(client =>
          connectionContext.run(client, () => service.sendToLabWorker(f.ticket, staff))));
        expect(clicks.filter(click => click.sent)).toHaveLength(1);
        expect(await f.waiting()).toHaveLength(1);

        const queue = await museQueue();
        const [move, claim] = await Promise.allSettled([
          connectionContext.run(clients[0], () => queue.moveMuseStage(f.ticket, "ready_for_muse", staff)),
          connectionContext.run(clients[1], () => f.poll()),
        ]);
        const claimed = claim.status === "fulfilled" && claim.value !== null;
        expect(move.status === "fulfilled").not.toBe(claimed);
        expect(await f.stage()).toBe(claimed ? "ready_for_application" : "ready_for_muse");
        if (!claimed) {
          expect(await f.waiting()).toEqual([]);
          expect(await f.poll()).toBeNull();
        }
      } finally { await Promise.all(clients.map(client => client.end())); }
    });

    it("cancels the waiting handover when the ticket goes back to Muse", async () => {
      const f = await museTicket();
      await f.stuck();
      await (await handover()).sendToLabWorker(f.ticket, staff);
      await (await museQueue()).moveMuseStage(f.ticket, "ready_for_muse", staff);
      expect(await f.waiting()).toEqual([]);
      expect(await f.poll()).toBeNull();
      expect(await f.stage()).toBe("ready_for_muse");
    });

    const asStaff = (role = "manager") => vi.spyOn(auth, "requireCurrentUser").mockImplementation(async roles =>
      roles && !roles.includes(role as never)
        ? { context: null, response: new NextResponse(null, { status: 403 }) }
        : { context: { user: { id: actor, email: "staff@example.com" }, profile: { user_id: actor, role, display_name: "Fixture staff" } } as never, response: null });
    const list = async (view: string, f: MuseFixture, extra = "") => {
      const response = await readApplicationQueue(new NextRequest(
        `http://127.0.0.1/api/application-queue?view=${view}&candidateId=${f.owner}${extra}`));
      expect(response.status).toBe(200);
      return response.json();
    };

    it("lists every AE Queue ticket, with no worker run too, and keeps the AI Apply views unchanged", async () => {
      const login = asStaff();
      try {
        const f = await museTicket();
        await f.stuck();
        const open = await list("ae_open", f);
        expect(open.items).toHaveLength(1);
        expect(open.items[0]).toMatchObject({ id: f.ticket, ai_apply: null,
          ae: { museStuck: true, stuckReason: reason, handedOver: false, labBlocker: null, applyHeld: false, museHeld: false, questions: [] } });
        expect(open.aiApplyCounts).toEqual({ open: 1, inProgress: 0, needsAttention: 0, stuck: 1, applied: 0 });
        // AI Apply still lists only tickets with worker activity.
        const ai = await list("ai_apply_open", f);
        expect(ai.items).toEqual([]);
        expect(ai.aiApplyCounts).toEqual({ open: 0, inProgress: 0, needsAttention: 0, applied: 0 });

        expect((await list("ae_stuck", f, "&stuck=captcha")).items).toHaveLength(1);
        expect((await list("ae_stuck", f, "&stuck=closed")).items).toEqual([]);
        expect((await list("ae_open", f, "&stuck=any")).items).toHaveLength(1);
        expect((await list("ae_open", f, "&timeline=24h")).items).toHaveLength(1);
        expect((await list("ae_open", f, "&search=Muse%20employer")).items).toHaveLength(1);
        expect((await list("ae_open", f, "&action=needs_attention")).items).toEqual([]);

        await (await handover()).sendToLabWorker(f.ticket, staff);
        const waiting = await list("ae_in_progress", f);
        expect(waiting.items[0]).toMatchObject({ ai_apply: { status: "queued", reason: "staff_reset_waiting_worker" }, ae: { handedOver: true } });
        const claim = await f.poll();
        expect((await list("ae_open", f)).items[0].ae).toMatchObject({ applyHeld: true, museHeld: true });
        await stop(f, claim!, "captcha_required");
        const stopped = await list("ae_attention", f);
        expect(stopped.items[0]).toMatchObject({ ai_apply: { status: "needs_human", reason: "captcha_required" },
          ae: { stuckReason: reason, museHeld: false } });

        await db.client!.query(`UPDATE applications SET application_stage='applied',ae_stage='applied',status='applied',ae_applied_at=now() WHERE id=$1`, [f.ticket]);
        await db.client!.query(`INSERT INTO application_stage_history(application_id,from_stage,to_stage) VALUES($1,'ready_for_application','applied')`, [f.ticket]);
        expect((await list("ae_open", f)).items).toEqual([]);
        expect((await list("ae_applied", f)).items.map((item: { id: string }) => item.id)).toEqual([f.ticket]);
        expect((await list("ae_history", f, "&applicationId=" + f.ticket)).items).toHaveLength(1);
      } finally { login.mockRestore(); }
    });

    it("keeps the AE Queue to AE roles", async () => {
      const login = asStaff("recruiter");
      try {
        const response = await readApplicationQueue(new NextRequest("http://127.0.0.1/api/application-queue?view=ae_open"));
        expect(response.status).toBe(403);
      } finally { login.mockRestore(); }
    });

    it("sends only what the AE Queue's filters show", async () => {
      const login = asStaff();
      const { POST } = await import("@/app/api/muse-queue/route");
      const send = async (body: object) => (await POST(new NextRequest("http://127.0.0.1/api/muse-queue", { method: "POST", body: JSON.stringify(body) }))).json();
      try {
        const captcha = await museTicket(), closed = await museTicket();
        await captcha.stuck();
        await closed.stuck("The job is closed");
        const filters = `candidateId=${captcha.owner}&stuck=captcha`;
        expect(await send({ action: "send_eligible", view: "ae_open", filters })).toMatchObject({ eligible: [captcha.ticket], sent: 0 });
        expect(await send({ action: "send_eligible", view: "ae_open", filters, confirm: true })).toMatchObject({ sent: 1 });
        expect(await captcha.stage()).toBe("ready_for_application");
        expect(await closed.stage()).toBe("grunter_apply");
        expect(await send({ action: "send_eligible", view: "ai_apply_open", filters })).toHaveProperty("error");
      } finally { login.mockRestore(); }
    });

    it("previews a bulk send, then sends the eligible tickets and counts the rest", async () => {
      const ready = await museTicket(), boardOnly = await museTicket({ url: "https://www.linkedin.com/jobs/view/5550001/" }), sent = await museTicket();
      for (const f of [ready, boardOnly]) await f.stuck();
      await sent.stuck("I already applied");
      const ids = [ready.ticket, boardOnly.ticket, sent.ticket, randomUUID()];
      const service = await handover();
      const preview = await service.sendEligibleToLabWorker(ids, staff, false);
      expect(preview).toMatchObject({ eligible: [ready.ticket], sent: 0 });
      expect(preview.skipped.map(item => [item.reason, item.count]).sort())
        .toEqual([["employer_link_needed", 1], ["may_be_submitted", 1], ["not_open", 1]]);
      expect(await ready.stage()).toBe("grunter_apply");
      expect(await service.sendEligibleToLabWorker(ids, staff, true)).toMatchObject({ sent: 1 });
      expect(await ready.stage()).toBe("ready_for_application");
      expect(await boardOnly.stage()).toBe("grunter_apply");
      expect(await sent.stage()).toBe("grunter_apply");
    });
  });
});
