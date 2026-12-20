import { createHash, createHmac, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { createRequire } from "node:module";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { NextRequest } from "next/server";
import type { BrowserType } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GmailHttpError } from "@/lib/integrations/gmailApi";
import { query, queryOne } from "@/server/db/neon";
import { submissionReceiptMessage, SUBMISSION_FACTS_DIGEST_SQL, verifiedSubmissionReceipt, type SubmissionReceipt } from "@/server/services/browserWorkerSubmissionProvider";
import { claimBrowserQueueJob, enqueueBrowserQueueJob, getBrowserQueueFacts, getBrowserQueueJob, listBrowserQueueWorkers, recordBrowserQueueResult, registerBrowserQueueWorker, revokeBrowserQueueWorker, updateBrowserWorkerAvailability } from "@/server/services/browserWorkerQueueService";
import { resetAiApplyActivity, routeAiApplyTicket } from "@/server/services/aiApplyRoutingService";
import { aiApplyStateJoins, aiHandoffEventId, aiApplyNeedsAttention } from "@/server/repositories/aiApplyQueueProjection";
import { middleware } from "@/middleware";
import { POST as claimFromLab } from "@/app/api/browser-worker/v3/claims/route";
import { GET as downloadArtifact } from "@/app/api/browser-worker/v3/jobs/[id]/artifact/route";
import { GET as readFacts } from "@/app/api/browser-worker/v3/jobs/[id]/facts/route";
import { POST as reportResult } from "@/app/api/browser-worker/v3/jobs/[id]/result/route";
import { POST as requestBrowserGrant } from "@/app/api/browser-worker/v3/jobs/[id]/browser-attempt/route";
import { POST as submitBrowserReceipt } from "@/app/api/browser-worker/v3/jobs/[id]/browser-receipt/route";
import { automatedFinalActionEnabled, parseEmployerPolicy } from "@/server/services/browserWorkerEmployerPolicy";
import { BROWSER_QUEUE_JOB_URL_SQL, browserQueueJobUrl } from "@/lib/browserWorkerQueuePosting";
import { reserveEmployerBrowserAttempt, recordEmployerBrowserReceipt } from "@/server/services/browserWorkerSubmissionService";
import { reconcileBrowserSubmission, reconcileLinkedInSubmissionEmails, recordSubmissionObservation, reserveBrowserSubmission, retryStoredBrowserReceipt } from "@/server/services/browserWorkerSubmissionService";
import { confirmStaffVerifiedWorkerSubmission } from "@/server/services/browserWorkerSubmissionService";
import { readStaffSubmissionProof } from "@/server/services/staffSubmissionProof";

const db = vi.hoisted(() => ({ pool: null as Pool | null }));
const findSubmissionEmail = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/linkedinSubmissionEmailEvidence", () => ({
  createLinkedInSubmissionEmailFinder: async () => findSubmissionEmail,
}));
const fixtureArchive = vi.hoisted(() => new Map<string,Buffer>());
vi.mock("@/lib/resumeStorage", () => ({
  downloadResumeFile: async (provider:string,path:string) => {
    const buffer = fixtureArchive.get(path);
    if (provider !== "r2" || !buffer) throw Error("Unexpected archive request in isolated test");
    return {buffer};
  },
}));
vi.mock("@/lib/webhookEngine", () => ({ triggerWebhooks: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/server/db/neon", () => ({
  sql: () => ({
    query: (text: string, values: unknown[]) => ({text, values}),
    transaction: async (statements: {text:string; values:unknown[]}[]) => {
      const client = await db.pool!.connect();
      try {
        await client.query("BEGIN");
        const results = [];
        for (const s of statements) results.push((await client.query(s.text,s.values)).rows);
        await client.query("COMMIT");
        return results;
      } catch (error) { await client.query("ROLLBACK"); throw error; }
      finally { client.release(); }
    },
  }),
  query: vi.fn(async (text: string, values?: unknown[]) => (await db.pool!.query(text, values)).rows),
  queryOne: vi.fn(async (text: string, values?: unknown[]) => (await db.pool!.query(text, values)).rows[0] ?? null),
}));
const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
const binding = { provider: "test-partner", attemptId: randomUUID(), requestId: randomUUID(), applicationId: randomUUID(),
  candidateId: randomUUID(), jobId: randomUUID(), jobUrl: "https://www.linkedin.com/jobs/view/12345",
  resumeSha256: "a".repeat(64), factsDigest: "b".repeat(64) };
it("defaults final submission grants to disabled", async () => {
  const prior = process.env.AI_APPLY_AUTOMATED_FINAL_ACTION_ENABLED;
  delete process.env.AI_APPLY_AUTOMATED_FINAL_ACTION_ENABLED;
  try {
    expect(automatedFinalActionEnabled()).toBe(false);
    await expect(reserveEmployerBrowserAttempt(new Request("https://example.test"), randomUUID(), {}))
      .rejects.toMatchObject({ code: "manual_final_action_required" });
    await expect(reserveBrowserSubmission(new Request("https://example.test"), randomUUID(), {}))
      .rejects.toMatchObject({ code: "manual_final_action_required" });
  } finally {
    if (prior === undefined) delete process.env.AI_APPLY_AUTOMATED_FINAL_ACTION_ENABLED;
    else process.env.AI_APPLY_AUTOMATED_FINAL_ACTION_ENABLED = prior;
  }
});
function signed(receipt: SubmissionReceipt) {
  return { receipt, signature: sign(null, Buffer.from(submissionReceiptMessage(receipt)), keys.privateKey).toString("base64url") };
}
it("requires an independently signed acceptance for this exact attempt and permitted time", () => {
  const appliedAt = new Date().toISOString();
  const envelope = signed({ ...binding, appliedAt, externalReference: "external-001" });
  expect(verifiedSubmissionReceipt(envelope, binding, publicKey, appliedAt, appliedAt)).toEqual(envelope.receipt);
  for (const input of [{ success: true }, { receipt: envelope.receipt, signature: "x".repeat(86) },
    { ...envelope, receipt: { ...envelope.receipt, jobId: randomUUID() } }]) {
    expect(verifiedSubmissionReceipt(input, binding, publicKey, appliedAt, appliedAt)).toBeNull();
  }
  expect(verifiedSubmissionReceipt(envelope, binding, publicKey, appliedAt, "2020-01-01")).toBeNull();
});

it("logs bounded reconciliation errors by request and phase while ignoring receipt conflicts", async () => {
  const startedAt = new Date().toISOString();
  const [lookupAttempt, receiptAttempt, conflictAttempt] = Array.from({ length: 3 }, () => ({
    ...binding, attemptId: randomUUID(), requestId: randomUUID(), startedAt, expiresAt: startedAt,
    candidateEmail: "applicant@example.test", jobTitle: "Role", company: "Employer",
    policy: { kind: "linkedin_easy_apply", origin: "https://www.linkedin.com", receiptUrl: binding.jobUrl, submitLabel: "Submit application" },
  }));
  const emailProof = { gmailMessageId: "example-message", mailboxAccountId: randomUUID(), jobId: "12345",
    confirmedAt: startedAt, receivedAt: startedAt, timeSource: "signed_email_date" };
  vi.mocked(query).mockResolvedValueOnce([lookupAttempt, receiptAttempt, conflictAttempt]);
  vi.mocked(queryOne).mockRejectedValueOnce(new Error("private database detail")).mockResolvedValueOnce(null);
  findSubmissionEmail.mockRejectedValueOnce(new GmailHttpError(403, "private Gmail response"))
    .mockResolvedValueOnce(emailProof).mockResolvedValueOnce(emailProof);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    expect(await reconcileLinkedInSubmissionEmails()).toEqual({ checked: 3, reconciled: 0, lookupErrors: 2 });
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith("[linkedin-submission-reconcile] Attempt failed.", {
      requestId: lookupAttempt.requestId, phase: "gmail_lookup", category: "gmail_http_error", gmailStatus: 403,
    });
    expect(warn).toHaveBeenCalledWith("[linkedin-submission-reconcile] Attempt failed.", {
      requestId: receiptAttempt.requestId, phase: "receipt_recording", category: "unexpected_error",
    });
  } finally {
    warn.mockRestore();
    findSubmissionEmail.mockReset();
  }
});

// Use the explicit loopback URL when the verify script supplies one; CI may
// instead provide its dedicated fixture service through AI_APPLY_TEST_PG_*.
const explicitLocalDatabaseUrl = process.env.AI_APPLY_TICKET_TEST_DB;
const hasLocalFixtureUrl = Boolean(explicitLocalDatabaseUrl && (() => {
  try { return ["127.0.0.1", "localhost", "::1"].includes(new URL(explicitLocalDatabaseUrl).hostname); }
  catch { return false; }
})());
describe.skipIf(!process.env.AI_APPLY_TEST_PG_PASSWORD && !hasLocalFixtureUrl)("submission lifecycle on disposable PostgreSQL", () => {
  const schema = "ai_receipts_" + randomUUID().replaceAll("-", "");
  const actor = randomUUID(), worker = randomUUID();
  const bearer = "tbwq_" + "a".repeat(64), token = "tblq_" + "b".repeat(64);
  const hash = (s: string) => createHash("sha256").update(s).digest("hex");
  const request = new Request("https://example.test", { headers: { authorization: "Bearer " + bearer, "x-browser-worker-lease": token } });
  let admin: Pool;
  beforeAll(async () => {
    if (explicitLocalDatabaseUrl && !hasLocalFixtureUrl) throw new Error("AI_APPLY_TICKET_TEST_DB must be loopback only");
    const options = hasLocalFixtureUrl ? { connectionString: explicitLocalDatabaseUrl! } : {
      host: process.env.AI_APPLY_TEST_PG_HOST ?? "127.0.0.1",
      port: Number(process.env.AI_APPLY_TEST_PG_PORT ?? 55581),
      database: process.env.AI_APPLY_TEST_PG_DATABASE ?? "postgres",
      user: process.env.AI_APPLY_TEST_PG_USER ?? "talentos_queue_fixture",
      password: process.env.AI_APPLY_TEST_PG_PASSWORD, ssl: false,
    };
    admin = new Pool(options);
    if (!hasLocalFixtureUrl) expect((await admin.query("SHOW cluster_name")).rows[0].cluster_name).toBe("ai_queue_fixture");
    await admin.query("CREATE SCHEMA " + schema);
    db.pool = new Pool({ ...options, options: "-c search_path=" + schema });
    await db.pool.query(`
      CREATE TABLE profiles(user_id uuid PRIMARY KEY,is_active boolean);
      CREATE TABLE candidates(id uuid PRIMARY KEY,name text,email text,account_email text,phone text,linkedin_url text,github_url text,portfolio_url text,status text,pipeline_stage text);
      CREATE TABLE jobs(id uuid PRIMARY KEY,company text,title text,is_active boolean,apply_url text,source_url text);
      CREATE TABLE target_jobs(id uuid,candidate_id uuid,job_id uuid);
      CREATE TABLE application_ai_workflows(id uuid,config_snapshot jsonb);
      CREATE TABLE application_resume_versions(id uuid PRIMARY KEY,candidate_id uuid,application_id uuid,job_id uuid,target_job_id uuid,workflow_id uuid,status text);
      CREATE TABLE application_resume_exports(id uuid PRIMARY KEY,application_id uuid,resume_version_id uuid,status text,export_type text,
        content_sha256 text,file_size_bytes bigint,storage_provider text,file_path text,storage_url text,updated_at timestamptz,created_at timestamptz);
      CREATE TABLE applications(id uuid PRIMARY KEY,candidate_id uuid,job_id uuid,tailored_resume_version_id uuid,ai_workflow_id uuid,
        application_stage text,ae_stage text,status text,review_status text,applied_at timestamptz,ae_applied_at timestamptz,completed_at timestamptz,
        ae_stage_updated_at timestamptz,ae_stage_updated_by_user_id uuid,ae_stage_updated_by_name text,
        application_stage_changed_at timestamptz,application_stage_changed_by_user_id uuid,application_stage_changed_by_name text,
        ae_applied_by_user_id uuid,ae_applied_by_name text,follow_up_at date,next_action text,follow_up_source text,
        follow_up_created_at timestamptz,follow_up_completed_at timestamptz);
      CREATE TABLE application_stage_history(application_id uuid,from_stage text,to_stage text,changed_at timestamptz,changed_by_name text,reason text,source text);
      CREATE TABLE application_events(application_id uuid,from_status text,to_status text,note text);
      CREATE TABLE application_proofs(id uuid PRIMARY KEY,application_id uuid NOT NULL REFERENCES applications(id),
        file_url text NOT NULL,file_type text NOT NULL,uploaded_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE audit_logs(action text,entity_type text,entity_id uuid,metadata jsonb);`);
    await db.pool.query("ALTER TABLE applications ADD COLUMN ae_reviewed_at timestamptz, ADD COLUMN source_type text, ADD COLUMN ae_reviewed_by_user_id uuid, ADD COLUMN reviewed_by_user_id uuid");
    for (const name of ["136_candidate_application_facts","145_browser_worker_queue","152_ai_apply_queue_routing","153_browser_worker_submission_attempts","154_browser_worker_working_hours","155_browser_worker_employer_receipts","167_ats_preparation_worker_origins","165_ae_live_browser_handoff","170_parked_browser_handoffs","200_worker_ai_apply_concurrency"]) {
      await db.pool.query(await readFile("sql/neon_fixes/" + name + ".sql","utf8"));
    }
    await db.pool.query("INSERT INTO profiles VALUES($1,true)",[actor]);
    await db.pool.query("INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by) VALUES($1,'Test PC',$2,$3)",[worker,hash(bearer),actor]);
    for (const [key,value] of Object.entries({BROWSER_WORKER_QUEUE_ENABLED:"true",AI_APPLY_QUEUE_ENABLED:"true",AI_APPLY_ROLLOUT:"all",AI_APPLY_SUBMISSION_ENABLED:"true",AI_APPLY_AUTOMATED_FINAL_ACTION_ENABLED:"true",AI_APPLY_LINKEDIN_PLATFORM_AUTHORIZED:"true",AI_APPLY_PROVIDER_ID:binding.provider,
      AI_APPLY_GRANT_KEY:"f".repeat(64),AI_APPLY_PROVIDER_ENDPOINT:"https://partner.example.test/submit",AI_APPLY_RECEIPT_PUBLIC_KEY:publicKey})) vi.stubEnv(key,value);
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (db.pool) { await db.pool.end(); await admin.query("DROP SCHEMA " + schema + " CASCADE"); }
    await admin?.end();
  });
  const site = { origin: "https://careers.employer.test", receiptUrl: "https://careers.employer.test/thank-you",
    submitLabel: "Submit application", confirmationHeading: "Application received", referenceLabel: "Reference", postingLinkLabel: "Job posting" };
  async function seedReviewed(resumeSha: string, fileLength: number, browserSite?: "employer" | "linkedin", candidateId: string = randomUUID()) {
    const applicationId=randomUUID(), jobId=randomUUID(), version=randomUUID(), artifact=randomUUID();
    const query = (s:string,params:unknown[]) => db.pool!.query(s,params);
    await query("INSERT INTO candidates(id,name,status,pipeline_stage) VALUES($1,'Example','active','applying') ON CONFLICT(id) DO NOTHING",[candidateId]);
    const jobUrl = browserSite === "employer" ? site.origin + "/jobs/" + jobId : binding.jobUrl;
    const sourceUrl = browserSite === "linkedin" ? jobUrl + "/?trackingId=fixture" : jobUrl;
    await query("INSERT INTO jobs VALUES($1,'Example','Engineer',true,$2,NULL)",[jobId,sourceUrl]);
    await query("INSERT INTO applications(id,candidate_id,job_id,tailored_resume_version_id,status,ae_stage,application_stage,review_status,ae_reviewed_at,ae_reviewed_by_user_id) VALUES($1,$2,$3,$4,'assigned','ready_for_application','ready_for_application','approved',now(),$5)",[applicationId,candidateId,jobId,version,actor]);
    await query("INSERT INTO application_resume_versions VALUES($1,$2,$3,$4,$4,NULL,'approved')",[version,candidateId,applicationId,jobId]);
    await query("INSERT INTO application_resume_exports VALUES($1,$2,$3,'created','pdf',$4,$5,'r2','fixture.pdf',NULL,NULL,now())",[artifact,applicationId,version,resumeSha,fileLength]);
    return {applicationId,candidateId,jobId,version,artifact,jobUrl};
  }
  async function fixture(lane = "ai_apply", resumeSha = binding.resumeSha256, fileLength = 20, browserSite?: "employer" | "linkedin") {
    const {applicationId,candidateId,jobId,version,artifact,jobUrl}=await seedReviewed(resumeSha,fileLength,browserSite);
    const requestId=randomUUID();
    const query = (s:string,params:unknown[]) => db.pool!.query(s,params);
    if (browserSite) {
      const policy = browserSite === "employer" ? site : {kind:"linkedin_easy_apply", origin:"https://www.linkedin.com",receiptUrl:jobUrl,submitLabel:"Submit application"};
      const unavailable = browserSite === "employer" ? "employer_worker_unavailable" : "linkedin_submit_worker_unavailable";
      const profiles = [{candidateId, profileVersion:"v1", profileRef:candidateId}];
      const poll = (browserSubmissionOrigins?: string[]) => claimBrowserQueueJob(request, {profiles,...(browserSubmissionOrigins ? {browserSubmissionOrigins} : {})});
      const nextOpenAt=new Date((Math.floor(Date.now()/60000)+60)*60000).toISOString();
      const schedule=(open:boolean,browserSubmissionOrigins?:string[]) => updateBrowserWorkerAvailability(request,
        {profiles,timeZone:"UTC",acceptingClaims:open,nextOpenAt:open ? null : nextOpenAt,...(browserSubmissionOrigins && {browserSubmissionOrigins})});
      await schedule(false);
      expect(await routeAiApplyTicket(applicationId,actor,"old-worker-"+applicationId)).toMatchObject({reason:unavailable});
      await schedule(false,[policy.origin]);
      expect(await routeAiApplyTicket(applicationId,actor,"compatible-"+applicationId)).toMatchObject({status:"queued"});
      expect(await poll([policy.origin])).toBeNull();
      await schedule(true,[policy.origin]);
      expect(await poll()).toBeNull();
      const claim = await poll([policy.origin]);
      expect(claim).toMatchObject({browserPolicy:policy,jobUrl,manifest:{candidateId,applicationId,jobId}});
      const claimedRequest = new Request(request.url, {headers:{authorization:"Bearer "+bearer,"x-browser-worker-lease":claim!.leaseToken}});
      const facts = await getBrowserQueueFacts(claimedRequest, claim!.requestId);
      expect(facts).not.toHaveProperty("submission");
      return {applicationId,candidateId,jobId,requestId:claim!.requestId,jobUrl,claimedRequest,
        factsDigest: (facts as {browserSubmission:{factsDigest:string}}).browserSubmission.factsDigest};
    }
    await query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,worker_id,requested_by,idempotency_key,
      job_url,expected_dialog_heading,job_version,resume_revision,export_id,resume_version_id,content_sha256,byte_length,status,
      attempt,profile_version,lease_token_hash,lease_expires_at,queue_lane)
      SELECT $1::uuid,$2,$3,$4,$5,$6,($1::uuid)::text,$7,'Apply to Example',encode(sha256(convert_to(to_jsonb(j)::text,'UTF8')),'hex'),
        encode(sha256(convert_to(to_jsonb(v)::text,'UTF8')),'hex'),$8,$9,$10,$13,'leased',1,'v1',$11,now()+interval '5 minutes',$12
      FROM jobs j,application_resume_versions v WHERE j.id=$4 AND v.id=$9`,
      [requestId,applicationId,candidateId,jobId,worker,actor,binding.jobUrl,artifact,version,resumeSha,hash(token),lane,fileLength]);
    const facts = await getBrowserQueueFacts(request,requestId);
    return {applicationId,candidateId,jobId,requestId,
      factsDigest:"submission" in facts ? (facts.submission as { factsDigest:string }).factsDigest : ""};
  }
  const prepared = { status:"prepared", reason:"final_review_ready", submissionReady:true };
  async function dispatchLabRequest(request: Request): Promise<Response> {
    const req = new NextRequest(request);
    expect(req.headers.has("cookie")).toBe(false);
    const edge = await middleware(req);
    if (edge.headers.get("x-middleware-next") !== "1") return edge;
    const path = req.nextUrl.pathname;
    if (path === "/api/browser-worker/v3/claims" && req.method === "POST") return claimFromLab(req);
    const match = /^\/api\/browser-worker\/v3\/jobs\/([\w-]+)\/([\w-]+)$/.exec(path);
    if (!match) throw Error("Unexpected worker request");
    const ctx = {params:{id:match[1]}};
    switch (req.method + " " + match[2]) {
      case "GET artifact": return downloadArtifact(req,ctx);
      case "GET facts": return readFacts(req,ctx);
      case "POST result": return reportResult(req,ctx);
      case "POST browser-attempt": return requestBrowserGrant(req,ctx);
      case "POST browser-receipt": return submitBrowserReceipt(req,ctx);
      default: throw Error("Unexpected worker operation");
    }
  }
  async function seedAnswer(candidateId: string, question: string, answer: string, review: "approved" | "draft") {
    await db.pool!.query(`INSERT INTO candidate_application_facts(candidate_id,section,question,question_key,
      value_kind,disposition,answer_value,source_kind,source_ref,review_state,created_by_user_id,reviewed_by_user_id,reviewed_at)
      VALUES ($1,'Screening',$2,lower($2),'text','known',to_jsonb($3::text),'candidate_attested','fixture',$4,$5,
        CASE WHEN $4='approved' THEN $5::uuid END,CASE WHEN $4='approved' THEN now() END)`,
    [candidateId,question,answer,review,actor]);
  }
  async function claimNativeSubmission(ticket: Awaited<ReturnType<typeof seedReviewed>>) {
    const pc = await registerBrowserQueueWorker({ label: "Browser grant fixture" }, actor);
    const headers = { authorization: "Bearer " + pc.credential };
    const profiles = [{candidateId:ticket.candidateId, profileRef:ticket.candidateId, profileVersion:"v1"}];
    const browserSubmissionOrigins = ["https://www.linkedin.com"];
    const polling = new Request(request.url, {headers});
    await updateBrowserWorkerAvailability(polling, {profiles,browserSubmissionOrigins,timeZone:"UTC",acceptingClaims:true,nextOpenAt:null});
    expect(await routeAiApplyTicket(ticket.applicationId,actor,"browser-grant-"+ticket.applicationId,pc.workerId))
      .toMatchObject({status:"queued"});
    const claim = await claimBrowserQueueJob(polling, {profiles,browserSubmissionOrigins});
    expect(claim).toMatchObject({manifest:{applicationId:ticket.applicationId}});
    const lease = new Request(request.url, {headers:{...headers,"x-browser-worker-lease":claim!.leaseToken}});
    const readFacts = () => getBrowserQueueFacts(lease,claim!.requestId) as Promise<{browserSubmission:{factsDigest:string}}>;
    const facts = await readFacts();
    return {
      requestId: claim!.requestId, lease, headers, readFacts,
      snapshot: {profileVersion:"v1",factsDigest:facts.browserSubmission.factsDigest},
    };
  }
  it("keeps the native grant valid across unrelated drafts and tracking edits to the same posting", async () => {
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true");
    try {
      const ticket = await seedReviewed(binding.resumeSha256,20,"linkedin");
      await seedAnswer(ticket.candidateId,"Are you available?","Yes","approved");
      const run = await claimNativeSubmission(ticket);
      await seedAnswer(ticket.candidateId,"Unrelated note","later","draft");
      await db.pool!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1", [ticket.jobId,ticket.jobUrl+"/?trackingId=new"]);
      expect((await run.readFacts()).browserSubmission.factsDigest).toBe(run.snapshot.factsDigest);
      await recordBrowserQueueResult(run.lease,run.requestId,{...prepared,browserReview:true});
      expect(await reserveEmployerBrowserAttempt(run.lease,run.requestId,run.snapshot))
        .toMatchObject({requestId:run.requestId,attemptId:expect.any(String)});
    } finally { vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","false"); }
  });
  it.each(["issued reference", "posting confirmation", "posting confirmation with screenshot"] as const)("accepts a registered PC's %s through middleware and updates both queues once", async (kind) => {
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true");
    try {
      const ticket = await seedReviewed(binding.resumeSha256,20,"linkedin");
      const run = await claimNativeSubmission(ticket);
      const path = "https://example.test/api/browser-worker/v3/jobs/" + run.requestId + "/";
      const post = (action: string, body: unknown) => dispatchLabRequest(new Request(path + action,{
        method:"POST",headers:[...run.lease.headers.entries(),["content-type","application/json"]],body:JSON.stringify(body),
      }));
      const status = () => db.pool!.query(`SELECT a.application_stage,a.ae_stage,ai_state.status,
        ai_attempt.external_reference FROM applications a ${aiApplyStateJoins()} WHERE a.id=$1`, [ticket.applicationId]);
      expect((await post("result",{...prepared,browserReview:true})).status).toBe(200);
      const grant = await post("browser-attempt",run.snapshot);
      expect(grant.status).toBe(201);
      const {attemptId} = await grant.json();
      expect((await status()).rows).toEqual([{application_stage:"ready_for_application",ae_stage:"ready_for_application",
        status:"submitting",external_reference:null}]);
      const reference = "fixture-" + randomUUID();
      const receiptBinding = {attemptId,jobUrl:ticket.jobUrl,receiptUrl:ticket.jobUrl,appliedAt:new Date().toISOString()};
      const receipt = kind === "issued reference" ? {...receiptBinding,externalReference:reference} :
        {...receiptBinding,confirmationKind:"linkedin_posting_applied",
          ...(kind.endsWith("with screenshot") ? { confirmationImage: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=" } : {})};
      if (kind.startsWith("posting confirmation")) {
        expect((await post("browser-receipt",{...receipt,jobUrl:"https://www.linkedin.com/jobs/view/56789"})).status).toBe(409);
        expect((await post("browser-receipt",{...receipt,confirmationKind:"submit_clicked"})).status).toBe(400);
        expect((await post("browser-receipt",{...receipt,externalReference:reference})).status).toBe(400);
      }
      for (const duplicate of [false,true]) {
        const ack = await post("browser-receipt",receipt);
        expect(ack.status).toBe(200);
        expect(await ack.json()).toMatchObject({requestId:run.requestId,attemptId,status:"submitted",duplicate});
      }
      expect((await status()).rows).toEqual([{application_stage:"applied",ae_stage:"applied",
        status:"submitted",external_reference:kind === "issued reference" ? reference : "linkedin-posting/" + attemptId}]);
      if ("confirmationImage" in receipt) {
        const stored = await db.pool!.query("SELECT receipt->>'confirmationImage' AS image FROM browser_worker_submission_attempts WHERE id=$1",[attemptId]);
        expect(stored.rows[0].image).toBe(receipt.confirmationImage);
      }
      expect((await db.pool!.query("SELECT source FROM application_stage_history WHERE application_id=$1",[ticket.applicationId])).rows)
        .toEqual([{source:"ai_auto_apply"}]);
    } finally { vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","false"); }
  });
  it("verifies only the matching expired browser attempt using ticket proof and changes both queues exactly once", async () => {
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true");
    try {
      const job = await seedReviewed(binding.resumeSha256,20,"linkedin");
      const other = await seedReviewed(binding.resumeSha256,20,"linkedin");
      const run = await claimNativeSubmission(job);
      await recordBrowserQueueResult(run.lease,run.requestId,{...prepared,browserReview:true});
      const {attemptId} = await reserveEmployerBrowserAttempt(run.lease,run.requestId,run.snapshot);
      const proofId = randomUUID();
      const body = {attemptId,proofId,submittedAt:null,confirmWorkerSubmission:true};
      const verify = (fields = {}) => confirmStaffVerifiedWorkerSubmission(run.requestId,{...body,...fields},actor);
      const sql = (q:string, p:unknown[]) => db.pool!.query(q,p);
      const expire = () => sql("UPDATE browser_worker_submission_attempts SET started_at=now()-interval '11 minutes',expires_at=now()-interval '10 minutes' WHERE id=$1",[attemptId]);
      const status = () => sql(`SELECT a.application_stage,a.ae_stage,a.ae_applied_by_name AS actor,ai_state.status,
        ${aiApplyNeedsAttention} AS attention,ai_attempt.receipt,ai_attempt.external_reference,ai_attempt.confirmed_at
        FROM applications a ${aiApplyStateJoins()} WHERE a.id=$1`,[job.applicationId]);
      await sql("INSERT INTO application_proofs(id,application_id,file_url,file_type) VALUES($1,$2,'/proof/test','image/png')",[proofId,job.applicationId]);
      await expect(verify()).rejects.toMatchObject({status:409}); // Live worker still owns the attempt.
      await expire();
      expect((await status()).rows[0]).toMatchObject({attention:true,status:"submission_unknown",application_stage:"ready_for_application"});
      await expect(verify({attemptId:randomUUID()})).rejects.toMatchObject({status:409});
      await expect(verify({confirmWorkerSubmission:false})).rejects.toMatchObject({status:400});
      await expect(verify({submittedAt:"1997-01-01"})).rejects.toMatchObject({status:409});
      await expect(verify({submittedAt:"2026-02-30"})).rejects.toMatchObject({status:400});
      await expect(verify({proofId:randomUUID()})).rejects.toMatchObject({status:409});
      await sql("UPDATE application_proofs SET application_id=$2 WHERE id=$1",[proofId,other.applicationId]);
      await expect(verify()).rejects.toMatchObject({status:409});
      await sql("UPDATE application_proofs SET application_id=$2,file_type='text/uri-list' WHERE id=$1",[proofId,job.applicationId]);
      await expect(verify()).rejects.toMatchObject({status:409});
      await sql("UPDATE application_proofs SET file_type='image/png',uploaded_at=now()-interval '1 day' WHERE id=$1",[proofId]);
      await expect(verify()).rejects.toMatchObject({status:409});
      await sql("UPDATE application_proofs SET uploaded_at=now() WHERE id=$1",[proofId]);
      const takeover = await sql(`INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason)
        VALUES($1,$2,'fixture-staff-action','manual_takeover') RETURNING id`,[job.applicationId,actor]);
      await expect(verify()).rejects.toMatchObject({status:409});
      await sql("DELETE FROM browser_worker_queue_routing_events WHERE id=$1",[takeover.rows[0].id]);
      await sql("UPDATE applications SET status='applied',application_stage='applied',ae_stage='applied',ae_applied_by_name='Staff' WHERE id=$1",[job.applicationId]);
      await expect(verify()).rejects.toMatchObject({status:409});
      expect((await status()).rows[0]).toMatchObject({actor:"Staff",status:"submission_unknown",receipt:null});
      await sql("UPDATE applications SET status='assigned',application_stage='ready_for_application',ae_stage='ready_for_application',ae_applied_by_name=NULL WHERE id=$1",[job.applicationId]);
      const results = await Promise.all([verify(),verify()]);
      expect(results.map(r=>r.duplicate).sort()).toEqual([false,true]);
      expect((await status()).rows[0]).toMatchObject({actor:"AI Auto Apply",status:"submitted",attention:false,
        application_stage:"applied",ae_stage:"applied",external_reference:"talentos-proof/"+proofId,
        receipt:{kind:"staff_verified_worker_submission",proofId,verifiedBy:actor,reportedSubmissionTime:null,timePrecision:"unknown"}});
      await expect(retryStoredBrowserReceipt(job.applicationId,actor)).resolves.toMatchObject({duplicate:true,status:"submitted"});
      await expect(verify({proofId:randomUUID()})).rejects.toMatchObject({status:409});
      expect((await sql("SELECT source,changed_by_name FROM application_stage_history WHERE application_id=$1",[job.applicationId])).rows)
        .toEqual([{source:"ai_auto_apply",changed_by_name:"AI Auto Apply"}]);
      expect((await sql("SELECT metadata FROM audit_logs WHERE entity_id=$1",[job.applicationId])).rows.map(r=>r.metadata))
        .toEqual([expect.objectContaining({verificationMethod:"ticket_proof",proofId,requestId:run.requestId,
          attemptId,reconciledBy:actor,verifiedAt:expect.any(String),timePrecision:"unknown"})]);
    } finally {vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","false");}
  });
  it("confirms only post-click LinkedIn receipts within their original worker window", async () => {
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true");
    try {
      const job = await seedReviewed(binding.resumeSha256,20,"linkedin");
      const candidateEmail = "applicant@example.test";
      const sql = (query: string, params: unknown[]) => db.pool!.query(query,params);
      await sql("UPDATE candidates SET email=$2 WHERE id=$1",[job.candidateId,candidateEmail]);
      const run = await claimNativeSubmission(job);
      await recordBrowserQueueResult(run.lease,run.requestId,{...prepared,browserReview:true});
      const {attemptId} = await reserveEmployerBrowserAttempt(run.lease,run.requestId,run.snapshot);
      await sql("UPDATE browser_worker_submission_attempts SET started_at=now()-interval '11 minutes',expires_at=now()-interval '10 minutes' WHERE id=$1",[attemptId]);
      const expected = {application_stage:"ready_for_application",status:"submission_unknown",attention:true,receipt:null};
      const status = async () => (await sql(`SELECT a.application_stage,a.ae_applied_by_name,a.ae_applied_at,ai_state.status,
        ${aiApplyNeedsAttention} AS attention,ai_attempt.receipt FROM applications a ${aiApplyStateJoins()} WHERE a.id=$1`,
        [job.applicationId])).rows[0];
      const {rows:[attempt]} = await sql("SELECT started_at,expires_at FROM browser_worker_submission_attempts WHERE id=$1",[attemptId]);
      const confirmedAt = new Date(new Date(attempt.started_at).getTime()+5000).toISOString();
      const proof = {gmailMessageId:"1a234abcdef",mailboxAccountId:randomUUID(),confirmedAt,receivedAt:confirmedAt,
        timeSource:"signed_email_date",jobId:"12345"};
      findSubmissionEmail.mockResolvedValue(proof);
      const before = await reconcileLinkedInSubmissionEmails();
      expect(before.reconciled).toBe(0);
      expect(await status()).toMatchObject(expected);
      await recordSubmissionObservation(run.lease,run.requestId,{attemptId,reason:"browser_confirmation_mismatch"});
      for (const invalid of [null, {...proof,jobId:"98765"}, {...proof,confirmedAt:new Date().toISOString()}]) {
        findSubmissionEmail.mockResolvedValue(invalid);
        expect((await reconcileLinkedInSubmissionEmails()).reconciled).toBe(0);
        expect(await status()).toMatchObject(expected);
      }
      findSubmissionEmail.mockResolvedValue(proof);
      const duplicateCandidate = await seedReviewed(binding.resumeSha256,20,"linkedin");
      await sql("UPDATE candidates SET email=$2 WHERE id=$1",[duplicateCandidate.candidateId,candidateEmail]);
      const other = await claimNativeSubmission(duplicateCandidate);
      await recordBrowserQueueResult(other.lease,other.requestId,{...prepared,browserReview:true});
      const otherGrant = await reserveEmployerBrowserAttempt(other.lease,other.requestId,other.snapshot);
      await sql("UPDATE browser_worker_submission_attempts SET started_at=$2,expires_at=$3 WHERE id=$1",
        [otherGrant.attemptId,attempt.started_at,attempt.expires_at]);
      expect((await reconcileLinkedInSubmissionEmails()).reconciled).toBe(0);
      expect(await status()).toMatchObject(expected);
      await sql("DELETE FROM browser_worker_submission_attempts WHERE id=$1",[otherGrant.attemptId]);
      const outcomes = await Promise.all([reconcileLinkedInSubmissionEmails(),reconcileLinkedInSubmissionEmails()]);
      expect(outcomes.reduce((count,result)=>count+result.reconciled,0)).toBe(1);
      expect(findSubmissionEmail).toHaveBeenCalledWith(expect.objectContaining({candidateEmail,jobUrl:job.jobUrl}));
      expect(await status()).toMatchObject({application_stage:"applied", ae_applied_by_name:"AI Auto Apply",
        ae_applied_at:new Date(confirmedAt),status:"submitted",attention:false,
        receipt:{kind:"linkedin_email_confirmation",jobUrl:job.jobUrl,confirmedByProviderAt:confirmedAt}});
      expect((await sql("SELECT changed_by_name FROM application_stage_history WHERE application_id=$1",[job.applicationId])).rows)
        .toEqual([{changed_by_name:"AI Auto Apply"}]);
      expect((await reconcileLinkedInSubmissionEmails()).reconciled).toBe(0);
    } finally {
      findSubmissionEmail.mockReset();
      vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","false");
    }
  });
  it("preserves the employer timestamp precision", () => {
    const base = {attemptId:randomUUID(),proofId:randomUUID(),confirmWorkerSubmission:true};
    for (const [value,precision] of [[null,"unknown"],["2026-12-08","day"],["2026-12-08T15:07Z","minute"],
      ["2026-12-08T15:07:18Z","second"],["2026-12-08T15:07:18.137Z","millisecond"]]) {
      expect(readStaffSubmissionProof({...base,submittedAt:value})).toMatchObject({reportedSubmissionTime:value,timePrecision:precision});
    }
  });
  it("accepts a current legacy facts digest while native runs cross deployment", async () => {
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true");
    try {
      const ticket = await seedReviewed(binding.resumeSha256,20,"linkedin");
      const run = await claimNativeSubmission(ticket);
      const {rows:[legacy]} = await db.pool!.query(`SELECT ${SUBMISSION_FACTS_DIGEST_SQL} AS digest FROM candidates c WHERE c.id=$1`,[ticket.candidateId]);
      expect(legacy.digest).not.toBe(run.snapshot.factsDigest);
      await recordBrowserQueueResult(run.lease,run.requestId,{...prepared,browserReview:true});
      expect(await reserveEmployerBrowserAttempt(run.lease,run.requestId,{...run.snapshot,factsDigest:legacy.digest}))
        .toMatchObject({requestId:run.requestId,attemptId:expect.any(String)});
    } finally { vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","false"); }
  });
  it("rejects revoked answer usability with one immutable refusal event and no attempt", async () => {
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true");
    try {
      const ticket = await seedReviewed(binding.resumeSha256,20,"linkedin");
      await seedAnswer(ticket.candidateId,"Are you available?","Yes","approved");
      const run = await claimNativeSubmission(ticket);
      await recordBrowserQueueResult(run.lease,run.requestId,{...prepared,browserReview:true});
      await seedAnswer(ticket.candidateId,"Are you available?","No","draft");
      const audit = () => db.pool!.query(`SELECT reason FROM browser_worker_queue_routing_events
        WHERE application_id=$1 AND idempotency_key=$2`,[ticket.applicationId,"browser-grant:"+run.requestId]);
      const wrongLease = new Request(request.url,{headers:{...run.headers,"x-browser-worker-lease":"tblq_"+"f".repeat(64)}});
      await expect(reserveEmployerBrowserAttempt(wrongLease,run.requestId,run.snapshot))
        .rejects.toMatchObject({status:409,code:"request_unavailable"});
      expect((await audit()).rows).toEqual([]);
      for (let attempt=0;attempt<2;attempt++) {
        await expect(reserveEmployerBrowserAttempt(run.lease,run.requestId,run.snapshot))
          .rejects.toMatchObject({status:409,code:"facts_changed"});
      }
      expect((await audit()).rows).toEqual([{reason:"submission_grant_facts_changed"}]);
      expect((await db.pool!.query("SELECT status,result FROM browser_worker_queue_jobs WHERE id=$1",[run.requestId])).rows)
        .toEqual([{status:"prepared",result:{...prepared,browserReview:true}}]);
      expect((await db.pool!.query("SELECT id FROM browser_worker_submission_attempts WHERE request_id=$1",[run.requestId])).rows).toEqual([]);
    } finally { vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","false"); }
  });
  it.skipIf(!process.env.AI_APPLY_WORKER_TEST_ROOT || !process.env.BROWSER_EXECUTABLE_PATH)(
    "prepares a reviewed synthetic form and leaves the final Apply action for the AE",async () => {
      const requireWorker=createRequire(join(process.env.AI_APPLY_WORKER_TEST_ROOT!,"package.json"));
      const {chromium}=requireWorker("playwright") as {chromium:BrowserType};
      const {html,answers}=requireWorker("./scripts/test-linkedin-easy-apply.cjs");
      const {prepareBrowserArtifact}=requireWorker("./scripts/dedicated-preparation.cjs");
      const {ensureLinkedInContext}=requireWorker("./dist/applications/linkedin-easy-apply-preparer");
      const {createDedicatedBrowserWorker}=requireWorker("./dist/applications/dedicated-browser-worker");
      const {runDedicatedWorker}=requireWorker("./scripts/run-dedicated-worker.cjs");
      const bytes=Buffer.from("%PDF-1.4\nSynthetic reviewed PDF " + randomUUID() + "\n%%EOF");
      const job=await seedReviewed(hash(bytes.toString()),bytes.length,"linkedin");
      const file=job.artifact + ".pdf";
      fixtureArchive.set(file,bytes);
      await db.pool!.query("UPDATE application_resume_exports SET file_path=$1 WHERE id=$2",[file,job.artifact]);
      await db.pool!.query("UPDATE jobs SET company='Example Employer' WHERE id=$1",[job.jobId]);
      await db.pool!.query("UPDATE candidates SET name='Fixture Applicant',email=$1,phone=$2 WHERE id=$3",
        [answers["Email address"],answers["Phone number"],job.candidateId]);
      for(const [question,value] of Object.entries(answers)) {
        await db.pool!.query(`INSERT INTO candidate_application_facts(candidate_id,section,question,question_key,
          value_kind,disposition,answer_value,source_kind,source_ref,review_state,created_by_user_id,reviewed_by_user_id,reviewed_at)
          VALUES($1,'Screening',$2,lower($2),'text','known',to_jsonb($3::text),'candidate_attested','fixture','approved',$4,$4,now())`,
          [job.candidateId,question,value,actor]);
      }
      const profile={candidateId:job.candidateId,profileRef:job.candidateId,profileVersion:"v1",connectionMode:"existing_chrome"};
      const origin="https://www.linkedin.com";
      const sends:string[]=[], unexpected:string[]=[], receiptAcks:unknown[]=[];
      const transport:typeof fetch=async(url,options) => {
        const req=new Request(url,options);
        const response=await dispatchLabRequest(req);
        if(response.ok && req.url.endsWith("/browser-receipt")) {
          receiptAcks.push(await response.clone().json());
          if(receiptAcks.length===1) throw Error("Lost acknowledgement after commit");
        }
        return response;
      };
      const pc=createDedicatedBrowserWorker("linkedin",{TALENTOS_DEDICATED_BASE_URL:"https://talent.skarion.com",
        TALENTOS_DEDICATED_WORKER_KEY:bearer,TALENTOS_BROWSER_SUBMIT_ORIGINS:JSON.stringify([origin])},{fetch:transport});
      const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE_PATH});
      vi.stubEnv("AI_APPLY_ROLLOUT","pilot");
      vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS",job.candidateId);
      vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true");
      try {
        const context=await browser.newContext({serviceWorkers:"block"});
        const reference=origin+"/jobs/applications/APP-6815/";
        const notice='<section role="status"><h2>Your application was sent to Example Employer.</h2><a href="'+reference+'">View application</a><a href="'+job.jobUrl+'">View job</a></section>';
        const postingHeader='<main><header><h1><a href="'+job.jobUrl+'">Engineer</a></h1><span>Example Employer</span><p id="badge"></p>';
        const pageHtml=html
          .replace('<button type="button" aria-label="Easy Apply',postingHeader+'<button type="button" aria-label="Easy Apply')
          .replace('<dialog data-testid=','</header></main><div id="notice"></div><dialog data-testid=')
          .replace("filename = file.files[0].name;","filename = file.files[0].name; window.archivedPdf = file.files[0].text();")
          .replace("window.screeningAdvances++; review();","window.confirmedYes=document.getElementById('yes').checked; window.years=screen.querySelector('input[type=text]').value; window.screeningAdvances++; review();")
          .replace("() => window.submissions++",`async () => {
            await fetch('/fixture/accepted',{method:'POST',body:JSON.stringify({pdf:await window.archivedPdf,filename,yes:window.confirmedYes,years:window.years})});
            modal.remove(); document.getElementById('badge').textContent='Applied'; document.getElementById('notice').innerHTML=${JSON.stringify(notice)};
          }`);
        await context.route("**/*",route=>{
          const r=route.request();
          if(r.url()===job.jobUrl && r.method()==="GET") return route.fulfill({contentType:"text/html",body:pageHtml});
          if(r.url()===origin+"/fixture/accepted" && r.method()==="POST") {
            sends.push(r.postData()!);
            return route.fulfill({status:201,headers:{location:reference,"content-type":"text/plain"},body:"received"});
          }
          unexpected.push(r.url());
          return route.abort();
        });
        await ensureLinkedInContext(context);
        const prepare=Object.assign(async (_profile:unknown,jobInfo:{jobUrl:string},artifact:Uint8Array,facts:unknown,options:object) => {
          const page=await context.newPage();
          await page.goto(jobInfo.jobUrl);
          const outcome=await prepareBrowserArtifact(page,{...jobInfo,...options},new URL(jobInfo.jobUrl),artifact,facts);
          return outcome.status === "prepared" && !page.isClosed() ? {...outcome,reviewTabRetained:true} : outcome;
        },{managesExistingChromeLock:true});
        const events:{status:string}[]=[];
        await runDedicatedWorker({worker:pc,registry:{profiles:[profile]},mode:"linkedin",once:true,prepare,
          emit:(e:{status:string})=>events.push(e)});
        expect(events.at(-1),JSON.stringify(events)).toMatchObject({status:"prepared",manualReview:true});
        expect(unexpected).toEqual([]);
        expect(sends).toHaveLength(0);
        expect(receiptAcks).toHaveLength(0);
        expect((await db.pool!.query("SELECT application_stage,ae_applied_at FROM applications WHERE id=$1",[job.applicationId])).rows)
          .toEqual([{application_stage:"ready_for_application",ae_applied_at:null}]);
        expect((await db.pool!.query("SELECT application_id FROM application_stage_history WHERE application_id=$1",[job.applicationId])).rows)
          .toEqual([]);
      } finally {
        await browser.close();
        fixtureArchive.delete(file);
        vi.stubEnv("AI_APPLY_ROLLOUT","all");
        vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","false");
      }
    },90_000);
  it("starts with historical reviews, processes two eligible tickets in sequence and leaves the controls in the ordinary queue",async () => {
    const first = await seedReviewed(binding.resumeSha256,20,"linkedin");
    const second = await seedReviewed(binding.resumeSha256,20,"linkedin",first.candidateId);
    const control = await seedReviewed(binding.resumeSha256,20,"linkedin");
    const pending = await seedReviewed(binding.resumeSha256,20,"linkedin",first.candidateId);
    await db.pool!.query("UPDATE applications SET review_status='pending' WHERE id=$1",[pending.applicationId]);
    const profiles=[first,control].map(({candidateId}) => ({candidateId,profileRef:candidateId,profileVersion:"v1"}));
    const config={ profiles, browserSubmissionOrigins:["https://www.linkedin.com"] };
    const poll=() => claimFromLab(new Request("http://127.0.0.1/claims",{method:"POST",
      headers:{authorization:"Bearer "+bearer,"content-type":"application/json"},body:JSON.stringify(config)}));
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true");
    vi.stubEnv("AI_APPLY_ROLLOUT","pilot");
    vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS",first.candidateId);
    try {
      for (const ticket of [first,second]) {
        const response=await poll();
        const raw=await response.text();
        expect(response.status,raw).toBe(200);
        const claim=JSON.parse(raw);
        expect(claim).toMatchObject({manifest:{applicationId:ticket.applicationId,candidateId:first.candidateId,
          artifact:{exportId:ticket.artifact,sha256:binding.resumeSha256}},browserPolicy:{kind:"linkedin_easy_apply"}});
        expect((await poll()).status).toBe(204);
        const req=new Request(request.url,{headers:{authorization:"Bearer "+bearer,"x-browser-worker-lease":claim.leaseToken}});
        const facts=await getBrowserQueueFacts(req,claim.requestId) as {browserSubmission:{factsDigest:string}};
        await recordBrowserQueueResult(req,claim.requestId,{...prepared,browserReview:true});
        const grant=await reserveEmployerBrowserAttempt(req,claim.requestId,{profileVersion:"v1",factsDigest:facts.browserSubmission.factsDigest});
        expect((await db.pool!.query("SELECT application_stage FROM applications WHERE id=$1",[ticket.applicationId])).rows[0].application_stage).toBe("ready_for_application");
        const receipt={attemptId:grant.attemptId,externalReference:"fixture-"+randomUUID(),appliedAt:new Date().toISOString(),jobUrl:claim.jobUrl,receiptUrl:claim.jobUrl};
        expect(await recordEmployerBrowserReceipt(req,claim.requestId,receipt)).toMatchObject({status:"submitted",duplicate:false});
        expect(await recordEmployerBrowserReceipt(req,claim.requestId,receipt)).toMatchObject({status:"submitted",duplicate:true});
      }
      expect((await poll()).status).toBe(204);
      expect((await db.pool!.query("SELECT source,changed_by_name FROM application_stage_history WHERE application_id=ANY($1::uuid[])",[[first.applicationId,second.applicationId]])).rows)
        .toEqual(Array(2).fill({source:"ai_auto_apply",changed_by_name:"AI Auto Apply"}));
      expect((await db.pool!.query("SELECT id FROM browser_worker_queue_jobs WHERE application_id=ANY($1::uuid[])",[[control.applicationId,pending.applicationId]])).rowCount).toBe(0);
    } finally {
      vi.stubEnv("AI_APPLY_ROLLOUT","all");
      vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","false");
    }
  });
  it("recovers a PDF prerequisite and requires a staff reset for a previously unsupported destination", async () => {
    const dbPool = db.pool!;
    const employer = await seedReviewed(binding.resumeSha256,20,"employer");
    const unsupported = await seedReviewed(binding.resumeSha256,20,"employer",employer.candidateId);
    const missingPdf = await seedReviewed(binding.resumeSha256,20,"employer",employer.candidateId);
    const missingUrl = await seedReviewed(binding.resumeSha256,20,"employer",employer.candidateId);
    const missingReviewer = await seedReviewed(binding.resumeSha256,20,"employer",employer.candidateId);
    const unenrolled = await seedReviewed(binding.resumeSha256,20,"employer");
    const missingProfile = await seedReviewed(binding.resumeSha256,20,"employer");
    const employerPolicy = {...site,singlePageSubmit:true};
    const pc = randomUUID(), secret = "tbwq_"+hash(pc);
    await dbPool.query("INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by) VALUES($1,'Employer PC',$2,$3)",[pc,hash(secret),actor]);
    await dbPool.query("UPDATE jobs SET apply_url='https://unknown-employer.test/jobs/one',source_url=$2 WHERE id=$1",[unsupported.jobId,binding.jobUrl]);
    await dbPool.query("UPDATE application_resume_exports SET status='pending' WHERE id=$1",[missingPdf.artifact]);
    await dbPool.query("UPDATE jobs SET apply_url=' ',source_url=NULL WHERE id=$1",[missingUrl.jobId]);
    await dbPool.query("UPDATE applications SET ae_reviewed_by_user_id=NULL,reviewed_by_user_id=NULL WHERE id=$1",[missingReviewer.applicationId]);
    const poll = (origins = [site.origin]) => claimFromLab(new Request("http://127.0.0.1/claims",{method:"POST",
      headers:{authorization:"Bearer "+secret,"content-type":"application/json"},body:JSON.stringify({
        profiles:[employer,unenrolled].map(({candidateId})=>({candidateId,profileRef:candidateId,profileVersion:"v1"})),browserSubmissionOrigins:origins})}));
    const issues = async () => (await dbPool.query("SELECT application_id,reason,created_at FROM browser_worker_queue_handoffs WHERE application_id=ANY($1::uuid[]) ORDER BY application_id",
      [[employer,unsupported,missingPdf,missingUrl,missingReviewer,unenrolled,missingProfile].map(t=>t.applicationId)])).rows;
    vi.stubEnv("AI_APPLY_BROWSER_SUBMIT_SITES",JSON.stringify([employerPolicy]));
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","false");
    vi.stubEnv("AI_APPLY_ROLLOUT","pilot");
    vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS",employer.candidateId+","+missingProfile.candidateId);
    try {
      expect((await poll([])).status).toBe(204);
      const first = await issues();
      expect(first).toHaveLength(5);
      for (const [ticket,reason] of [[employer,"employer_worker_unavailable"],[unsupported,"unsupported_platform"],
        [missingPdf,"approved_pdf_unavailable"],[missingUrl,"posting_url_missing"],[missingReviewer,"reviewer_unavailable"]] as const) {
        expect(first).toContainEqual(expect.objectContaining({application_id:ticket.applicationId,reason}));
      }
      expect((await poll([])).status).toBe(204);
      expect(await issues()).toEqual(first); // Tenured blockers keep their original timestamp and audit entry.
      const claimed=await poll();
      expect(claimed.status).toBe(200);
      const claim=await claimed.json();
      expect(claim).toMatchObject({browserPolicy:employerPolicy,jobUrl:employer.jobUrl,manifest:{candidateId:employer.candidateId,applicationId:employer.applicationId}});
      const lease=new Request(request.url,{headers:{authorization:"Bearer "+secret,"x-browser-worker-lease":claim.leaseToken}});
      const facts=await getBrowserQueueFacts(lease,claim.requestId) as {browserSubmission:{factsDigest:string}};
      await recordBrowserQueueResult(lease,claim.requestId,{...prepared,browserReview:true});
      const grant=await reserveEmployerBrowserAttempt(lease,claim.requestId,{profileVersion:"v1",factsDigest:facts.browserSubmission.factsDigest});
      const receipt={attemptId:grant.attemptId,externalReference:"employer-"+randomUUID(),jobUrl:claim.jobUrl,receiptUrl:site.receiptUrl,appliedAt:new Date().toISOString()};
      expect(await recordEmployerBrowserReceipt(lease,claim.requestId,receipt)).toMatchObject({status:"submitted",duplicate:false});
      expect(await recordEmployerBrowserReceipt(lease,claim.requestId,receipt)).toMatchObject({status:"submitted",duplicate:true});
      expect((await poll()).status).toBe(204);
      expect((await dbPool.query("SELECT count(*)::int AS n FROM browser_worker_queue_routing_events WHERE application_id=$1 AND reason='unsupported_platform'",[unsupported.applicationId])).rows[0].n).toBe(1);
      await dbPool.query("UPDATE application_resume_exports SET status='created' WHERE id=$1",[missingPdf.artifact]);
      const next=await poll();
      expect(next.status).toBe(200);
      const second=await next.json();
      expect(second.manifest.applicationId).toBe(missingPdf.applicationId);
      const secondLease=new Request(request.url,{headers:{authorization:"Bearer "+secret,"x-browser-worker-lease":second.leaseToken}});
      await recordBrowserQueueResult(secondLease,second.requestId,{status:"prepared",reason:"final_review_ready"});
      await dbPool.query("UPDATE jobs SET apply_url=$1 WHERE id=$2",[site.origin+"/jobs/new-qualified",unsupported.jobId]);
      expect((await poll()).status).toBe(204); // The corrected URL alone does not release a manual handoff.
      const { rows: [selected] } = await dbPool.query(`SELECT (${aiHandoffEventId}) AS "runId",
        to_jsonb(ai_issue.created_at)#>>'{}' AS "createdAt" FROM browser_worker_queue_handoffs ai_issue
        WHERE ai_issue.application_id=$1 AND ai_issue.reason='unsupported_platform'`, [unsupported.applicationId]);
      expect(selected).toMatchObject({ runId: expect.any(String) });
      expect(await resetAiApplyActivity(unsupported.applicationId,actor,selected)).toMatchObject({ status:"queued", reason:null });
      const fixed=await poll();
      expect(fixed.status).toBe(200);
      expect(await fixed.json()).toMatchObject({
        jobUrl: site.origin+"/jobs/new-qualified",
        manifest: { applicationId: unsupported.applicationId },
      });
      expect((await dbPool.query("SELECT source FROM application_stage_history WHERE application_id=$1",[employer.applicationId])).rows).toEqual([{source:"ai_auto_apply"}]);
      expect((await dbPool.query("SELECT id FROM browser_worker_queue_jobs WHERE application_id=ANY($1::uuid[])",[[unenrolled.applicationId,missingProfile.applicationId]])).rowCount).toBe(0);
    } finally {
      vi.stubEnv("AI_APPLY_ROLLOUT","all"); vi.stubEnv("AI_APPLY_BROWSER_SUBMIT_SITES",undefined);
      vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS",undefined);
    }
  });
  it("canonicalizes only direct title-slug postings identically in routing SQL and web code",async () => {
    const canonical="https://www.linkedin.com/jobs/view/123";
    const slug="https://www.linkedin.com/jobs/view/3d-designer-at-example-123/?trackingId=e%3D";
    const cases=[
      [slug,canonical,canonical],[null,slug,canonical],["https://employer.example/jobs/123",slug,null],
      ["https://www.linkedin.com/jobs/search/?currentJobId=123",null,null],
      ["https://www.linkedin.com/jobs/view/title--123",null,null],["https://www.linkedin.com/jobs/view/1-123",null,null],
      ["https://www.linkedin.com/jobs/view/title-123?currentJobId=456",null,null],
      ["https://www.linkedin.com.evil.test/jobs/view/real-123",null,null],
      ["https://www.linkedin.com/jobs/view/real-123/apply",null,null],["https://www.linkedin.com/jobs/view/real-123#new",null,null],
    ];
    for(const [apply,source,expected] of cases){
      const result=await db.pool!.query(`SELECT ${BROWSER_QUEUE_JOB_URL_SQL} AS canonical FROM (SELECT $1::text AS apply_url,$2::text AS source_url) j`,[apply,source]);
      expect(result.rows[0].canonical).toBe(expected);
      expect(browserQueueJobUrl(apply ?? source)).toBe(expected);
    }
  });
  it("preserves numeric-only manual preparation for unselected candidates while the scoped worker can claim the same title-slug posting",async () => {
    const pilot=await seedReviewed(binding.resumeSha256,20,"linkedin");
    const ordinary=await seedReviewed(binding.resumeSha256,20,"linkedin");
    const pc=randomUUID(), secret="tbwq_"+hash(pc), canonical=binding.jobUrl;
    const slug=canonical.replace(/(\d+)$/,"engineer-at-example-$1");
    const poll=() => claimBrowserQueueJob(new Request(request.url,{headers:{authorization:"Bearer "+secret}}),{
      profiles:[pilot,ordinary].map(({candidateId})=>({candidateId,profileRef:candidateId,profileVersion:"v1"})),browserSubmissionOrigins:["https://www.linkedin.com"]});
    const dbPool=db.pool!;
    await dbPool.query("INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by) VALUES($1,'Isolated PC',$2,$3)",[pc,hash(secret),actor]);
    await dbPool.query("UPDATE jobs SET apply_url=$1 WHERE id=ANY($2::uuid[])",[slug,[pilot.jobId,ordinary.jobId]]);
    vi.stubEnv("AI_APPLY_ROLLOUT","pilot"); vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS",pilot.candidateId);
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true");
    try {
      expect(await poll()).toBeNull();
      const manual=() => enqueueBrowserQueueJob({applicationId:ordinary.applicationId,workerId:pc},actor,"manual-"+ordinary.applicationId);
      await expect(manual()).rejects.toMatchObject({status:409});
      await expect(routeAiApplyTicket(ordinary.applicationId,actor,"refuse-"+ordinary.applicationId,pc,false,true)).rejects.toMatchObject({status:403});
      expect(await routeAiApplyTicket(pilot.applicationId,actor,"slug-"+pilot.applicationId,pc,false,true)).toMatchObject({status:"queued"});
      const claim=await poll();
      expect(claim).toMatchObject({jobUrl:canonical,manifest:{applicationId:pilot.applicationId},browserPolicy:{kind:"linkedin_easy_apply"}});
      const claimed=new Request(request.url,{headers:{authorization:"Bearer "+secret,"x-browser-worker-lease":claim!.leaseToken}});
      await recordBrowserQueueResult(claimed,claim!.requestId,{status:"prepared",reason:"final_review_ready"});
      await dbPool.query("UPDATE jobs SET apply_url=$1 WHERE id=$2",[canonical+"/?trackingId=test",ordinary.jobId]);
      expect(await manual()).toMatchObject({duplicate:false});
      const draft=await poll();
      expect(draft).toMatchObject({jobUrl:canonical,manifest:{applicationId:ordinary.applicationId}});
      expect(draft).not.toHaveProperty("browserPolicy");
      const draftRequest=new Request(request.url,{headers:{authorization:"Bearer "+secret,"x-browser-worker-lease":draft!.leaseToken}});
      await recordBrowserQueueResult(draftRequest,draft!.requestId,{status:"prepared",reason:"final_review_ready"});
      expect((await dbPool.query("SELECT queue_lane,status FROM browser_worker_queue_jobs WHERE id=$1",[draft!.requestId])).rows).toEqual([{queue_lane:"manual",status:"prepared"}]);
      expect((await dbPool.query("SELECT applied_at,application_stage FROM applications WHERE id=$1",[ordinary.applicationId])).rows).toEqual([{applied_at:null,application_stage:"ready_for_application"}]);
    } finally {
      vi.stubEnv("AI_APPLY_ROLLOUT","all"); vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS",undefined); vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","false");
    }
  });
  it("pins a LinkedIn receipt to the canonical posting, the opted-in PC and the reviewed AI ticket", async () => {
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true");
    try {
      const job=await fixture("ai_apply",binding.resumeSha256,20,"linkedin");
      const {claimedRequest:req,requestId:id}=job;
      if (!req || !job.jobUrl) throw Error("LinkedIn claim missing");
      const next = await seedReviewed(binding.resumeSha256,20,"linkedin",job.candidateId);
      expect(await routeAiApplyTicket(next.applicationId,actor,"sequence-"+next.applicationId,null,false,true)).toMatchObject({status:"queued"});
      const poll = () => claimBrowserQueueJob(request,{profiles:[{candidateId:job.candidateId,profileRef:job.candidateId,profileVersion:"v1"}],
        browserSubmissionOrigins:["https://www.linkedin.com"]});
      await recordBrowserQueueResult(req,id,{...prepared,browserReview:true});
      expect(await Promise.all([poll(),poll()])).toEqual([null,null]);
      const snapshot={factsDigest:job.factsDigest,profileVersion:"v1"};
      await expect(reserveBrowserSubmission(req,id,snapshot)).rejects.toThrow();
      vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","false");
      await expect(reserveEmployerBrowserAttempt(req,id,snapshot)).rejects.toThrow();
      vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true");
      vi.stubEnv("AI_APPLY_ROLLOUT","off");
      await expect(reserveEmployerBrowserAttempt(req,id,snapshot)).rejects.toThrow();
      expect((await db.pool!.query("SELECT id FROM browser_worker_submission_attempts WHERE application_id=$1",[job.applicationId])).rowCount).toBe(0);
      vi.stubEnv("AI_APPLY_ROLLOUT","all");
      const grant=await reserveEmployerBrowserAttempt(req,id,snapshot);
      expect(await Promise.all([poll(),poll()])).toEqual([null,null]);
      const receipt={attemptId:grant.attemptId,externalReference:"fixture-accepted-86",jobUrl:job.jobUrl,receiptUrl:job.jobUrl,appliedAt:new Date().toISOString()};
      await expect(recordEmployerBrowserReceipt(req,id,{...receipt,receiptUrl:"https://www.linkedin.com/jobs/view/22333"})).rejects.toThrow();
      expect((await db.pool!.query("SELECT application_stage FROM applications WHERE id=$1",[job.applicationId])).rows[0].application_stage).toBe("ready_for_application");
      vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","false");
      vi.stubEnv("AI_APPLY_ROLLOUT","off");
      expect(await recordEmployerBrowserReceipt(req,id,receipt)).toMatchObject({status:"submitted",duplicate:false});
      expect(await recordEmployerBrowserReceipt(req,id,receipt)).toMatchObject({status:"submitted",duplicate:true});
      expect((await db.pool!.query("SELECT source FROM application_stage_history WHERE application_id=$1",[job.applicationId])).rows).toEqual([{source:"ai_auto_apply"}]);
      vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true");
      vi.stubEnv("AI_APPLY_ROLLOUT","all");
      const [claim,...additional] = (await Promise.all([poll(),poll()])).filter(c => c !== null);
      expect(additional).toHaveLength(0);
      expect(claim?.manifest.applicationId).toBe(next.applicationId);
      const nextRequest = new Request(request.url,{headers:{authorization:"Bearer "+bearer,"x-browser-worker-lease":claim!.leaseToken}});
      await recordBrowserQueueResult(nextRequest,claim!.requestId,{status:"prepared",reason:"final_review_ready"});
    } finally {
      vi.stubEnv("AI_APPLY_ROLLOUT","all");
      vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","false");
    }
  });
  it("parallel idle polls prefer an existing review handoff and backfill the next ticket under its recorded reviewer", async () => {
    const earlier = await seedReviewed(binding.resumeSha256,20,"linkedin");
    const waiting = await seedReviewed(binding.resumeSha256,20,"linkedin",earlier.candidateId);
    const helper = randomUUID(), pc = randomUUID(), secret = "tbwq_"+hash(pc);
    const dbPool = db.pool!;
    await dbPool.query("INSERT INTO profiles VALUES ($1,true)",[helper]);
    await dbPool.query("INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by) VALUES($1,'Idle PC',$2,$3)",[pc,hash(secret),actor]);
    await dbPool.query("UPDATE applications SET ae_reviewed_at=now()-interval '1 day' WHERE id=$1",[earlier.applicationId]);
    await dbPool.query(`INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason) VALUES
      ($1,$2,'candidate_profile_not_registered'),($3,$2,'review_handoff_pending')`,[earlier.applicationId,helper,waiting.applicationId]);
    const poll = () => claimFromLab(new Request("http://127.0.0.1/claims",{method:"POST",
      headers:{authorization:"Bearer "+secret,"content-type":"application/json"},body:JSON.stringify({
        profiles:[{candidateId:earlier.candidateId,profileRef:earlier.candidateId,profileVersion:"v1"}],
        browserSubmissionOrigins:["https://www.linkedin.com"]})}));
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true");
    try {
      for (const [ticket,expectedRequester] of [[waiting,helper],[earlier,actor]] as const) {
        const polls = await Promise.all([poll(),poll()]);
        expect(polls.map(p => p.status).sort()).toEqual([200,204]);
        const claim = await polls.find(p => p.status===200)!.json();
        expect(claim.manifest.applicationId).toBe(ticket.applicationId);
        expect((await dbPool.query("SELECT requested_by FROM browser_worker_queue_jobs WHERE application_id=$1",[ticket.applicationId])).rows)
          .toEqual([{requested_by:expectedRequester}]);
        const local = new Request(request.url,{headers:{authorization:"Bearer "+secret,"x-browser-worker-lease":claim.leaseToken}});
        await recordBrowserQueueResult(local,claim.requestId,{status:"prepared",reason:"final_review_ready"});
      }
      expect((await poll()).status).toBe(204);
    } finally { vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","false"); }
  });
  it("routes employer jobs only to capable PCs, consumes one reservation, and records an observed receipt exactly once", async () => {
    vi.stubEnv("AI_APPLY_BROWSER_SUBMIT_SITES",JSON.stringify([site]));
    try {
      expect(parseEmployerPolicy({...site,origin:"https://www.linkedin.com",receiptUrl:"https://www.linkedin.com/thanks"})).toBeNull();
      expect(parseEmployerPolicy({...site,singlePageSubmit:true})).toEqual({...site,singlePageSubmit:true});
      for (const invalid of [false,"true",null,1,undefined]) expect(parseEmployerPolicy({...site,singlePageSubmit:invalid})).toBeNull();
      expect(parseEmployerPolicy({...site,receiptUrl:"https://careers.employer.test.other.test/thanks"})).toBeNull();
      const job = await fixture("ai_apply",binding.resumeSha256,20,"employer");
      const {claimedRequest:req,requestId:id}=job;
      if (!req || !job.jobUrl) throw Error("Employer claim missing");
      await recordBrowserQueueResult(req,id,{...prepared,browserReview:true});
      const snapshot={factsDigest:job.factsDigest,profileVersion:"v1"};
      await expect(reserveBrowserSubmission(req,id,snapshot)).rejects.toThrow();
      vi.stubEnv("AI_APPLY_BROWSER_SUBMIT_SITES",JSON.stringify([{...site,submitLabel:"Send application"}]));
      await expect(reserveEmployerBrowserAttempt(req,id,snapshot)).rejects.toThrow();
      vi.stubEnv("AI_APPLY_BROWSER_SUBMIT_SITES",JSON.stringify([site]));
      const reservations=await Promise.allSettled([reserveEmployerBrowserAttempt(req,id,snapshot),reserveEmployerBrowserAttempt(req,id,snapshot)]);
      expect(reservations.filter(r=>r.status==="fulfilled")).toHaveLength(1);
      const grant=reservations.find(r=>r.status==="fulfilled")!;
      if (grant.status!=="fulfilled") throw Error("Missing reservation");
      const receipt={attemptId:grant.value.attemptId,externalReference:"fixture-"+randomUUID(),jobUrl:job.jobUrl,receiptUrl:site.receiptUrl,appliedAt:new Date().toISOString()};
      await expect(recordEmployerBrowserReceipt(request,id,receipt)).rejects.toThrow();
      await expect(reconcileBrowserSubmission(id,receipt)).rejects.toThrow();
      for(const invalid of [{jobUrl:site.origin+"/jobs/other"},{receiptUrl:site.origin+"/thanks"},{appliedAt:"2001-01-01T00:00:00.000Z"}]) {
        await expect(recordEmployerBrowserReceipt(req,id,{...receipt,...invalid})).rejects.toThrow();
      }
      await recordSubmissionObservation(req,id,{attemptId:receipt.attemptId,reason:"browser_submit_unconfirmed"});
      expect((await db.pool!.query("SELECT application_stage FROM applications WHERE id=$1",[job.applicationId])).rows[0].application_stage).toBe("ready_for_application");
      await db.pool!.query("UPDATE applications SET review_status='pending' WHERE id=$1",[job.applicationId]);
      expect((await recordEmployerBrowserReceipt(req,id,receipt)).status).toBe("receipt_sync_pending");
      await db.pool!.query("UPDATE applications SET review_status='approved' WHERE id=$1",[job.applicationId]);
      const results=await Promise.all([recordEmployerBrowserReceipt(req,id,receipt),retryStoredBrowserReceipt(job.applicationId,actor)]);
      expect(results.map(r=>r.duplicate).sort()).toEqual([false,true]);
      await expect(recordEmployerBrowserReceipt(req,id,{...receipt,externalReference:"other"})).rejects.toThrow();
      expect((await db.pool!.query("SELECT source FROM application_stage_history WHERE application_id=$1",[job.applicationId])).rows).toEqual([{source:"ai_auto_apply"}]);
      expect((await db.pool!.query("SELECT metadata->>'evidenceType' AS evidence FROM audit_logs WHERE entity_id=$1",[job.applicationId])).rows).toEqual([{evidence:"worker_browser"}]);
    } finally {vi.stubEnv("AI_APPLY_BROWSER_SUBMIT_SITES","[]");}
  });
  it.skipIf(!process.env.AI_APPLY_WORKER_TEST_ROOT)("keeps a prepared ticket at human review without calling the synthetic submission partner", async () => {
    const root = process.env.AI_APPLY_WORKER_TEST_ROOT!;
    const requireWorker = createRequire(join(root, "package.json"));
    const { createDedicatedBrowserWorker } = requireWorker("./dist/applications/dedicated-browser-worker");
    const { runDedicatedWorker } = requireWorker("./scripts/run-dedicated-worker.cjs");
    const pdf = "%PDF-1.7 Synthetic auto-apply fixture";
    const job = await fixture("ai_apply", hash(pdf), Buffer.byteLength(pdf));
    const profile = { candidateId: job.candidateId, profileRef: job.candidateId, profileVersion: "v1", connectionMode: "existing_chrome" };
    const row = (await db.pool!.query("SELECT * FROM browser_worker_queue_jobs WHERE id=$1", [job.requestId])).rows[0];
    const endpoint = process.env.AI_APPLY_PROVIDER_ENDPOINT!;
    let sends = 0, recordings = 0;
    const transport: typeof fetch = async (url, options) => {
      const req = new Request(url, options);
      if (req.url === endpoint) {
        sends++;
        expect(req.headers.get("authorization")).toBeNull();
        const order = await req.json();
        const [payload,mac] = order.grant.split(".");
        expect(mac).toBe(createHmac("sha256",Buffer.from(process.env.AI_APPLY_GRANT_KEY!,"hex")).update(payload).digest("base64url"));
        const {version,purpose,expiresAt,...bound} = JSON.parse(Buffer.from(payload,"base64url").toString());
        expect([version,purpose]).toEqual([1,"talentos.submit"]);
        expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());
        expect(order.attemptId).toBe(bound.attemptId);
        return Response.json(signed({...bound,appliedAt:new Date().toISOString(),externalReference:"fixture-"+randomUUID()}));
      }
      if (req.url.endsWith("/claims")) return Response.json({requestId:job.requestId,attempt:1,leaseToken:token,
        leaseExpiresAt:new Date(row.lease_expires_at).toISOString(),jobUrl:row.job_url,expectedDialogHeading:row.expected_dialog_heading,
        manifest:{version:1,mode:"prepare",effectiveStage:"ready_for_application",applicationId:job.applicationId,candidateId:job.candidateId,
          jobId:job.jobId,jobVersion:row.job_version,profileRef:profile.profileRef,profileVersion:profile.profileVersion,
          artifact:{exportId:row.export_id,resumeVersionId:row.resume_version_id,sha256:row.content_sha256,byteLength:Buffer.byteLength(pdf),contentType:"application/pdf"}}});
      if (req.url.endsWith("/artifact")) return new Response(pdf,{headers:{"Content-Type":"application/pdf"}});
      if (req.url.endsWith("/facts")) return Response.json(await getBrowserQueueFacts(req,job.requestId));
      if (req.url.endsWith("/result")) return Response.json(await recordBrowserQueueResult(req,job.requestId,await req.json()));
      if (req.url.endsWith("/submission-attempt")) return Response.json(await reserveBrowserSubmission(req,job.requestId,await req.json()),{status:201});
      if (req.url.endsWith("/submission-receipt")) {
        const ack = await reconcileBrowserSubmission(job.requestId,await req.json());
        if (++recordings === 1) throw new Error("Simulated lost response after database commit");
        return Response.json(ack);
      }
      throw new Error("Unexpected fixture request");
    };
    const pc = createDedicatedBrowserWorker("linkedin",{TALENTOS_DEDICATED_BASE_URL:"https://talent.skarion.com",
      TALENTOS_DEDICATED_WORKER_KEY:bearer,TALENTOS_APPROVED_SUBMISSION_ENDPOINT:endpoint},{fetch:transport});
    const prepare = Object.assign(async (_profile:unknown,_job:unknown,bytes:Uint8Array) => {
      expect(Buffer.from(bytes).toString()).toBe(pdf);
      return {status:"prepared",reason:"final_review_ready",resumeSelected:true,missingQuestions:[],reviewTabRetained:true};
    },{managesExistingChromeLock:true});
    const events: {status:string}[] = [];
    await runDedicatedWorker({worker:pc,registry:{profiles:[profile]},mode:"linkedin",once:true,prepare,emit:(e:{status:string})=>events.push(e)});
    expect(events.at(-1)).toMatchObject({status:"prepared",manualReview:true});
    expect([sends,recordings]).toEqual([0,0]);
    expect((await db.pool!.query("SELECT application_stage,ae_applied_at FROM applications WHERE id=$1",[job.applicationId])).rows)
      .toEqual([{application_stage:"ready_for_application",ae_applied_at:null}]);
    expect((await db.pool!.query("SELECT id FROM browser_worker_submission_attempts WHERE request_id=$1",[job.requestId])).rows)
      .toEqual([]);
  });
  it("preserves ordinary preparation and returns an old worker's AI ticket for staff", async () => {
    const manual=await fixture("manual");
    await recordBrowserQueueResult(request,manual.requestId,{status:"prepared",reason:"final_review_ready"});
    expect((await db.pool!.query("SELECT status FROM browser_worker_queue_jobs WHERE id=$1",[manual.requestId])).rows[0].status).toBe("prepared");
    const legacy=await fixture();
    await recordBrowserQueueResult(request,legacy.requestId,{status:"prepared",reason:"final_review_ready"});
    expect((await db.pool!.query("SELECT result FROM browser_worker_queue_jobs WHERE id=$1",[legacy.requestId])).rows[0].result.reason).toBe("submission_worker_update_required");
    for (const submissionBlocker of ["submission_endpoint_not_configured","submission_endpoint_mismatch"]) {
      const job=await fixture();
      await expect(recordBrowserQueueResult(request,job.requestId,{...prepared,submissionBlocker})).rejects.toThrow();
      await recordBrowserQueueResult(request,job.requestId,{status:"prepared",reason:"final_review_ready",submissionBlocker});
      expect((await db.pool!.query("SELECT result FROM browser_worker_queue_jobs WHERE id=$1",[job.requestId])).rows[0].result)
        .toEqual({status:"needs_human",reason:submissionBlocker});
    }
  });
  it("reserves once, holds an unknown delivery, and commits one attributed stage transition on concurrent receipt replay", async () => {
    const job=await fixture();
    await recordBrowserQueueResult(request,job.requestId,prepared);
    const body={factsDigest:job.factsDigest,profileVersion:"v1"};
    await expect(reserveBrowserSubmission(request,job.requestId,{...body,profileVersion:"someone-else"})).rejects.toThrow();
    const attempts=await Promise.allSettled([reserveBrowserSubmission(request,job.requestId,body),reserveBrowserSubmission(request,job.requestId,body)]);
    expect(attempts.filter(a=>a.status==="fulfilled")).toHaveLength(1);
    const grant=attempts.find(a=>a.status==="fulfilled")!;
    if(grant.status!=="fulfilled") throw Error("Grant missing");
    expect((await db.pool!.query("SELECT status FROM browser_worker_submission_attempts WHERE request_id=$1",[job.requestId])).rows[0].status).toBe("submission_unknown");
    await expect(retryStoredBrowserReceipt(job.applicationId,actor)).rejects.toThrow("no verified receipt");
    const report = (reason:string) => recordSubmissionObservation(request,job.requestId,{attemptId:grant.value.attemptId,reason});
    await expect(report("made_up_reason")).rejects.toThrow();
    await report("partner_timeout");
    await report("partner_response_unavailable");
    expect((await db.pool!.query("SELECT observed_reason FROM browser_worker_submission_attempts WHERE request_id=$1",[job.requestId])).rows[0].observed_reason).toBe("partner_timeout");
    const payload=signed({...binding,...job,attemptId:grant.value.attemptId,appliedAt:new Date().toISOString(),externalReference:"test-"+randomUUID()});
    await expect(reconcileBrowserSubmission(job.requestId,{...payload,signature:"a".repeat(86)})).rejects.toThrow();
    const results=await Promise.all([reconcileBrowserSubmission(job.requestId,payload),reconcileBrowserSubmission(job.requestId,payload)]);
    expect(results.map(x=>x.duplicate).sort()).toEqual([false,true]);
    expect(results.every(x=>x.status==="submitted")).toBe(true);
    await report("receipt_acknowledgement_unavailable");
    expect((await db.pool!.query("SELECT application_stage,ae_applied_by_name FROM applications WHERE id=$1",[job.applicationId])).rows[0]).toEqual({application_stage:"applied",ae_applied_by_name:"AI Auto Apply"});
    expect((await db.pool!.query("SELECT source FROM application_stage_history WHERE application_id=$1",[job.applicationId])).rows).toEqual([{source:"ai_auto_apply"}]);
    expect((await db.pool!.query("SELECT metadata FROM audit_logs WHERE entity_id=$1",[job.applicationId])).rows).toEqual([
      {metadata:{source:"ai_auto_apply",stage:"applied",workerId:worker,requestedBy:actor,attemptId:grant.value.attemptId,requestId:job.requestId}}]);
  });
  it("invalidates changed answers and preserves signed receipts when a manual stage edit prevents synchronization", async () => {
    const job=await fixture();
    await recordBrowserQueueResult(request,job.requestId,prepared);
    await db.pool!.query("UPDATE candidates SET name='Edited' WHERE id=$1",[job.candidateId]);
    await expect(reserveBrowserSubmission(request,job.requestId,{factsDigest:job.factsDigest,profileVersion:"v1"})).rejects.toThrow();
    const second=await fixture();
    await recordBrowserQueueResult(request,second.requestId,prepared);
    const grant=await reserveBrowserSubmission(request,second.requestId,{factsDigest:second.factsDigest,profileVersion:"v1"});
    await db.pool!.query("UPDATE applications SET review_status='pending' WHERE id=$1",[second.applicationId]);
    const envelope=signed({...binding,...second,attemptId:grant.attemptId,appliedAt:new Date().toISOString(),externalReference:"test-"+randomUUID()});
    expect((await reconcileBrowserSubmission(second.requestId,envelope)).status).toBe("receipt_sync_pending");
    expect((await db.pool!.query("SELECT applied_at FROM applications WHERE id=$1",[second.applicationId])).rows[0].applied_at).toBeNull();
    await db.pool!.query("UPDATE applications SET review_status='approved' WHERE id=$1",[second.applicationId]);
    expect((await retryStoredBrowserReceipt(second.applicationId,actor)).status).toBe("submitted");
    expect((await db.pool!.query("SELECT metadata->>'reconciledBy' AS staff FROM audit_logs WHERE entity_id=$1",[second.applicationId])).rows[0].staff).toBe(actor);
  });
  it("refuses to retire a worker with queued, leased, or active prepared work", async () => {
    const pc = await registerBrowserQueueWorker({ label: "Active fixture PC" }, actor);
    const job = await seedReviewed(binding.resumeSha256, 20);
    const { job: queued } = await enqueueBrowserQueueJob({ applicationId: job.applicationId, workerId: pc.workerId }, actor,
      `retirement-${job.applicationId}`);
    const retire = () => revokeBrowserQueueWorker(pc.workerId, actor);
    await expect(retire()).rejects.toMatchObject({ status: 409 });
    const headers = { authorization: `Bearer ${pc.credential}` };
    const claim = await claimBrowserQueueJob(new Request(request.url, { headers }), {
      profiles: [{ candidateId: job.candidateId, profileRef: job.candidateId, profileVersion: "v1" }],
    });
    expect(claim?.requestId).toBe(queued.requestId);
    await expect(retire()).rejects.toMatchObject({ status: 409 });
    const leased = new Request(request.url, { headers: { ...headers, "x-browser-worker-lease": claim!.leaseToken } });
    await recordBrowserQueueResult(leased, queued.requestId, { status: "prepared", reason: "final_review_ready" });
    await expect(retire()).rejects.toMatchObject({ status: 409 });
    expect(await getBrowserQueueJob(job.applicationId)).toMatchObject({ job: { requestId: queued.requestId, status: "prepared" } });
  });
  it("retires a settled worker without deleting history and guards unresolved submissions even with AI Apply disabled", async () => {
    const pc = await registerBrowserQueueWorker({ label: "Retiring fixture PC" }, actor);
    const job = await seedReviewed(binding.resumeSha256, 20);
    const { job: queued } = await enqueueBrowserQueueJob({ applicationId: job.applicationId, workerId: pc.workerId }, actor,
      `retirement-${job.applicationId}`);
    const headers = { authorization: `Bearer ${pc.credential}` };
    const profiles = [{ candidateId: job.candidateId, profileRef: job.candidateId, profileVersion: "v1" }];
    const poll = () => claimBrowserQueueJob(new Request(request.url, { headers }), { profiles });
    const claim = await poll();
    expect(claim?.requestId).toBe(queued.requestId);
    const leased = new Request(request.url, { headers: { ...headers, "x-browser-worker-lease": claim!.leaseToken } });
    await recordBrowserQueueResult(leased, queued.requestId, { status: "failed", reason: "chrome_connection_required" });
    const historical = await getBrowserQueueJob(job.applicationId);
    await db.pool!.query(`INSERT INTO browser_worker_submission_attempts
      (request_id, application_id, provider, receipt_public_key, facts_digest, expires_at)
      VALUES ($1, $2, $3, $4, $5, now() + interval '5 minutes')`,
    [queued.requestId, job.applicationId, binding.provider, publicKey, binding.factsDigest]);
    const retire = () => revokeBrowserQueueWorker(pc.workerId, actor);
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "false");
    try {
      await expect(retire()).rejects.toMatchObject({ status: 409 });
      await db.pool!.query(`UPDATE browser_worker_submission_attempts SET status='receipt_sync_pending', confirmed_at=now(),
        external_reference=$2, receipt='{}' WHERE request_id=$1`, [queued.requestId, `fixture-${queued.requestId}`]);
      await expect(retire()).rejects.toMatchObject({ status: 409 });
      await db.pool!.query("UPDATE browser_worker_submission_attempts SET status='submitted' WHERE request_id=$1", [queued.requestId]);
      expect(await retire()).toEqual({ revoked: true });
      expect(await retire()).toEqual({ revoked: false });
      await expect(poll()).rejects.toMatchObject({ status: 401 });
      expect((await listBrowserQueueWorkers()).workers.map(worker => worker.id)).not.toContain(pc.workerId);
      expect(await getBrowserQueueJob(job.applicationId)).toEqual(historical);
    } finally {
      vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    }
  });
});
