import { applicationAutomation } from "@/lib/applicationAutomation";
import { GmailHttpError } from "@/lib/integrations/gmailApi";
import { triggerWebhooks } from "@/lib/webhookEngine";
import { backgroundDispatch } from "@/server/lib/waitUntil";
import { deliverAiApplyStaffNotices } from "./aiApplyStaffNotifications";
import { query, queryOne, sql } from "@/server/db/neon";
import { aiApplyEnrollmentSql } from "./aiApplyEnrollment";
import { buildAppliedApplicationUpdates } from "./applicationAppliedStage";
import { browserQueueBoundSql, BOUND_JOINS, BrowserWorkerQueueError, leaseHash, workerHash } from "./browserWorkerQueueService";
import { resolveBrowserSubmissionFacts, signSubmissionGrant, SUBMISSION_FACTS_DIGEST_SQL, submissionProvider,
  verifiedSubmissionReceipt, type SubmissionBinding } from "./browserWorkerSubmissionProvider";

import { automatedFinalActionEnabled, configuredEmployerPolicies, currentBrowserPolicySql, parseBrowserPolicy, pinnedJobUrlSql } from "./browserWorkerEmployerPolicy";
import { readStaffSubmissionProof } from "./staffSubmissionProof";
import { linkedInConfirmationImage } from "./linkedinConfirmationImage";
import { createLinkedInSubmissionEmailFinder } from "./linkedinSubmissionEmailEvidence";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const digest = /^[a-f0-9]{64}$/;
const stageActor = "AI Auto Apply";
const bindingColumns = `s.id AS "attemptId", s.request_id AS "requestId", s.application_id AS "applicationId",
  s.provider, s.facts_digest AS "factsDigest", q.candidate_id AS "candidateId",
  q.job_id AS "jobId", q.job_url AS "jobUrl", q.content_sha256 AS "resumeSha256"`;

// Optional review-before-submit gate for worker-clicked submissions. With the
// flag on and no IDs configured, every PC must present a resolved AE review.
// It has its own flag, separate from live browser help (AE_LIVE_HANDOFF_ENABLED),
// so allowing live help can never block today's submission flows. It follows
// the environment only, so no database switch can remove it once it is on.
// UUID validation keeps malformed configuration inert.
export function aeReviewScopeSql(alias: string): string | null {
  if (process.env.AE_REVIEW_BEFORE_SUBMIT_ENABLED !== "true") return null;
  const raw = process.env.AE_REVIEW_BEFORE_SUBMIT_WORKER_IDS?.trim();
  if (!raw) return "TRUE";
  const ids = raw.split(",").map(value => value.trim().toLowerCase());
  if (ids.length > 100 || ids.some(value => !uuid.test(value))) {
    throw new BrowserWorkerQueueError(500, "Invalid AE review worker scope");
  }
  return `${alias}.worker_id IN (${ids.map(value => `'${value}'::uuid`).join(",")})`;
}

function submissionBinding(row: SubmissionBinding): SubmissionBinding {
  const { provider, attemptId, requestId, applicationId, candidateId, jobId, jobUrl, resumeSha256, factsDigest } = row;
  return { provider, attemptId, requestId, applicationId, candidateId, jobId, jobUrl, resumeSha256, factsDigest };
}

function submissionSnapshot(requestId: string, input: unknown) {
  const body = input as Record<string, unknown> | null;
  if (!uuid.test(requestId) || !body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 2 ||
      typeof body.factsDigest !== "string" || !digest.test(body.factsDigest) ||
      typeof body.profileVersion !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(body.profileVersion)) {
    throw new BrowserWorkerQueueError(400, "Invalid submission snapshot");
  }
  return { factsDigest: body.factsDigest, profileVersion: body.profileVersion };
}

export class BrowserWorkerGrantRefusedError extends BrowserWorkerQueueError {
  constructor(readonly code: string) {
    super(409, "TalentOS could not authorize this browser submission");
  }
}

export async function reserveEmployerBrowserAttempt(request: Request, requestId: string, input: unknown) {
  if (!automatedFinalActionEnabled()) throw new BrowserWorkerGrantRefusedError("manual_final_action_required");
  const worker = workerHash(request);
  const lease = leaseHash(request);
  const body = submissionSnapshot(requestId, input);
  const sites = configuredEmployerPolicies();
  const authenticated = `q.id=$1 AND q.queue_lane='ai_apply' AND q.lease_token_hash=$3
    AND w.credential_hash=$2 AND w.revoked_at IS NULL`;
  const args = [requestId, worker, lease];
  const ticket = await queryOne<{ candidate_id: string; job_id: string }>(
    `SELECT q.candidate_id,q.job_id FROM browser_worker_queue_jobs q
      JOIN browser_worker_queue_workers w ON w.id=q.worker_id WHERE ${authenticated}`, args);
  if (!ticket) throw new BrowserWorkerGrantRefusedError("request_unavailable");

  const facts = await resolveBrowserSubmissionFacts(ticket.candidate_id, ticket.job_id);
  // The old raw digest is still accepted for in-flight offers issued by the previous release.
  // Recheck that exact raw snapshot inside the locked reservation statement.
  const checkedDigest = facts && (body.factsDigest === facts.factsDigest || body.factsDigest === facts.rawDigest)
    ? facts.rawDigest : null;
  const aeScope = aeReviewScopeSql("q");
  const aeReviewGate = aeScope
    ? `WHEN (${aeScope}) AND NOT EXISTS (SELECT 1 FROM browser_handoff_tickets t WHERE t.request_id=q.id
        AND t.phase='review' AND t.status='resolved') THEN 'ae_review_required'` : "";
  const connection = sql();
  const [, outcomes] = await connection.transaction<{
    attempt_id: string | null; expires_at: string | null; reason: string | null;
  }[]>([
    // Lock in the same order as routing, then read the guards with a fresh snapshot.
    connection.query(`SELECT a.id FROM applications a JOIN browser_worker_queue_jobs q ON q.application_id=a.id
      JOIN browser_worker_queue_workers w ON w.id=q.worker_id WHERE ${authenticated} FOR UPDATE OF a`, args),
    connection.query(`WITH target AS MATERIALIZED (
      SELECT q.* FROM browser_worker_queue_jobs q JOIN browser_worker_queue_workers w ON w.id=q.worker_id
      WHERE ${authenticated} FOR UPDATE OF q FOR KEY SHARE OF w
    ), checked AS MATERIALIZED (
      SELECT q.*, CASE
        WHEN EXISTS (SELECT FROM browser_worker_submission_attempts s WHERE s.application_id=q.application_id)
          THEN 'already_reserved'
        WHEN EXISTS (SELECT FROM browser_worker_queue_jobs newer WHERE newer.application_id=q.application_id
            AND (newer.created_at,newer.id)>(q.created_at,q.id)) THEN 'newer_ticket'
        WHEN q.status<>'prepared' OR (q.result @> '{"reason":"final_review_ready","submissionReady":true,"browserReview":true}') IS NOT TRUE
          THEN 'review_not_recorded'
        WHEN q.browser_policy->>'kind'='ats_preparation' THEN 'preparation_only'
        ${aeReviewGate}
        WHEN NOT (${aiApplyEnrollmentSql("q")}) THEN 'not_enrolled'
        WHEN q.lease_expires_at IS NULL OR q.lease_expires_at<=statement_timestamp() THEN 'lease_expired'
        WHEN NOT EXISTS (SELECT FROM profiles staff WHERE staff.user_id=q.requested_by AND staff.is_active) THEN 'requester_inactive'
        WHEN coalesce(a.application_stage,a.ae_stage) IS DISTINCT FROM 'ready_for_application'
          OR a.applied_at IS NOT NULL OR a.ae_applied_at IS NOT NULL
          OR (a.review_status IN ('approved','not_required') AND a.status IN ('assigned','in_progress','stacked')) IS NOT TRUE
          OR c.status IS DISTINCT FROM 'active' OR c.pipeline_stage IS DISTINCT FROM 'applying' THEN 'application_not_ready'
        WHEN a.job_id IS DISTINCT FROM q.job_id OR j.is_active IS NOT TRUE
          OR ${pinnedJobUrlSql()} IS DISTINCT FROM q.job_url THEN 'posting_changed'
        WHEN (${currentBrowserPolicySql("$6")}) IS NOT TRUE THEN 'route_disabled'
        WHEN q.profile_version IS DISTINCT FROM $4 OR q.candidate_id IS DISTINCT FROM a.candidate_id THEN 'profile_changed'
        WHEN NOT EXISTS (SELECT FROM browser_worker_queue_jobs q ${BOUND_JOINS}
          WHERE q.id=$1 AND ${browserQueueBoundSql()}) THEN 'ticket_snapshot_changed'
        WHEN $7::text IS NULL OR ${SUBMISSION_FACTS_DIGEST_SQL} IS DISTINCT FROM $7 THEN 'facts_changed'
      END AS reason FROM target q
      JOIN applications a ON a.id=q.application_id
      LEFT JOIN candidates c ON c.id=a.candidate_id
      LEFT JOIN jobs j ON j.id=a.job_id
    ), reservation AS (
      INSERT INTO browser_worker_submission_attempts(request_id,application_id,provider,receipt_public_key,facts_digest,expires_at,evidence_type)
      SELECT id,application_id,'browser:'||(browser_policy->>'origin'),NULL,$5,
        least(lease_expires_at,statement_timestamp()+interval '1 minute'),'worker_browser'
      FROM checked WHERE reason IS NULL
      ON CONFLICT DO NOTHING RETURNING id,request_id,expires_at
    ), refused AS (
      INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason)
      SELECT application_id,requested_by,'browser-grant:'||id::text,'submission_grant_'||reason
      FROM checked WHERE reason NOT IN ('already_reserved','newer_ticket','review_not_recorded')
        AND status='prepared' AND result @> '{"reason":"final_review_ready","submissionReady":true,"browserReview":true}'
      ON CONFLICT(application_id,requested_by,idempotency_key) DO NOTHING
    ) SELECT s.id AS attempt_id,s.expires_at,
      CASE WHEN s.id IS NULL THEN coalesce(q.reason,'already_reserved') END AS reason
      FROM checked q LEFT JOIN reservation s ON s.request_id=q.id`,
    [...args, body.profileVersion, body.factsDigest, JSON.stringify(sites), checkedDigest]),
  ]);
  const outcome = outcomes[0];
  if (!outcome?.attempt_id || !outcome.expires_at) {
    const code = outcome?.reason ?? "request_unavailable";
    throw new BrowserWorkerGrantRefusedError(code);
  }
  return { requestId, attemptId: outcome.attempt_id, expiresAt: new Date(outcome.expires_at).toISOString() };
}

export async function reserveBrowserSubmission(request: Request, requestId: string, input: unknown) {
  if (!automatedFinalActionEnabled()) throw new BrowserWorkerGrantRefusedError("manual_final_action_required");
  const config = submissionProvider();
  if (!config) throw new BrowserWorkerQueueError(409, "Approved submission provider is unavailable");
  const worker = workerHash(request);
  const lease = leaseHash(request);
  const body = submissionSnapshot(requestId, input);
  const aeScope = aeReviewScopeSql("q");
  const aeReviewGate = aeScope
    ? `AND (NOT (${aeScope}) OR EXISTS (SELECT 1 FROM browser_handoff_tickets t WHERE t.request_id=q.id
        AND t.phase='review' AND t.status='resolved'))` : "";
  const reserved = await queryOne<SubmissionBinding & { expiresAt: string }>(
    `WITH eligible AS MATERIALIZED (
       SELECT q.* FROM browser_worker_queue_jobs q
       JOIN browser_worker_queue_workers w ON w.id=q.worker_id AND w.revoked_at IS NULL
       JOIN profiles staff ON staff.user_id=q.requested_by AND staff.is_active
       ${BOUND_JOINS}
       WHERE q.id=$1 AND q.queue_lane='ai_apply' AND q.status='prepared'
         AND ${aiApplyEnrollmentSql("q")}
         AND q.result @> '{"reason":"final_review_ready","submissionReady":true}'::jsonb
         ${aeReviewGate}
         AND to_jsonb(q)->>'browser_policy' IS NULL
         AND w.credential_hash=$2 AND q.lease_token_hash=$3 AND q.lease_expires_at > now()
         AND q.profile_version=$4 AND ${SUBMISSION_FACTS_DIGEST_SQL}=$5 AND ${browserQueueBoundSql()}
         AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_jobs newer WHERE newer.application_id=q.application_id
           AND (newer.created_at,newer.id)>(q.created_at,q.id))
       FOR UPDATE OF a, q FOR KEY SHARE OF w
     ), reservation AS (
       INSERT INTO browser_worker_submission_attempts(request_id, application_id, provider,
         receipt_public_key, facts_digest, expires_at)
       SELECT id,application_id,$6,$7,$5,least(lease_expires_at,now()+interval '1 minute') FROM eligible
       ON CONFLICT DO NOTHING RETURNING *
     ) SELECT ${bindingColumns}, s.expires_at AS "expiresAt" FROM reservation s JOIN eligible q ON q.id=s.request_id`,
    [requestId, worker, lease, body.profileVersion, body.factsDigest, config.provider, config.publicKey]);
  if (!reserved) throw new BrowserWorkerQueueError(409, "Submission already reserved or the approved ticket, answers, profile or lease changed");
  // Never return a grant on duplicate. A lost 201 leaves the durable unknown
  // row in staff reconciliation; another PC cannot issue the irreversible call.
  const expiresAt = new Date(reserved.expiresAt).toISOString();
  return { requestId, attemptId: reserved.attemptId, provider: config.provider, endpoint: config.endpoint,
    expiresAt, grant: signSubmissionGrant(submissionBinding(reserved), expiresAt, config.secret) };
}

interface ReceiptAttempt extends SubmissionBinding {
  publicKey: string; startedAt: string; expiresAt: string;
}

const linkedInMailAttempt = `s.status='submission_unknown'
  AND s.evidence_type='worker_browser' AND s.receipt IS NULL
  AND s.observed_at IS NOT NULL AND s.observed_reason IN ('browser_confirmation_mismatch','browser_receipt_unavailable')
  AND s.expires_at<=statement_timestamp() AND q.queue_lane='ai_apply'
  AND q.browser_policy->>'kind'='linkedin_easy_apply' AND q.status='prepared'
  AND q.result @> '{"reason":"final_review_ready","submissionReady":true,"browserReview":true}'`;

const observations = new Set(["partner_timeout", "partner_response_unavailable", "partner_receipt_mismatch",
  "partner_receipt_rejected", "receipt_acknowledgement_unavailable", "browser_submit_unconfirmed", "browser_confirmation_mismatch", "browser_receipt_unavailable"]);

export async function recordSubmissionObservation(request: Request, requestId: string, input: unknown) {
  const worker = workerHash(request);
  const lease = leaseHash(request);
  const body = input as Record<string, unknown> | null;
  if (!uuid.test(requestId) || !body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).length !== 2 || typeof body.attemptId !== "string" || !uuid.test(body.attemptId) ||
      typeof body.reason !== "string" || !observations.has(body.reason)) {
    throw new BrowserWorkerQueueError(400, "Invalid worker submission observation");
  }
  const observed = await queryOne(`UPDATE browser_worker_submission_attempts s SET
    observed_reason=CASE WHEN s.status='submission_unknown' THEN coalesce(s.observed_reason,$5) ELSE s.observed_reason END,
    observed_at=CASE WHEN s.status='submission_unknown' THEN coalesce(s.observed_at,now()) ELSE s.observed_at END
    FROM browser_worker_queue_jobs q JOIN browser_worker_queue_workers w ON w.id=q.worker_id
    WHERE s.request_id=q.id AND q.id=$1 AND s.id=$2 AND w.credential_hash=$3 AND w.revoked_at IS NULL AND q.lease_token_hash=$4
    AND ($5='receipt_acknowledgement_unavailable' OR (left($5,8)='browser_')=(coalesce(to_jsonb(s)->>'evidence_type','signed_provider')='worker_browser'))
    RETURNING s.id,s.application_id,s.status`, [requestId,body.attemptId,worker,lease,body.reason]);
  if (!observed) throw new BrowserWorkerQueueError(409, "Observation does not match this worker attempt");
  if (observed.status === "submission_unknown") await deliverAiApplyStaffNotices({applications:[observed.application_id]});
  return { requestId, attemptId: body.attemptId, recorded: true };
}

export async function retryStoredBrowserReceipt(applicationId: string, staffId: string) {
  if (!uuid.test(applicationId)) throw new BrowserWorkerQueueError(400, "Invalid application ID");
  const saved = await queryOne<{ request_id: string; id: string; receipt: {kind?: string}; evidence: string; status: string }>(
    `SELECT request_id,id,status,receipt,to_jsonb(s)->>'evidence_type' AS evidence FROM browser_worker_submission_attempts s WHERE application_id=$1
       AND status IN ('receipt_sync_pending','submitted') AND receipt IS NOT NULL`, [applicationId]);
  if (!saved) throw new BrowserWorkerQueueError(409, "This ticket has no verified receipt to synchronize");
  if (saved.evidence === "worker_browser" && ["staff_verified_worker_submission", "linkedin_email_confirmation"].includes(saved.receipt.kind ?? "") &&
      saved.status === "submitted") {
    return {requestId:saved.request_id,attemptId:saved.id,status:"submitted" as const,duplicate:true};
  }
  if (saved.evidence === "worker_browser") return recordEmployerProof(null, saved.request_id, saved.receipt, staffId);
  return reconcileBrowserSubmission(saved.request_id, saved.receipt, staffId);
}

export async function reconcileBrowserSubmission(requestId: string, input: unknown, staffId: string | null = null) {
  if (!uuid.test(requestId)) throw new BrowserWorkerQueueError(400, "Invalid request ID");
  const attempt = await queryOne<ReceiptAttempt>(`SELECT ${bindingColumns}, s.receipt_public_key AS "publicKey",
    s.started_at AS "startedAt", s.expires_at AS "expiresAt"
    FROM browser_worker_submission_attempts s JOIN browser_worker_queue_jobs q ON q.id=s.request_id
    WHERE s.request_id=$1 AND coalesce(to_jsonb(s)->>'evidence_type','signed_provider')='signed_provider'`, [requestId]);
  const receipt = attempt && verifiedSubmissionReceipt(input, submissionBinding(attempt), attempt.publicKey,
    attempt.startedAt, attempt.expiresAt);
  if (!receipt || !attempt) throw new BrowserWorkerQueueError(403, "No verifiable receipt for this submission attempt");
  const signed = { receipt, signature: (input as { signature: string }).signature };
  return finalizeAttempt(requestId, attempt, receipt, signed, staffId, false);
}

export function recordEmployerBrowserReceipt(request: Request, requestId: string, input: unknown) {
  return recordEmployerProof(request, requestId, input, null);
}

async function recordEmployerProof(request: Request | null, requestId: string, input: unknown, staffId: string | null) {
  const credentials = request ? [workerHash(request), leaseHash(request)] : [];
  if (!uuid.test(requestId) || !input || typeof input !== "object" || Array.isArray(input)) {
    throw new BrowserWorkerQueueError(400, "Invalid worker browser receipt");
  }
  const receipt = input as Record<string, unknown>;
  const postingConfirmation = receipt.confirmationKind === "linkedin_posting_applied";
  const hasImage = Object.hasOwn(receipt, "confirmationImage");
  const allowedKeys = ["attemptId", "jobUrl", "receiptUrl", "appliedAt",
    postingConfirmation ? "confirmationKind" : "externalReference", ...(hasImage ? ["confirmationImage"] : [])];
  if (Object.keys(receipt).length !== allowedKeys.length || allowedKeys.some(key => !Object.hasOwn(receipt, key))) {
    throw new BrowserWorkerQueueError(400, "Invalid worker browser receipt fields");
  }
  if (typeof receipt.attemptId !== "string" || !uuid.test(receipt.attemptId) ||
      typeof receipt.jobUrl !== "string" || typeof receipt.receiptUrl !== "string" ||
      (!postingConfirmation && (typeof receipt.externalReference !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(receipt.externalReference))) ||
      typeof receipt.appliedAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(receipt.appliedAt)) {
    throw new BrowserWorkerQueueError(400, "Invalid worker browser receipt fields");
  }
  // A failed snapshot does not discard other verified delivery evidence.
  if (hasImage && !linkedInConfirmationImage(receipt.confirmationImage)) delete receipt.confirmationImage;
  const attempt = await queryOne<ReceiptAttempt & { policy: unknown }>(`SELECT ${bindingColumns},q.browser_policy AS policy,
    s.started_at AS "startedAt",s.expires_at AS "expiresAt" FROM browser_worker_submission_attempts s
    JOIN browser_worker_queue_jobs q ON q.id=s.request_id
    JOIN browser_worker_queue_workers w ON w.id=q.worker_id
    WHERE s.request_id=$1 AND s.id=$2 AND s.evidence_type='worker_browser'
      ${request ? "AND w.credential_hash=$3 AND w.revoked_at IS NULL AND q.lease_token_hash=$4 AND (s.receipt IS NOT NULL OR q.lease_expires_at>now())" :
        "AND s.receipt=$3::jsonb AND s.status IN ('receipt_sync_pending','submitted')"}`,
    [requestId,receipt.attemptId,...(request ? credentials : [JSON.stringify(receipt)])]);
  const policy = parseBrowserPolicy(attempt?.policy, attempt?.jobUrl);
  const time = Date.parse(receipt.appliedAt);
  if (!attempt || !policy || receipt.jobUrl !== attempt.jobUrl || receipt.receiptUrl !== policy.receiptUrl ||
      ((postingConfirmation || hasImage) && !("kind" in policy && policy.kind === "linkedin_easy_apply")) ||
      !Number.isFinite(time) || new Date(time).toISOString() !== receipt.appliedAt || time < new Date(attempt.startedAt).getTime() ||
      time > new Date(attempt.expiresAt).getTime() || time > Date.now() + 5000) {
    throw new BrowserWorkerQueueError(409, "Browser receipt does not match the authorized site, posting, worker, or attempt");
  }
  // A LinkedIn posting may confirm delivery without issuing an application ID. Keep
  // the real evidence in receipt JSON and a private, disjoint key for the DB constraint.
  const referenceKey = postingConfirmation ? "linkedin-posting/" + attempt.attemptId : receipt.externalReference as string;
  return finalizeAttempt(requestId, attempt, { appliedAt: receipt.appliedAt, externalReference: referenceKey },
    receipt, staffId, true, credentials);
}

export async function confirmStaffVerifiedWorkerSubmission(requestId: string, input: unknown, staffId: string) {
  const proof = readStaffSubmissionProof(input);
  if (!uuid.test(requestId) || !uuid.test(staffId)) throw new BrowserWorkerQueueError(400, "Invalid worker activity or staff account.");
  const attempt = await queryOne<{attemptId:string; applicationId:string; verifiedAt:string}>(
    `SELECT s.id AS "attemptId",s.application_id AS "applicationId",statement_timestamp() AS "verifiedAt"
     FROM browser_worker_submission_attempts s JOIN browser_worker_queue_jobs q ON q.id=s.request_id
     WHERE s.request_id=$1 AND s.id=$2 AND s.evidence_type='worker_browser' AND q.queue_lane='ai_apply'`,[requestId,proof.attemptId]);
  if (!attempt) throw new BrowserWorkerQueueError(409, "This run has no matching worker browser submission attempt.");
  const verifiedAt = new Date(attempt.verifiedAt).toISOString();
  const appliedAt = proof.timePrecision === "millisecond" || proof.timePrecision === "second" ? proof.start! : verifiedAt;
  const evidence = {kind:"staff_verified_worker_submission",attemptId:proof.attemptId,requestId,proofId:proof.proofId,
    reportedSubmissionTime:proof.reportedSubmissionTime,timePrecision:proof.timePrecision,verifiedBy:staffId};
  return finalizeAttempt(requestId,attempt,{appliedAt,externalReference:"talentos-proof/"+proof.proofId},
    evidence,staffId,true,[],{...proof,verifiedAt});
}

interface LinkedInEmailAttempt extends ReceiptAttempt {
  policy: unknown;
  candidateEmail: string;
  jobTitle: string;
  company: string;
}

interface LinkedInEmailBinding {
  candidateId: string;
  candidateEmail: string;
  jobUrl: string;
}

export async function reconcileLinkedInSubmissionEmails() {
  const attempts = await query<LinkedInEmailAttempt>(`SELECT ${bindingColumns}, q.browser_policy AS policy,
    s.started_at AS "startedAt",s.expires_at AS "expiresAt", c.email AS "candidateEmail", j.title AS "jobTitle",j.company
    FROM browser_worker_submission_attempts s JOIN browser_worker_queue_jobs q ON q.id=s.request_id
    JOIN applications a ON a.id=s.application_id AND a.id=q.application_id AND a.job_id=q.job_id
      AND a.candidate_id=q.candidate_id AND a.tailored_resume_version_id=q.resume_version_id
    JOIN candidates c ON c.id=q.candidate_id JOIN jobs j ON j.id=q.job_id
    WHERE ${linkedInMailAttempt} AND s.started_at > now()-interval '2 days'
      AND q.job_url=${pinnedJobUrlSql()} AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'
      AND a.applied_at IS NULL AND a.ae_applied_at IS NULL AND a.review_status IN ('approved','not_required')
      AND a.status IN ('assigned','in_progress','stacked') AND nullif(trim(c.email),'') IS NOT NULL
    ORDER BY md5(s.id::text || floor(extract(epoch FROM statement_timestamp()) / 300)::text) LIMIT 12`);
  if (attempts.length === 0) return { checked: 0, reconciled: 0, lookupErrors: 0 };
  const findEmail = await createLinkedInSubmissionEmailFinder();
  let reconciled = 0;
  let lookupErrors = 0;
  for (let index = 0; index < attempts.length; index += 3) {
    await Promise.all(attempts.slice(index, index + 3).map(async attempt => {
      let phase: "gmail_lookup" | "receipt_recording" = "gmail_lookup";
      try {
        const policy = parseBrowserPolicy(attempt.policy, attempt.jobUrl);
        if (!policy || !("kind" in policy) || policy.kind !== "linkedin_easy_apply") return;
        const email = await findEmail({
          candidateEmail: attempt.candidateEmail, jobUrl: attempt.jobUrl, jobTitle: attempt.jobTitle, company: attempt.company,
          authorizedAt: new Date(attempt.startedAt).toISOString(), expiresAt: new Date(attempt.expiresAt).toISOString(),
        });
        if (!email || !attempt.jobUrl.endsWith("/" + email.jobId)) return;
        phase = "receipt_recording";
        const evidence = { kind: "linkedin_email_confirmation", jobUrl: attempt.jobUrl, providerMessageId: email.gmailMessageId,
          mailboxAccountId: email.mailboxAccountId, confirmedByProviderAt: email.confirmedAt,
          messageReceivedAt: email.receivedAt, timeSource: email.timeSource };
        const result = await finalizeAttempt(attempt.requestId, attempt, {
          appliedAt: email.confirmedAt, externalReference: "linkedin-email/" + email.mailboxAccountId + "/" + email.gmailMessageId,
        }, evidence, null, true, [], undefined, attempt);
        if (!result.duplicate) reconciled++;
      } catch (error) {
        if (error instanceof BrowserWorkerQueueError && error.status === 409) return;
        lookupErrors++;
        const gmailStatus = phase === "gmail_lookup" && error instanceof GmailHttpError ? error.status : undefined;
        const category = gmailStatus !== undefined ? "gmail_http_error" :
          error instanceof DOMException && error.name === "TimeoutError" ? "timeout" : "unexpected_error";
        // Provider responses and database errors can contain sensitive data.
        console.warn("[linkedin-submission-reconcile] Attempt failed.", {
          requestId: attempt.requestId, phase, category, ...(gmailStatus !== undefined && { gmailStatus }),
        });
      }
    }));
  }
  return { checked: attempts.length, reconciled, lookupErrors };
}

async function finalizeAttempt(requestId: string, attempt: Pick<SubmissionBinding, "attemptId" | "applicationId">,
  receipt: { appliedAt: string; externalReference: string }, evidence: unknown, staffId: string | null, browser: boolean,
  credentials: string[] = [], staffProof?: ReturnType<typeof readStaffSubmissionProof> & {verifiedAt:string},
  linkedinEmail?: LinkedInEmailBinding) {
  const canonical = buildAppliedApplicationUpdates({ applied_at: null, completed_at: null, ae_applied_at: null,
    ae_stage: "ready_for_application", application_stage: "ready_for_application" }, { userId: null, name: stageActor }, receipt.appliedAt);
  const automaticVerificationTime = linkedinEmail ? new Date().toISOString() : null;
  const entries = Object.entries({ ...canonical,
    ...(staffProof && {ae_stage_updated_at:staffProof.verifiedAt,application_stage_changed_at:staffProof.verifiedAt}),
    ...(automaticVerificationTime && {ae_stage_updated_at:automaticVerificationTime,application_stage_changed_at:automaticVerificationTime}),
    ...applicationAutomation({ status: "applied",
    explicitFollowUp: false, explicitNextAction: false, explicitAssignmentDue: false }) });
  const parameters: unknown[] = [requestId, JSON.stringify(evidence), receipt.externalReference, receipt.appliedAt, staffId];
  const postingConfirmation = (evidence as {confirmationKind?:string})?.confirmationKind === "linkedin_posting_applied";
  const historyReason = linkedinEmail ? "TalentOS verified LinkedIn’s confirmation email for the original worker submission." :
    staffProof ? "Staff verified ticket proof of the original worker submission." :
    postingConfirmation ? "The worker verified the employer confirmation and the Applied status on the LinkedIn posting." :
    browser ? "Registered worker observed the site confirmation and application reference." : "Provider confirmed submission.";
  const set = entries.map(([key, value]) => {
    const slot = "$" + parameters.push(value);
    return key + " = " + (key === "completed_at" ? "coalesce(a.completed_at," + slot + ")" : slot);
  }).join(", ");
  let workerAuthorization = "";
  let receiptGuard = "(s.receipt IS NULL OR s.receipt=$2::jsonb)";
  let stageChangedAt = "$4";
  if (staffProof) {
    const start = "$" + parameters.push(staffProof.start);
    const end = "$" + parameters.push(staffProof.end);
    stageChangedAt = "$" + parameters.push(staffProof.verifiedAt);
    // Re-check the durable reservation and exact ticket attachment while locking
    // the attempt. Preserve the first verifier on replay or concurrent clicks.
    receiptGuard = `s.id=(($2::jsonb)->>'attemptId')::uuid AND s.evidence_type='worker_browser'
      AND q.queue_lane='ai_apply' AND q.application_id=s.application_id
      AND EXISTS (SELECT FROM profiles verifier WHERE verifier.user_id=$5 AND verifier.is_active)
      AND ((s.status='submitted' AND s.receipt->>'kind'='staff_verified_worker_submission'
        AND s.receipt->>'proofId'=($2::jsonb)->>'proofId'
        AND (s.receipt->>'reportedSubmissionTime') IS NOT DISTINCT FROM (($2::jsonb)->>'reportedSubmissionTime'))
      OR (s.status='submission_unknown' AND s.receipt IS NULL AND s.expires_at<=now()
        AND q.status='prepared' AND q.result @> '{"reason":"final_review_ready","submissionReady":true,"browserReview":true}'
        AND (${start}::timestamptz IS NULL OR (${start}::timestamptz<=s.expires_at AND ${end}::timestamptz>s.started_at))
        AND NOT EXISTS (SELECT FROM browser_worker_queue_jobs newer WHERE newer.application_id=q.application_id
          AND (newer.created_at,newer.id)>(q.created_at,q.id))
        AND NOT EXISTS (SELECT FROM browser_worker_queue_routing_events e WHERE e.application_id=q.application_id
          AND e.reason IN ('manual_takeover','staff_reset','staff_reset_waiting_worker') AND e.created_at>=q.created_at)
        AND EXISTS (SELECT FROM application_proofs proof WHERE proof.id=(($2::jsonb)->>'proofId')::uuid
          AND proof.application_id=q.application_id AND proof.uploaded_at>=s.started_at
          AND proof.file_type IN ('image/png','image/jpeg','image/webp') AND length(trim(proof.file_url))>0
          FOR SHARE OF proof)))`;
  }
  if (linkedinEmail) {
    const candidateSlot = "$" + parameters.push(linkedinEmail.candidateId);
    const emailSlot = "$" + parameters.push(linkedinEmail.candidateEmail);
    const jobSlot = "$" + parameters.push(linkedinEmail.jobUrl);
    stageChangedAt = "$" + parameters.push(automaticVerificationTime);
    receiptGuard = `q.candidate_id=${candidateSlot} AND q.job_url=${jobSlot}
      AND ((s.status='submitted' AND s.receipt=$2::jsonb) OR
        (${linkedInMailAttempt} AND q.application_id=s.application_id
        AND $4::timestamptz>=date_trunc('second',s.started_at) AND $4::timestamptz<=s.expires_at
        AND EXISTS (SELECT 1 FROM candidates c WHERE c.id=q.candidate_id AND lower(trim(c.email))=lower(trim(${emailSlot})))
        AND EXISTS (SELECT 1 FROM jobs j WHERE j.id=q.job_id AND ${pinnedJobUrlSql()}=q.job_url)
        AND NOT EXISTS (SELECT 1 FROM browser_worker_submission_attempts other
          JOIN browser_worker_queue_jobs other_job ON other_job.id=other.request_id
          JOIN candidates other_candidate ON other_candidate.id=other_job.candidate_id
          WHERE other.id<>s.id AND other_job.job_url=q.job_url
            AND lower(trim(other_candidate.email))=lower(trim(${emailSlot}))
            AND $4::timestamptz BETWEEN date_trunc('second',other.started_at) AND other.expires_at)
        AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_jobs newer WHERE newer.application_id=q.application_id
          AND (newer.created_at,newer.id)>(q.created_at,q.id))
        AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_routing_events routed WHERE routed.application_id=q.application_id
          AND routed.reason IN ('manual_takeover','staff_reset','staff_reset_waiting_worker') AND routed.created_at>=q.created_at)))`;
  }
  if (credentials.length) {
    const workerSlot = "$" + parameters.push(credentials[0]);
    const tokenSlot = "$" + parameters.push(credentials[1]);
    workerAuthorization = `AND q.lease_token_hash=${tokenSlot} AND (s.receipt IS NOT NULL OR q.lease_expires_at>now())
      AND EXISTS (SELECT 1 FROM browser_worker_queue_workers w WHERE w.id=q.worker_id AND w.revoked_at IS NULL AND w.credential_hash=${workerSlot} FOR SHARE)`;
  }
  // Lock the durable reservation before mutating the application. All writers
  // derive history and counts from the actual transition. A repeat returns the
  // original outcome. If stage synchronization is temporarily impossible, keep
  // the authenticated evidence so only this receipt needs to be replayed.
  const outcome = await queryOne<{ status: "submitted" | "receipt_sync_pending"; duplicate: boolean }>(
    `WITH locked AS MATERIALIZED (
       SELECT s.status,s.application_id,s.confirmed_at,q.candidate_id,q.job_id,q.worker_id,q.requested_by,
         q.resume_version_id,s.id FROM browser_worker_submission_attempts s
       JOIN browser_worker_queue_jobs q ON q.id=s.request_id
       WHERE s.request_id=$1 AND ${receiptGuard} ${workerAuthorization} FOR UPDATE OF s
     ), eligible_application AS MATERIALIZED (
       SELECT a.id,a.status FROM applications a JOIN locked l ON a.id=l.application_id
       WHERE l.status<>'submitted' AND a.candidate_id=l.candidate_id AND a.job_id=l.job_id
         AND a.tailored_resume_version_id=l.resume_version_id AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'
         AND a.review_status IN ('approved','not_required') AND a.status IN ('assigned','in_progress','stacked')
         AND a.applied_at IS NULL AND a.ae_applied_at IS NULL FOR UPDATE OF a
     ), changed AS (
       UPDATE applications a SET ${set} FROM eligible_application e WHERE a.id=e.id RETURNING a.id,e.status AS previous_status
     ), event AS (
       INSERT INTO application_events(application_id,from_status,to_status,note)
       SELECT id,previous_status,'applied','${staffProof ? "Staff verified the original worker submission against proof attached to this ticket." : linkedinEmail ? "TalentOS verified LinkedIn confirmation email for the worker attempt." : browser ? "Registered worker verified the application confirmation on the job site." : "AI Auto Apply confirmed by the provider."}' FROM changed
     ), history AS (
       INSERT INTO application_stage_history(application_id,from_stage,to_stage,changed_at,changed_by_name,reason,source)
       SELECT id,'ready_for_application','applied',${stageChangedAt}::timestamptz,'AI Auto Apply','${historyReason}','ai_auto_apply' FROM changed
     ), audit AS (
       INSERT INTO audit_logs(action,entity_type,entity_id,metadata)
       SELECT 'application.updated','application',c.id,jsonb_build_object('source','ai_auto_apply',
         'workerId',l.worker_id,'requestedBy',l.requested_by,'attemptId',l.id,'requestId',$1::uuid,'stage','applied')
         || jsonb_strip_nulls(jsonb_build_object('reconciledBy',$5::uuid)) ${browser ? "||jsonb_build_object('evidenceType','worker_browser')" : ''}
         ${postingConfirmation ? "||jsonb_build_object('confirmationKind','linkedin_posting_applied')" : ""}
         ${linkedinEmail ? "||jsonb_build_object('verificationMethod','linkedin_email','confirmedByProviderAt',$4::timestamptz)" : ""}
         ${staffProof ? "||jsonb_build_object('verificationMethod','ticket_proof','proofId',($2::jsonb)->>'proofId','verifiedAt',"+stageChangedAt+"::timestamptz,'stageAppliedAt',$4::timestamptz,'reportedSubmissionTime',($2::jsonb)->>'reportedSubmissionTime','timePrecision',($2::jsonb)->>'timePrecision')" : ""}
       FROM changed c JOIN locked l ON l.application_id=c.id
     ), saved AS (
       UPDATE browser_worker_submission_attempts s SET confirmed_at=coalesce(s.confirmed_at,now()),
         receipt=$2::jsonb,external_reference=$3,
         status=CASE WHEN EXISTS(SELECT 1 FROM changed) THEN 'submitted' ELSE 'receipt_sync_pending' END
       FROM locked l WHERE s.id=l.id AND l.status<>'submitted'
         ${staffProof || linkedinEmail ? "AND EXISTS(SELECT 1 FROM changed)" : ""} RETURNING s.status
     ) SELECT status,false AS duplicate FROM saved UNION ALL SELECT status,true AS duplicate FROM locked WHERE status='submitted'`,
    parameters).catch((e: unknown) => {
      if ((e as { code?: string }).code === "23505") throw new BrowserWorkerQueueError(409, "This provider receipt already belongs to another application");
      throw e;
    });
  if (!outcome) throw new BrowserWorkerQueueError(409, staffProof
    ? "This run cannot be confirmed. Check the expired attempt, current ticket, attached employer proof and submission time."
    : "This attempt has a conflicting provider receipt");
  if (outcome.status === "receipt_sync_pending") await deliverAiApplyStaffNotices({applications:[attempt.applicationId]});
  if (outcome.status === "submitted" && !outcome.duplicate) {
    backgroundDispatch(triggerWebhooks("application.updated", { application_id: attempt.applicationId,
      updates: entries.map(([name]) => name), updated_by: null, source: "ai_auto_apply", request_id: requestId }));
  }
  return { requestId, attemptId: attempt.attemptId, ...outcome };
}
