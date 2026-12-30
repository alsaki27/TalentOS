import { allowsLabSignup, type LabJob } from "@/server/services/labSignup";
import { createHash, randomUUID } from "node:crypto";
import { query, queryOne, sql } from "@/server/db/neon";
import { encryptSecret, decryptSecret, isEncryptionAvailable } from "@/server/security/secretCrypto";
import { hasActiveSharedGmailAccount, listActiveSharedGmailAccount } from "@/server/repositories/gmailIntegrationRepository";
import { localFakeGmailRequested, localFakeSharedMailboxAccount } from "@/server/services/localFakeGmailMailbox";
import { countForwardedMail, locateEmployerAccountRecoveryEmail, readVerifiedEmployerAccountRecoveryMessage, traceAccountMail } from "@/server/services/employerAccountRecoveryEmailLocator";
import { describeEmailLinks, describeEmailWording, extractRecoveryLinkCandidates } from "@/server/services/accountRecoveryEmailContent";
import { readEmployerEmailVerificationCode } from "@/server/services/emailCodeReader";
import { findApprovedLoginEmail } from "@/server/services/candidateAccountEmail";
import { transitionAccountOrchestrator, type AccountOrchestratorState } from "@/server/services/accountOrchestrator";
import { runRecoveryLinkSelector } from "@/server/services/aiApplyAgents/recoveryLinkSelectorService";
import { isExcludedRecoveryPortal } from "@/lib/ai/ai-apply-agents/recoveryLinkSelector";
import { portalKey } from "@/lib/employerAccountObservation";
import { BrowserWorkerQueueError, leaseHash, withQueueLease } from "@/server/services/browserWorkerQueueService";
import { isAutomationEffective, isAutomationEnabledIgnoringPause } from "@/server/services/automationControls";
import { isWorkdayTenantOrigin, workdayAccountsEnabled } from "@/server/services/workdayAccounts";
import { employerAccountSiteForOrigin } from "@/server/services/employerAccountSites";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
type RecoveryKind = "password_reset" | "email_verification";
type RecoveryRequest = { id: string; candidate_id: string; application_id: string; request_id: string; worker_id: string;
  portal_origin: string; login_email: string; kind: RecoveryKind; state: string; lease_token_hash: string;
  source_observation_id: string | null; credential_version_id: string | null; requested_at: string };

async function activeRecoveryMailbox() {
  if (localFakeGmailRequested()) return localFakeSharedMailboxAccount();
  return listActiveSharedGmailAccount();
}

function normalizedOrigin(value: unknown): string {
  let url: URL;
  try { if (typeof value !== "string" || value.length > 253) throw 0; url = new URL(value); }
  catch { throw new BrowserWorkerQueueError(400, "Invalid account recovery origin"); }
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash || value !== url.origin) {
    throw new BrowserWorkerQueueError(400, "Account recovery requires the exact HTTPS portal origin");
  }
  return url.origin;
}

function recoveryOrigins(): Set<string> {
  return new Set((process.env.ACCOUNT_RECOVERY_ORIGINS ?? "").split(",").map(value => {
    try { return normalizedOrigin(value.trim()); } catch { return ""; }
  }).filter(Boolean));
}

// Exact configured origins, plus any Workday tenant while the owner's Workday
// switch is on, plus the other sites the owner switched on by name. The caller still binds the origin to its leased ticket.
function recoveryOriginAllowed(origin: string): boolean {
  return recoveryOrigins().has(origin) || (workdayAccountsEnabled() && isWorkdayTenantOrigin(origin)) ||
    employerAccountSiteForOrigin(origin) !== null;
}

// Pause only stops NEW recovery; recoveries already holding a lease finish.


async function pendingLabSignup(job:LabJob, origin:string) {
  return !!await queryOne<{ok:boolean}>(`SELECT true AS ok FROM browser_worker_queue_workers w
    JOIN candidate_employer_credential_versions v ON v.created_by_worker_id=w.id
    WHERE w.id=$1::uuid AND w.revoked_at IS NULL AND w.label='Skarion Lab - 1 VM HOST'
      AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_workers other WHERE other.id<>w.id
        AND other.revoked_at IS NULL AND lower(btrim(other.label))=lower(w.label))
      AND v.application_id=$2::uuid AND v.candidate_id=$3::uuid AND v.worker_request_id=$4::uuid
      AND v.portal_origin=$5 AND v.source='worker_signup' AND v.state='pending' LIMIT 1`,
    [job.worker_id,job.application_id,job.candidate_id,job.id,origin]);
}

async function assertRecoveryEnabled(origin: string, newWork = false, job?:LabJob, kind?:unknown): Promise<void> {
  if (process.env.ACCOUNT_RECOVERY_ENABLED !== "true" ||
      !await (newWork ? isAutomationEffective("account_recovery") : isAutomationEnabledIgnoringPause("account_recovery"))) throw new BrowserWorkerQueueError(404, "Account recovery is disabled");
  if (isExcludedRecoveryPortal(origin) || (!recoveryOriginAllowed(origin) &&
      !(job && await allowsLabSignup(job,kind,origin,pendingLabSignup)))) {
    throw new BrowserWorkerQueueError(403, "This portal is not enabled for automated account recovery");
  }
  if (!isEncryptionAvailable()) throw new BrowserWorkerQueueError(503, "Credential encryption is unavailable");
}

// A read-only availability signal. Only a current lease can open a request.
export async function recoveryAvailableForDesk(origin: string) {
  try {
    await assertRecoveryEnabled(normalizedOrigin(origin), true);
    if(localFakeGmailRequested()) return (await localFakeSharedMailboxAccount())?.status === "active";
    return await hasActiveSharedGmailAccount();
  } catch { return false; }
}

function parseRecoveryId(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new BrowserWorkerQueueError(400, "Invalid recovery request ID");
  return value.toLowerCase();
}

async function approvedLoginEmail(candidateId: string): Promise<string> {
  const email = await findApprovedLoginEmail(candidateId);
  if (!email) throw new BrowserWorkerQueueError(422, "No approved employer login email is available for this candidate");
  return email;
}

/** Start a per-candidate/per-portal recovery, atomically enforcing the active and 2-per-24h limits. */
export async function requestEmployerAccountRecovery(request: Request, requestId: unknown, raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new BrowserWorkerQueueError(400, "Invalid recovery request");
  const body = raw as Record<string, unknown>;
  if (Object.keys(body).some(key => !["origin", "kind"].includes(key)) ||
      !["password_reset", "email_verification"].includes(String(body.kind))) throw new BrowserWorkerQueueError(400, "Invalid recovery request");
  const origin = normalizedOrigin(body.origin);
  // For the temporary verification route, validate the lease before mailbox access.
  const scoped = !recoveryOriginAllowed(origin) && body.kind === "email_verification" &&
    process.env.LAB_SIGNUP_VERIFICATION?.split("|")[1] === origin;
  if (!scoped) await assertRecoveryEnabled(origin, true);
  const mailbox = scoped ? null : await activeRecoveryMailbox();
  if (!scoped && (!mailbox || mailbox.status !== "active")) throw new BrowserWorkerQueueError(503, "Shared recovery mailbox is unavailable");
  return withQueueLease(request, requestId, async job => {
    // Recheck after acquiring the lease in case the kill switch or allowlist changed.
    await assertRecoveryEnabled(origin, true, job, body.kind);
    if (scoped && (await activeRecoveryMailbox())?.status !== "active") throw new BrowserWorkerQueueError(503, "Shared recovery mailbox is unavailable");
    if (job.queue_lane !== "ai_apply" || new URL(job.job_url).origin !== origin) throw new BrowserWorkerQueueError(403, "Recovery origin does not match the leased ticket");
    const loginEmail = await approvedLoginEmail(job.candidate_id);
    const result = await sql().transaction(tx => [
      tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`${job.candidate_id}:${origin}`]),
      tx.query<RecoveryRequest[]>(
        `INSERT INTO employer_account_recovery_requests
           (candidate_id,application_id,request_id,worker_id,portal_origin,login_email,kind,state,lease_token_hash,credential_version_id)
         SELECT a.candidate_id,a.id,$2::uuid,$3::uuid,$4,$5,$6,'requested',$7,
           CASE WHEN $6='email_verification' THEN (SELECT v.id FROM candidate_employer_credential_versions v
             WHERE v.candidate_id=a.candidate_id AND v.application_id=a.id AND v.portal_origin=$4
               AND v.source='worker_signup' AND v.state='pending'
               AND (NOT $9::boolean OR (v.worker_request_id=$2::uuid AND v.created_by_worker_id=$3::uuid AND v.login_email=$5)) ORDER BY v.created_at DESC LIMIT 1) ELSE NULL END
           FROM applications a JOIN candidates c ON c.id=a.candidate_id
          WHERE a.id=$1::uuid AND a.candidate_id=$8::uuid AND c.status='active'
            AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'
            AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM browser_worker_submission_attempts s WHERE s.application_id=a.id)
            AND (NOT $9::boolean OR (EXISTS (SELECT 1 FROM candidate_employer_credential_versions v
              WHERE v.application_id=a.id AND v.candidate_id=a.candidate_id AND v.portal_origin=$4
                AND v.login_email=$5 AND v.state='pending' AND v.source='worker_signup'
                AND v.worker_request_id=$2::uuid AND v.created_by_worker_id=$3::uuid)
              AND NOT EXISTS (SELECT 1 FROM employer_account_recovery_requests prior
                WHERE prior.application_id=a.id AND prior.portal_origin=$4 AND prior.kind='email_verification')))
            AND NOT EXISTS (SELECT 1 FROM employer_account_recovery_requests active
              WHERE active.candidate_id=a.candidate_id AND active.portal_origin=$4
                AND active.state IN ('requested','email_matched','secret_ready','secret_consumed'))
            AND (SELECT count(*) FROM employer_account_recovery_requests recent
              WHERE recent.candidate_id=a.candidate_id AND recent.portal_origin=$4
                AND recent.requested_at >= now()-interval '24 hours') < 2
         RETURNING id,candidate_id,application_id,request_id,worker_id,portal_origin,login_email,kind,state,lease_token_hash,
                   source_observation_id,credential_version_id,requested_at::text`,
        [job.application_id,job.id,job.worker_id,origin,loginEmail,body.kind,leaseHash(request),job.candidate_id,scoped]),
    ]);
    const created = result[1][0];
    if (!created) throw new BrowserWorkerQueueError(409, "Recovery is active, rate-limited, or the ticket is no longer eligible");
    const initialState = body.kind === "password_reset"
      ? transitionAccountOrchestrator("unknown", "reset_started")
      : transitionAccountOrchestrator("signup_pending", "verification_started");
    if (!initialState) throw new BrowserWorkerQueueError(409, "Recovery account state cannot transition safely");
    await sql().transaction(tx => [
      tx.query(`INSERT INTO employer_account_orchestrator_states(candidate_id,portal_origin,state,active_recovery_id,updated_at)
        VALUES($1::uuid,$2,$3,$4::uuid,now()) ON CONFLICT(candidate_id,portal_origin) DO UPDATE
        SET state=EXCLUDED.state,active_recovery_id=EXCLUDED.active_recovery_id,updated_at=now()`,
        [job.candidate_id,origin,initialState,created.id]),
      tx.query(`INSERT INTO employer_account_recovery_events(recovery_id,request_id,actor_type,action)
        VALUES($1::uuid,$2::uuid,'worker','requested')`, [created.id,job.id]),
    ]);
    return { recoveryId: created.id, status: "requested" as const, requestedAt: created.requested_at };
  });
}

async function getBoundRecovery(job: LabJob,
  recoveryId: string, request: Request): Promise<RecoveryRequest> {
  const ticketOrigin = normalizedOrigin(new URL(job.job_url).origin);
  // Re-evaluate the kill switch and allowlist for every operation using an existing lease.
  // Check the origin before reading any recovery row. The row's actual kind is
  // independently checked below, so the exception can never authorize a reset.
  await assertRecoveryEnabled(ticketOrigin, false, job, "email_verification");
  const row = await queryOne<RecoveryRequest>(
    `SELECT * FROM employer_account_recovery_requests WHERE id=$1::uuid AND request_id=$2::uuid
      AND candidate_id=$3::uuid AND application_id=$4::uuid AND worker_id=$5::uuid AND portal_origin=$6
      AND lease_token_hash=$7`,
    [recoveryId,job.id,job.candidate_id,job.application_id,job.worker_id,ticketOrigin,leaseHash(request)]);
  if (!row) throw new BrowserWorkerQueueError(404, "Recovery request is not bound to this lease");
  // The persisted origin must still be allowed, even if a row was corrupted or the ticket changed.
  await assertRecoveryEnabled(row.portal_origin,false,job,row.kind);
  return row;
}

async function createSourceObservation(row: RecoveryRequest): Promise<string> {
  const id = randomUUID();
  const origin = new URL(row.portal_origin);
  const eventType = row.kind === "password_reset" ? "reset_submitted" : "signup_submitted";
  const contentHash = hash(`${row.candidate_id}:${row.application_id}:${row.id}:${eventType}`);
  const inserted = await queryOne<{ id: string }>(
    `WITH event AS (
       INSERT INTO candidate_employer_account_events
         (id,event_id,candidate_id,instance_id,portal_key,portal_origin,page_url,login_email,event_type,password_field_seen,occurred_at,content_hash)
       VALUES($1::uuid,$1::uuid,$2::uuid,$3::uuid,$4,$5,$5||'/', $6,$7,$8,now(),$9)
       RETURNING id,candidate_id,instance_id,portal_key,portal_origin,page_url,login_email,event_type,password_field_seen,occurred_at,content_hash
     ), ledger AS (
       INSERT INTO candidate_employer_accounts(candidate_id,portal_key,portal_origin,login_email,state,password_field_seen,last_event_id,last_event_at,last_page_url)
       SELECT candidate_id,portal_key,portal_origin,login_email,event_type,password_field_seen,id,occurred_at,page_url FROM event
       ON CONFLICT(candidate_id,portal_key) DO UPDATE SET login_email=EXCLUDED.login_email,state=EXCLUDED.state,
         password_field_seen=EXCLUDED.password_field_seen,last_event_id=EXCLUDED.last_event_id,last_event_at=EXCLUDED.last_event_at,
         last_page_url=EXCLUDED.last_page_url,updated_at=now()
       RETURNING candidate_id
     ) UPDATE employer_account_recovery_requests SET source_observation_id=$1::uuid,updated_at=now()
       WHERE id=$10::uuid AND source_observation_id IS NULL RETURNING source_observation_id::text AS id`,
    [id,row.candidate_id,row.request_id,portalKey(origin),row.portal_origin,row.login_email,eventType,row.kind === "password_reset",contentHash,row.id]);
  return inserted?.id ?? row.source_observation_id ?? id;
}

function allowedLinkHosts(portalOrigin: string): string[] {
  const host = new URL(portalOrigin).hostname.toLowerCase();
  const known = ["greenhouse.io","lever.co","ashbyhq.com","myworkdayjobs.com","paycomonline.net","ultipro.com","icims.com"];
  const root = known.find(value => host === value || host.endsWith(`.${value}`));
  return [root ?? host];
}

type RecoverySecretKind = "reset_link" | "verification_code" | "verification_link";

/** Email verification by link is off unless the server owner enables it (older workers cannot open links). */
function verificationLinksEnabled(): boolean {
  return process.env.ACCOUNT_RECOVERY_VERIFICATION_LINKS_ENABLED === "true";
}

/** A recovery link must be https, not LinkedIn/Indeed, and on the portal's own (or its ATS root's) host. */
function isAllowedRecoveryLink(value: string, portalOrigin: string): boolean {
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== "https:" || url.username || url.password || isExcludedRecoveryPortal(url.origin)) return false;
  // Every Workday tenant is a different employer: the ATS root is not enough.
  if (isWorkdayTenantOrigin(portalOrigin)) return url.origin === portalOrigin;
  const host = url.hostname.toLowerCase();
  return allowedLinkHosts(portalOrigin).some(allowed => host === allowed || host.endsWith(`.${allowed}`));
}

async function storeSelectedSecret(row: RecoveryRequest, messageId: string, sourceObservationId: string,
  payloadKind: RecoverySecretKind, plaintext: string): Promise<boolean> {
  const encrypted = await encryptSecret(plaintext);
  const saved = await queryOne<{ id: string }>(
    `WITH locked AS (SELECT id FROM employer_account_recovery_requests WHERE id=$1::uuid AND state='requested' FOR UPDATE),
      inserted AS (INSERT INTO employer_account_recovery_secrets(recovery_id,payload_kind,encrypted_payload,expires_at)
        SELECT id,$2,$3,now()+interval '10 minutes' FROM locked ON CONFLICT(recovery_id) DO NOTHING RETURNING recovery_id),
      changed AS (UPDATE employer_account_recovery_requests SET state='secret_ready',gmail_message_id=$4,
        source_observation_id=$5::uuid,updated_at=now() WHERE id=$1::uuid AND state='requested'
        AND EXISTS(SELECT FROM inserted) RETURNING id,request_id),
      event AS (INSERT INTO employer_account_recovery_events(recovery_id,request_id,actor_type,action)
        SELECT id,request_id,'system','secret_ready' FROM changed)
      SELECT id::text FROM changed`, [row.id,payloadKind,encrypted,messageId,sourceObservationId]);
  return Boolean(saved?.id);
}

/** One candidate is used directly; several go to the link selector. Null means a human must decide. */
async function chooseRecoveryLink(row: RecoveryRequest, links: ReturnType<typeof extractRecoveryLinkCandidates>,
  subjectKind: "password_reset" | "email_verification") {
  if (links.length === 1) return links[0];
  const result = await runRecoveryLinkSelector({ portalOrigin: row.portal_origin, allowedLinkHosts: allowedLinkHosts(row.portal_origin),
    now: new Date().toISOString(), subjectKind, candidates: links },
    { candidateId: row.candidate_id, applicationId: row.application_id });
  if (result.mode !== "auto" || result.outcome !== "ok" || !result.output?.candidateKey) return null;
  const candidate = links.filter(item => item.candidateKey === result.output!.candidateKey);
  if (candidate.length !== 1) throw new BrowserWorkerQueueError(409,"Recovery link selection was ambiguous");
  return candidate[0];
}

async function blockRecoveryForHuman(row: RecoveryRequest, reason: "ambiguous_link" | "ambiguous_code"): Promise<void> {
  await sql().transaction(tx => [
    tx.query(`WITH changed AS (UPDATE employer_account_recovery_requests SET state='failed',failure_reason=$2,updated_at=now()
        WHERE id=$1::uuid AND state='requested' RETURNING id,candidate_id,portal_origin,request_id),
      event AS (INSERT INTO employer_account_recovery_events(recovery_id,request_id,actor_type,action)
        SELECT id,request_id,'system','failed' FROM changed),
      state AS (UPDATE employer_account_orchestrator_states SET state='blocked_human',active_recovery_id=NULL,updated_at=now()
        WHERE candidate_id=(SELECT candidate_id FROM changed) AND portal_origin=(SELECT portal_origin FROM changed))
      SELECT id FROM changed`, [row.id,reason]),
  ]);
}

function describeContent(content: { text: string; html: string; parts?: string[] }) {
  return { parts: content.parts ?? [], links: describeEmailLinks(content.html, content.text),
    wording: describeEmailWording(content.html, content.text) };
}

// Why the server is still waiting for a usable email: fixed codes, domains and link
// shapes only. Never an address, a code, a token or message text.
function logRecoveryWait(step: string, detail: Record<string, unknown>, trace: Record<string, unknown>[]) {
  console.warn(`[account-recovery] ${JSON.stringify({ step, ...detail, trace: trace.slice(0, 8) })}`);
}

/**
 * Whether each active candidate's mail reaches the shared mailbox, and which employer sign-ins are
 * stored. Read-only; the log gets first names, counts, employer hosts and states, never an address or password.
 */
export async function diagnoseAccountReadiness(): Promise<{ candidates: number; accounts: number }> {
  const candidates = await query<{ id: string; first: string; email: string }>(
    `SELECT id::text,split_part(btrim(coalesce(name,'')),' ',1) AS first,
            lower(btrim(coalesce(nullif(btrim(account_email),''),email))) AS email
       FROM candidates WHERE status='active' AND coalesce(nullif(btrim(account_email),''),email) IS NOT NULL ORDER BY name LIMIT 60`);
  const [month, days] = [await countForwardedMail(candidates.map(c => c.email), 30), await countForwardedMail(candidates.map(c => c.email), 2)];
  candidates.forEach((candidate, index) => console.warn(`[account-readiness] ${JSON.stringify({ candidate: candidate.first,
    id: candidate.id.slice(0, 8), mailLast30Days: month[index], mailLast2Days: days[index] })}`));
  const accounts = await query<Record<string, unknown> & { employer: string; address: string }>(
    `SELECT split_part(btrim(coalesce(c.name,'')),' ',1) AS candidate,left(c.id::text,8) AS id,replace(v.portal_origin,'https://','') AS employer,
            v.source,v.state,v.created_at,v.confirmed_at,v.invalidated_at,lower(v.login_email) AS address
       FROM candidate_employer_credential_versions v JOIN candidates c ON c.id=v.candidate_id
      WHERE c.status='active' ORDER BY v.created_at DESC LIMIT 60`);
  console.warn(`[account-readiness] ${JSON.stringify({ workdayMailToAnyone: await traceAccountMail() })}`);
  // Older mail that names the employer suggests that the candidate already had an account there.
  for (const { address, ...account } of accounts) {
    const [mailNamingEmployer] = await countForwardedMail([address], 365, account.employer.split(".")[0]);
    const recent = Date.now() - Date.parse(String(account.created_at)) < 2 * 86_400_000;
    // For a new account: did this address ever get Workday's verification mail, is its mail still arriving,
    // and what did this employer send before?
    const name = account.employer.split(".")[0];
    const mail = recent && { recentMail: await traceAccountMail(address, name), verificationMail: await traceAccountMail(address, undefined, "verification"),
      employerMail: await traceAccountMail(address, name, "employer"), newestMailAt: (await traceAccountMail(address, undefined, "newest"))?.[0]?.at ?? null };
    console.warn(`[account-readiness] ${JSON.stringify({ ...account, mailNamingEmployer, ...mail })}`);
  }
  return { candidates: candidates.length, accounts: accounts.length };
}

/**
 * Repeat the email check for recent unfinished requests and log what stopped each one.
 * Read-only: it stores nothing, returns nothing from the mail, and uses up no attempt.
 */
export async function diagnoseRecentRecoveries(): Promise<{ checked: number }> {
  const mailbox = await activeRecoveryMailbox();
  if (!mailbox || mailbox.status !== "active") return { checked: 0 };
  const rows = await query<RecoveryRequest>(`SELECT * FROM employer_account_recovery_requests
    WHERE requested_at > now()-interval '24 hours' AND source_observation_id IS NOT NULL
      AND state NOT IN ('secret_consumed','completed') ORDER BY requested_at DESC LIMIT 5`);
  for (const row of rows) {
    const trace: Record<string, unknown>[] = [];
    const target = { ticketId: row.application_id, sourceObservationId: row.source_observation_id!, mailboxAccountId: mailbox.id };
    const located = await locateEmployerAccountRecoveryEmail(target, entry => trace.push(entry));
    if (located.status !== "verified") { logRecoveryWait("diagnose:find_email", { kind: row.kind, state: row.state, result: located.status }, trace); continue; }
    const content = await readVerifiedEmployerAccountRecoveryMessage(target, located.evidence);
    if (content.status !== "verified") { logRecoveryWait("diagnose:read_email", { kind: row.kind, state: row.state, result: content.status }, trace); continue; }
    logRecoveryWait("diagnose:read_link", { kind: row.kind, state: row.state,
      code: readEmployerEmailVerificationCode(content.text, content.html).status,
      ...describeContent(content) }, trace);
  }
  return { checked: rows.length };
}

/** Worker reports that it pressed the portal's reset/resend control; the server finds and filters mail. */
export async function reportEmployerRecoveryRequested(request: Request, requestId: unknown, rawRecoveryId: unknown) {
  const recoveryId = parseRecoveryId(rawRecoveryId);
  return withQueueLease(request,requestId,async job=>{
    const row = await getBoundRecovery(job,recoveryId,request);
    if (row.state === "secret_ready") return { status: "ready" as const };
    if (row.state !== "requested") throw new BrowserWorkerQueueError(409,"Recovery request is no longer waiting for email");
    const mailbox = await activeRecoveryMailbox();
    if (!mailbox || mailbox.status !== "active") throw new BrowserWorkerQueueError(503,"Shared recovery mailbox is unavailable");
    const sourceObservationId = row.source_observation_id ?? await createSourceObservation(row);
    const target = { ticketId: row.application_id, sourceObservationId, mailboxAccountId: mailbox.id };
    const trace: Record<string, unknown>[] = [];
    const waiting = (step: string, detail: Record<string, unknown> = {}) => {
      logRecoveryWait(step, detail, trace);
      return { status: "waiting" as const };
    };
    const located = await locateEmployerAccountRecoveryEmail(target, entry => trace.push(entry));
    if (located.status !== "verified") return waiting("find_email", { result: located.status });
    const content = await readVerifiedEmployerAccountRecoveryMessage(target,located.evidence);
    if (content.status !== "verified") return waiting("read_email", { result: content.status });
    let payloadKind: RecoverySecretKind;
    let secret: string;
    if (row.kind === "password_reset") {
      const links = extractRecoveryLinkCandidates({ portalOrigin: row.portal_origin, text: content.text, html: content.html,
        receivedAt: located.evidence.receivedAt }).filter(link => !isWorkdayTenantOrigin(row.portal_origin) ||
          isAllowedRecoveryLink(link.url, row.portal_origin));
      if (!links.length) return waiting("read_link", { ...describeContent(content) });
      const selected = await chooseRecoveryLink(row, links, "password_reset");
      if (!selected) {
        await blockRecoveryForHuman(row,"ambiguous_link");
        return { status: "needs_human" as const };
      }
      payloadKind = "reset_link";
      secret = selected.url;
    } else {
      const code = readEmployerEmailVerificationCode(content.text,content.html);
      if (code.status === "needs_human") {
        await blockRecoveryForHuman(row,"ambiguous_code");
        return { status: "needs_human" as const };
      }
      if (code.status === "ready") {
        payloadKind = "verification_code";
        secret = code.code;
      } else {
        // No code in the email: fall back to a verification link (same portal/host rules as reset links).
        if (!verificationLinksEnabled()) return waiting("links_disabled");
        const links = extractRecoveryLinkCandidates({ portalOrigin: row.portal_origin, text: content.text, html: content.html,
          receivedAt: located.evidence.receivedAt, subjectKind: "email_verification" })
          .filter(link => isAllowedRecoveryLink(link.url, row.portal_origin));
        if (!links.length) return waiting("read_link", { ...describeContent(content) });
        const selected = await chooseRecoveryLink(row, links, "email_verification");
        if (!selected) {
          await blockRecoveryForHuman(row,"ambiguous_link");
          return { status: "needs_human" as const };
        }
        payloadKind = "verification_link";
        secret = selected.url;
      }
    }
    // Gmail lookup and AI selection may take time; honor a kill-switch change before persisting.
    await assertRecoveryEnabled(row.portal_origin,false,job,row.kind);
    if (!await storeSelectedSecret(row,located.evidence.gmailMessageId,sourceObservationId,payloadKind,secret)) {
      throw new BrowserWorkerQueueError(409,"Recovery email is already consumed or expired");
    }
    return { status: "ready" as const };
  });
}

/** Atomically consumes and deletes encrypted email material before returning the one-time value. */
export async function fetchEmployerRecoverySecret(request: Request, requestId: unknown, rawRecoveryId: unknown) {
  const recoveryId = parseRecoveryId(rawRecoveryId);
  if (!isEncryptionAvailable()) throw new BrowserWorkerQueueError(503,"Credential encryption is unavailable");
  return withQueueLease(request,requestId,async job=>{
    const row = await getBoundRecovery(job,recoveryId,request);
    if (row.state !== "secret_ready") throw new BrowserWorkerQueueError(409,"Recovery email is not ready or was already consumed");
    const results = await sql().transaction(tx=>[
      tx.query<{ encrypted_payload:string; payload_kind:string }[]>(
        `WITH secret AS (DELETE FROM employer_account_recovery_secrets WHERE recovery_id=$1::uuid
             AND expires_at>now() RETURNING encrypted_payload,payload_kind),
          changed AS (UPDATE employer_account_recovery_requests SET state='secret_consumed',updated_at=now()
             WHERE id=$1::uuid AND state='secret_ready' AND lease_token_hash=$2 AND EXISTS(SELECT FROM secret)
             RETURNING id,request_id),
          event AS (INSERT INTO employer_account_recovery_events(recovery_id,request_id,actor_type,action)
             SELECT id,request_id,'worker','secret_consumed' FROM changed)
        SELECT secret.encrypted_payload,secret.payload_kind FROM secret,changed`, [recoveryId,leaseHash(request)]),
    ]);
    const secret = results[0][0];
    if (!secret) throw new BrowserWorkerQueueError(409,"Recovery email expired or its one-time value was already fetched");
    const value = await decryptSecret(secret.encrypted_payload);
    // Check again immediately before disclosing decrypted material to the worker.
    await assertRecoveryEnabled(row.portal_origin,false,job,row.kind);
    if (secret.payload_kind === "reset_link") {
      let url: URL; try { url = new URL(value); } catch { throw new BrowserWorkerQueueError(409,"Stored recovery link is invalid"); }
      if (url.protocol !== "https:" || url.origin !== row.portal_origin || isExcludedRecoveryPortal(url.origin)) {
        throw new BrowserWorkerQueueError(403,"Recovery link no longer matches its ticket");
      }
      return { status: "ready" as const, kind: secret.payload_kind, value, portalOrigin: row.portal_origin };
    }
    if (secret.payload_kind === "verification_link") {
      // A verification link may sit on the ATS root host rather than the exact tenant origin, but never elsewhere.
      if (!verificationLinksEnabled() || !isAllowedRecoveryLink(value, row.portal_origin)) {
        throw new BrowserWorkerQueueError(403,"Recovery link no longer matches its ticket");
      }
    }
    return { status: "ready" as const, kind: secret.payload_kind, value, portalOrigin: row.portal_origin };
  });
}

/** Save a new reset password as pending before the worker may submit the portal reset form. */
export async function saveEmployerResetPassword(request: Request, requestId: unknown, rawRecoveryId: unknown, raw: unknown) {
  const recoveryId = parseRecoveryId(rawRecoveryId);
  if (!isEncryptionAvailable()) throw new BrowserWorkerQueueError(503,"Credential encryption is unavailable");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new BrowserWorkerQueueError(400,"Invalid reset credential");
  const body = raw as Record<string,unknown>;
  if (Object.keys(body).some(key=>key!=="password") || typeof body.password!=="string" || body.password.length<8 ||
      body.password.length>2048 || /[\p{Cc}\p{Cf}]/u.test(body.password)) throw new BrowserWorkerQueueError(400,"Invalid reset credential");
  const encrypted = await encryptSecret(body.password);
  return withQueueLease(request,requestId,async job=>{
    const row = await getBoundRecovery(job,recoveryId,request);
    if (row.kind!=="password_reset" || row.state!=="secret_consumed") throw new BrowserWorkerQueueError(409,"A verified reset link must be fetched before saving a reset password");
    const result = await queryOne<{id:string}>(
      `WITH inserted AS (INSERT INTO candidate_employer_credential_versions
          (candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,created_by_worker_id,worker_request_id,idempotency_key)
        VALUES($1::uuid,$2::uuid,$3,$4,$5,'worker_reset','pending',$6::uuid,$7::uuid,$8::uuid)
        ON CONFLICT(candidate_id,portal_origin,idempotency_key) DO NOTHING RETURNING id,candidate_id,application_id),
        audit AS (INSERT INTO candidate_employer_credential_version_events
          (version_id,candidate_id,application_id,actor_worker_id,worker_request_id,action)
          SELECT id,candidate_id,application_id,$6::uuid,$7::uuid,'credential_captured' FROM inserted),
        linked AS (UPDATE employer_account_recovery_requests SET credential_version_id=(SELECT id FROM inserted),updated_at=now()
          WHERE id=$8::uuid AND credential_version_id IS NULL RETURNING id)
       SELECT id::text FROM inserted`,
      [row.candidate_id,row.application_id,row.portal_origin,row.login_email,encrypted,row.worker_id,row.request_id,row.id]);
    if (!result) throw new BrowserWorkerQueueError(409,"A pending reset credential already exists for this recovery");
    return { state:"pending" as const, versionId:result.id };
  });
}

/** Promote only after verified sign-in; every other outcome invalidates the pending version. */
export async function reportEmployerRecoveryOutcome(request: Request, requestId: unknown, rawRecoveryId: unknown, raw: unknown) {
  const recoveryId = parseRecoveryId(rawRecoveryId);
  if (!raw || typeof raw!=="object" || Array.isArray(raw) || Object.keys(raw as object).some(key=>key!=="outcome") ||
      !["verified","rejected","needs_human"].includes(String((raw as Record<string,unknown>).outcome))) {
    throw new BrowserWorkerQueueError(400,"Invalid recovery outcome");
  }
  const outcome = (raw as {outcome:string}).outcome;
  return withQueueLease(request,requestId,async job=>{
    const row = await getBoundRecovery(job,recoveryId,request);
    const success = outcome==="verified";
    if (success && row.kind==="password_reset" && !row.credential_version_id) throw new BrowserWorkerQueueError(409,"Reset password must be stored before sign-in verification");
    const credentialState = success ? "confirmed" : outcome === "rejected" ? "invalid" : "pending";
    const reason = success ? "completed" : "failed";
    const fromState: AccountOrchestratorState = row.kind === "password_reset" ? "reset_pending" : "verification_pending";
    const nextState = transitionAccountOrchestrator(fromState, success ? "verified" : outcome === "rejected" ? "rejected" : "captcha");
    if (!nextState) throw new BrowserWorkerQueueError(409,"Recovery account state cannot transition safely");
    const result = await queryOne<{id:string}>(
      `WITH changed AS (UPDATE employer_account_recovery_requests SET state=$2,failure_reason=$3,updated_at=now(),
          completed_at=CASE WHEN $2='completed' THEN now() ELSE NULL END
      WHERE id=$1::uuid AND state='secret_consumed' RETURNING id,candidate_id,portal_origin,request_id,worker_id,credential_version_id),
       credential AS (UPDATE candidate_employer_credential_versions SET state=$4,
          confirmed_at=CASE WHEN $4='confirmed' THEN now() ELSE NULL END,
          invalidated_at=CASE WHEN $4='invalid' THEN now() ELSE NULL END
        WHERE id=(SELECT credential_version_id FROM changed) AND state='pending' AND source IN ('worker_reset','worker_signup')
          AND $4 <> 'pending'
        RETURNING id,candidate_id,application_id,portal_origin,login_email,encrypted_password,created_by_worker_id),
       mirror AS (INSERT INTO candidate_employer_credentials
          (candidate_id,portal_origin,login_email,encrypted_password,state,confirmed_at,created_by_worker_id,updated_at)
        SELECT candidate_id,portal_origin,login_email,encrypted_password,'confirmed',now(),created_by_worker_id,now()
          FROM credential WHERE $4='confirmed'
        ON CONFLICT (candidate_id,portal_origin) DO UPDATE SET login_email=EXCLUDED.login_email,
          encrypted_password=EXCLUDED.encrypted_password,state='confirmed',confirmed_at=now(),
          created_by_worker_id=EXCLUDED.created_by_worker_id,updated_at=now()),
       credential_event AS (INSERT INTO candidate_employer_credential_version_events
        (version_id,candidate_id,application_id,actor_worker_id,worker_request_id,action)
        SELECT c.id,c.candidate_id,c.application_id,ch.worker_id,ch.request_id,
          CASE WHEN $4='confirmed' THEN 'credential_promoted' ELSE 'credential_invalidated' END
        FROM credential c JOIN changed ch ON true),
       state AS (INSERT INTO employer_account_orchestrator_states(candidate_id,portal_origin,state,active_recovery_id,updated_at)
        SELECT candidate_id,portal_origin,$5,NULL,now() FROM changed
        ON CONFLICT(candidate_id,portal_origin) DO UPDATE SET state=EXCLUDED.state,active_recovery_id=NULL,updated_at=now()),
       recovery_event AS (INSERT INTO employer_account_recovery_events(recovery_id,request_id,actor_type,action)
        SELECT id,request_id,'worker',$2 FROM changed)
       SELECT id::text FROM changed`,
      [row.id,reason,outcome==="needs_human"?"needs_human":success?null:"reset_rejected",credentialState,nextState]);
    if (!result) throw new BrowserWorkerQueueError(409,"Recovery outcome is no longer pending");
    if (row.kind==="email_verification" && success) {
      await queryOne(`UPDATE candidate_employer_accounts SET state='signup_confirmed',updated_at=now()
        WHERE candidate_id=$1::uuid AND portal_origin=$2`,[row.candidate_id,row.portal_origin]);
    }
    return { status: success?"completed":"needs_human" };
  });
}

/** Erase expired ciphertext, mark stale requests, and clear the account lock. */
export async function expireEmployerAccountRecovery(): Promise<{ expired: number; tablesReady: boolean }> {
  const readiness = await queryOne<{ tables_ready: boolean }>(
    `SELECT to_regclass('employer_account_recovery_requests') IS NOT NULL
       AND to_regclass('employer_account_recovery_secrets') IS NOT NULL
       AND to_regclass('employer_account_recovery_events') IS NOT NULL
       AND to_regclass('employer_account_orchestrator_states') IS NOT NULL
       AND to_regclass('candidate_employer_credential_versions') IS NOT NULL
       AND to_regclass('candidate_employer_credential_version_events') IS NOT NULL AS tables_ready`);
  if (!readiness?.tables_ready) return { expired: 0, tablesReady: false };
  const rows = await queryOne<{ expired: number }>(
    `WITH expired_secrets AS (DELETE FROM employer_account_recovery_secrets WHERE expires_at<=now() RETURNING recovery_id),
      stale AS (UPDATE employer_account_recovery_requests r SET state='expired',failure_reason='ttl_expired',updated_at=now()
        WHERE r.state IN ('requested','email_matched','secret_ready','secret_consumed')
          AND (r.requested_at<=now()-interval '30 minutes' OR EXISTS(SELECT 1 FROM expired_secrets e WHERE e.recovery_id=r.id))
        RETURNING r.id,r.candidate_id,r.application_id,r.portal_origin,r.request_id,r.worker_id,r.credential_version_id),
      events AS (INSERT INTO employer_account_recovery_events(recovery_id,request_id,actor_type,action)
        SELECT id,request_id,'system','expired' FROM stale),
      invalidated AS (UPDATE candidate_employer_credential_versions v SET state='invalid',invalidated_at=now()
        FROM stale WHERE v.id=stale.credential_version_id AND v.state='pending' AND v.source IN ('worker_reset','worker_signup')
        RETURNING v.id,v.candidate_id,v.application_id),
      credential_events AS (INSERT INTO candidate_employer_credential_version_events
        (version_id,candidate_id,application_id,actor_worker_id,worker_request_id,action)
        SELECT i.id,i.candidate_id,i.application_id,s.worker_id,s.request_id,'credential_invalidated'
        FROM invalidated i JOIN stale s ON s.credential_version_id=i.id),
      state AS (UPDATE employer_account_orchestrator_states s SET state='blocked_human',active_recovery_id=NULL,updated_at=now()
        FROM stale WHERE s.candidate_id=stale.candidate_id AND s.portal_origin=stale.portal_origin)
     SELECT count(*)::int AS expired FROM stale`);
  return { expired: rows?.expired ?? 0, tablesReady: true };
}
