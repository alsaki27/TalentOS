import { caseReleaseEnabled, requirePortalAccess, portalPermission, permissionClaimSql, reviewedGenericPreparationEnabled } from "./portalPermission";
import type { PortalOperation } from "./portalAccessPolicy";
import { preparationCapabilitySql } from "./browserWorkerEmployerPolicy";
import { materializeWorkerCredentialVersion } from "./browserWorkerCredentialVersions";
import { pruneEmployerCredentialHistorySql } from "./employerCredentialHistory";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { deliverAiApplyStaffNotices } from "./aiApplyStaffNotifications";
import { scheduleAnswerChecks } from "./aiApplyAgents/scheduleAnswerChecks";
import { RESUME_EVIDENCE_VARIANT } from "@/lib/ai/application-agents/workflowStages";
import { BROWSER_QUEUE_JOB_URL_SQL, MANUAL_QUEUE_JOB_URL_SQL as JOB_URL } from "@/lib/browserWorkerQueuePosting";
import { parseReportedQuestionChoices, type ReportedQuestionChoices } from "@/lib/applicationQuestionChoices";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { applicationRoutePinCurrentSql, jobApplicationRoutesEnabled, verifiedExternalRoutesOnly } from "@/server/services/jobApplicationRouteProjection";
import { aiApplyQueueEnrollmentSql } from "./aiApplyEnrollment";
import { postingNotHeldSql } from "./aiApplyAgents/postingLiveness";
import { isAiApplyPaused, refreshAutomationSnapshot } from "./automationControls";
import { aiApplyManualTakeoverSql, answerResumeJoinSql } from "../repositories/aiApplyQueueProjection";
import { answerEvidenceSql, scopedQuestionsEnabled, possibleAnsweredStopSql } from "./aiApplyRecoveryEvidence";
import { PUBLIC_PREPARATION } from "@/lib/publicPosting";
import { verifiedFormRoute } from "./verifiedFormRoute";
import { accountVaultKey, reservedAccountHost, reviewedAccountWorkerSql, reviewedLabWorkerSql,
  reviewedLinkedInEmployers, validAccountRoute } from "./reviewedLinkedInEmployers";
import { readTenantCredential, saveTenantCredential, recordTenantCredentialOutcome, registrationContact,
  type TenantCredentialScope } from "./reviewedTenantCredentials";
import { publicPreparationEnabled, configuredAtsPreparationPolicies, configuredBrowserRoutePolicies, configuredEmployerPolicies, currentBrowserPolicy, currentBrowserPolicySql, employerBrowserOrigin, linkedInBrowserEnabled,
  LINKEDIN_ORIGIN, pinnedJobUrlSql, type BrowserSubmissionPolicy } from "./browserWorkerEmployerPolicy";
import { downloadResumeFile } from "@/lib/resumeStorage";
import { enabledLabCount, labCapacity, labProfileEnabled } from "./labControlSql";
import { recheckDuplicateSql, rosterCandidateSql, rosterLabSql } from "./aeReturnPolicy";
import { query, queryOne, sql } from "@/server/db/neon";
import { decryptSecret, encryptSecret, isEncryptionAvailable } from "@/server/security/secretCrypto";
import { findExportById } from "@/server/repositories/applicationResumeExportsRepository";
import { TEMPORARY_RESUME_PDF_PROVIDER } from "@/server/storage/approvedResumePdfStorage";
import { readApprovedResumePdf } from "./approvedResumePdfDownload";
import { currentApprovedRevisionSql, recoverableStudioPdfSql } from "./approvedStudioPdfRecovery";
import { getApprovedApplicationAnswers } from "./candidateApplicationFactsService";
import { withPreparationEvidence, type PreparationEvidence } from "./preparationEvidence";
import { isEmployerTermsAuthorizedForTicket } from "./employerTermsAuthorization";
import { isWorkdayAccountAutomationAllowed } from "./workdayAccounts";
import { employerAccountSiteAllowed } from "./employerAccountSites";
import { ultiproSignInFitsTicket } from "./ultiproAccounts";
import { resolveBrowserSubmissionFacts, SUBMISSION_FACTS_DIGEST_SQL, submissionProvider } from "./browserWorkerSubmissionProvider";
import { emitTicketEventFromRows, isTicketEventRecordingAvailable } from "./aiApplyAgents/ticketEvents";
import { workerFinalReviewPayload } from "./aiApplyAgents/eventSourceContracts";
import { STUCK_REMEDIES, WORKDAY_REMEDIES } from "@/lib/ai/ai-apply-agents/stuckStep";
import { getAiApplyNavigatorClaimContract, getAiApplyStuckStepContract } from "./aiApplyAgents/aiApplyAgentSettings";
import { permitsPublicPlaybook, isPinnedPortalPlaybookApproved, permitsPortalPreparation, resolveApprovedPortalProfile } from "./portalProfileResolver";
import { reviewedPublicFormPosting } from "@/lib/reviewedPublicForms";
import { EMBEDDED_GREENHOUSE_BEHAVIOR, embeddedGreenhousePostingAllowed } from "@/lib/greenhouseEmbeddedPolicy";
import { recordPortalCaseForQueueJob } from "./portalCoverageCases";
import { approvedLoginEmail } from "./candidateAccountEmail";

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const CONTROL_CHARACTER = new RegExp("\\p{Cc}", "u");
const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

export class BrowserWorkerQueueError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

function portalPlaybooksEnabled() {
  const value = process.env.AI_APPLY_PORTAL_PLAYBOOKS_ENABLED;
  if (value !== undefined && value !== "true" && value !== "false") {
    throw new BrowserWorkerQueueError(503,"Portal playbook rollout flag is invalid");
  }
  return value === "true";
}

async function assertPortalPlaybookSchemaReady() {
  if (!portalPlaybooksEnabled()) return;
  const schema = await queryOne<{ready:boolean}>(`SELECT to_regclass('portal_profiles') IS NOT NULL
    AND to_regclass('portal_playbook_versions') IS NOT NULL
    AND to_regclass('portal_discovery_cases') IS NOT NULL
    AND (SELECT count(*)=5 FROM information_schema.columns WHERE table_schema=current_schema()
      AND table_name='browser_worker_queue_jobs' AND column_name=ANY(ARRAY['portal_profile_id','portal_profile_key',
        'portal_playbook_id','portal_playbook_version','portal_playbook_required']))
    AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema()
      AND table_name='browser_worker_queue_workers' AND column_name='portal_playbook_support') AS ready`);
  if (!schema?.ready) throw new BrowserWorkerQueueError(503,"Portal playbook schema is not ready");
}

export function assertBrowserWorkerQueueEnabled() {
  if (process.env.BROWSER_WORKER_QUEUE_ENABLED !== "true") {
    throw new BrowserWorkerQueueError(404, "Dedicated browser worker queue is disabled");
  }
}

export function queueObject(input: unknown, keys: string[]) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !keys.includes(key))) {
    throw new BrowserWorkerQueueError(400, "Invalid request fields");
  }
  return input as Record<string, unknown>;
}

export function queueUuid(value: unknown, field: string) {
  if (typeof value !== "string" || !UUID.test(value)) throw new BrowserWorkerQueueError(400, `Invalid ${field}`);
  return value.toLowerCase();
}

type ResultStatus = "prepared" | "needs_human" | "failed";
type SubmissionBlocker = "submission_endpoint_not_configured" | "submission_endpoint_mismatch";
interface QueueResult {
  status: ResultStatus;
  reason: string;
  missingQuestions?: string[];
  missingQuestionChoices?: ReportedQuestionChoices[];
  submissionReady?: true;
  browserReview?: true;
  manualReview?: true;
  reviewSnapshot?: Array<{ label: string; displayedValue: string }>;
  submissionBlocker?: SubmissionBlocker;
  informationReason?: "account_email_differs_from_answers";
}

interface QueueJob {
  idempotency_key?: string;
  id: string;
  application_id: string;
  candidate_id: string;
  job_id: string;
  worker_id: string;
  requested_by: string;
  status: "queued" | "leased" | "parked" | "submission_unknown" | ResultStatus;
  attempt: number;
  created_at: string;
  completed_at: string | null;
  lease_expires_at: string | null;
  result: QueueResult | null;
  queue_lane?: string;
  browser_policy?: BrowserSubmissionPolicy | null;
}

interface JobClaim extends QueueJob {
  portal_access_id?:string|null;
  lease_expires_at: string;
  job_url: string;
  expected_dialog_heading: string;
  job_version: string;
  export_id: string;
  resume_version_id: string;
  content_sha256: string;
  byte_length: number;
  profile_version: string;
  portal_profile_id?: string | null;
  portal_profile_key?: string | null;
  portal_playbook_id?: string | null;
  portal_playbook_version?: number | null;
  portal_playbook_required?: boolean;
  application_route_id?: string | null;
  application_route_version?: number | string | null;
  application_route_destination_url?: string | null;
  application_route_posting_key?: string | null;
  applicationRoute?: { routeId: string; routeVersion: number; postingKey: string; postingUrl: string;
    destinationUrl: string; routeKind: "board_native" | "direct_site" | "external" } | null;
}

type ClaimWithResumeNaming = JobClaim & { candidate_name?: string | null; job_title?: string | null; application_number?: number | null;
  resumed_from_park?: boolean; reviewed_employer_worker?: boolean; review_recovery_from?: string | null };

// The claim remains bound to LinkedIn. This optional permission is for a
// single reviewed employer page, never a transferable browser policy.
function reviewedEmployerHandoff(job: ClaimWithResumeNaming) {
  const policy = job.browser_policy;
  if (job.reviewed_employer_worker !== true || job.queue_lane !== "ai_apply" || job.status !== "leased" ||
      job.resumed_from_park || job.result != null || job.applicationRoute != null || job.portal_access_id != null ||
      job.application_route_id != null || job.application_route_version != null ||
      job.application_route_destination_url != null || job.application_route_posting_key != null ||
      job.portal_profile_id != null || job.portal_profile_key != null || job.portal_playbook_required ||
      job.portal_playbook_id != null || job.portal_playbook_version != null ||
      !policy || !("kind" in policy) || policy.kind !== "ats_preparation" ||
      policy.portal !== "linkedin" || policy.origin !== LINKEDIN_ORIGIN || policy.jobUrl !== job.job_url ||
      !currentBrowserPolicy(policy, job.job_url)) return;
  const reviewed = reviewedLinkedInEmployers.get(job.job_url);
  if (!reviewed || reviewed.digest !== sha(JSON.stringify([
    job.application_id, job.candidate_id, job.job_id, job.profile_version, job.job_url,
  ]))) return;
  const { landingUrl } = reviewed;
  return { version: 1 as const, postingUrl: job.job_url, landingUrl, allowDraft: landingUrl !== null };
}

function resumeNamingLabel(value: string | null | undefined) {
  if (!value) return undefined;
  const label = value.trim().replace(/\s+/g, " ");
  return label && label.length <= 200 && !CONTROL_CHARACTER.test(label) ? label : undefined;
}

const SELECTED_RESUME_JOIN = `JOIN application_resume_versions v ON v.id = a.tailored_resume_version_id
  AND v.candidate_id = a.candidate_id
  AND (v.application_id IS NULL OR v.application_id = a.id)
  AND (v.job_id IS NULL OR v.job_id = a.job_id)
  AND (
    EXISTS (SELECT 1 FROM target_jobs t WHERE t.id = v.target_job_id AND t.candidate_id = a.candidate_id AND t.job_id = a.job_id)
    OR (v.target_job_id = a.job_id AND NOT EXISTS (SELECT 1 FROM target_jobs t WHERE t.id = v.target_job_id))
  )`;
const SOURCE_JOINS = `JOIN candidates c ON c.id = a.candidate_id
  JOIN jobs j ON j.id = a.job_id ${SELECTED_RESUME_JOIN}
  JOIN LATERAL (
    SELECT archived.* FROM (
      SELECT pdf.* FROM application_resume_exports pdf
      WHERE pdf.application_id = a.id AND pdf.resume_version_id = v.id
        AND pdf.status = 'created' AND pdf.export_type = 'pdf'
        AND ((to_jsonb(v)->'release_receipt'->>'exportId' IS NULL AND NOT EXISTS (
          SELECT 1 FROM application_ai_workflows w WHERE w.id = a.ai_workflow_id
            AND w.config_snapshot->>'pipelineVariant' = '${RESUME_EVIDENCE_VARIANT}'
        )) OR (
          v.workflow_id = a.ai_workflow_id
          AND pdf.id::text = to_jsonb(v)->'release_receipt'->>'exportId'
          AND pdf.content_sha256 = to_jsonb(v)->'release_receipt'->>'pdfHash'
          AND ${currentApprovedRevisionSql("v")}
        ))
      -- Archive sync can touch an older export. Pick the current document
      -- before testing storage, so an unavailable one never falls back.
      ORDER BY pdf.created_at DESC NULLS LAST, pdf.id DESC LIMIT 1
    ) archived
    WHERE archived.content_sha256 ~ '^[a-f0-9]{64}$' AND archived.file_size_bytes BETWEEN 5 AND 1999999
      AND ((archived.storage_provider = 'sharepoint' AND NULLIF(BTRIM(archived.storage_url), '') IS NOT NULL)
        OR (archived.storage_provider IN ('r2', '${TEMPORARY_RESUME_PDF_PROVIDER}') AND NULLIF(BTRIM(archived.file_path), '') IS NOT NULL)
        OR ${recoverableStudioPdfSql("archived", "v")})
  ) x ON true`;
const DIALOG_HEADING = `'Apply to ' || BTRIM(j.company)`;
const JOB_VERSION = `encode(sha256(convert_to(to_jsonb(j)::text, 'UTF8')), 'hex')`;
// Pin the active employer, title and effective destination. Capture metadata
// and presentation-only tracking changes do not change an AI posting.
const aiJobVersionSql = (url: string) => `encode(sha256(convert_to(jsonb_build_array(
  'talentos.ai-posting.v1', j.id, BTRIM(j.company), j.title, j.is_active, ${url}
)::text, 'UTF8')), 'hex')`;
// Archive refresh bookkeeping can finish after the approved PDF is published.
// Keep the saved document, approval receipt, and ownership bound to this run.
const RESUME_VERSION = `encode(sha256(convert_to(
  (to_jsonb(v) - ARRAY['updated_at', 'pdf_refresh_state', 'pdf_refresh_error'])::text, 'UTF8')), 'hex')`;
const READY = `COALESCE(a.application_stage, a.ae_stage) = 'ready_for_application'
  AND a.status IN ('ready_for_application','assigned','in_progress','stacked') AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
  AND a.review_status IN ('approved','not_required')
  AND c.status = 'active' AND c.pipeline_stage = 'applying'
  AND j.is_active = true AND v.status = 'approved'
  AND octet_length(BTRIM(j.company)) BETWEEN 1 AND 160 AND j.company !~ '[[:cntrl:]]'`;
const manualReady = `${READY} AND ${JOB_URL} IS NOT NULL`;
export const BOUND_JOINS = `JOIN applications a ON a.id = q.application_id ${SOURCE_JOINS}`;
export function browserQueueBoundSql() {
  // A route-pinned request must keep its route proof even when the legacy
  // apply_url happens to equal the destination. Never let that URL equality
  // turn a revoked route into an unpinned legacy request.
  const routeBound = jobApplicationRoutesEnabled() ? `OR ${applicationRoutePinCurrentSql("q","j")}` : "";
  const answerPin = "(to_jsonb(q)->>'ai_answer_evidence')";
  const answerBound = scopedQuestionsEnabled()
    ? `CASE WHEN ${answerPin} IS NULL THEN TRUE ELSE ${answerPin}=${answerEvidenceSql("q.candidate_id")} END`
    : `${answerPin} IS NULL`;
  return `${READY}
  AND (${answerBound})
  AND a.candidate_id = q.candidate_id AND a.job_id = q.job_id
  AND (((to_jsonb(q)->>'application_route_id') IS NULL AND ${pinnedJobUrlSql()} = q.job_url) ${routeBound})
  AND (${DIALOG_HEADING}) = q.expected_dialog_heading
  AND ((to_jsonb(q)->>'queue_lane' = 'ai_apply' AND ${aiJobVersionSql("q.job_url")} = q.job_version)
    OR ${JOB_VERSION} = q.job_version)
  AND ${RESUME_VERSION} = q.resume_revision
  AND x.id = q.export_id AND v.id = q.resume_version_id
  AND x.content_sha256 = q.content_sha256 AND x.file_size_bytes = q.byte_length`;
}
// Preserve the import for existing consumers; claims and protected routes use
// the runtime builder so an environment opt-in is not captured at import time.
export const BOUND = browserQueueBoundSql();
const expiredResult = (reason: string): QueueResult => ({ status: "failed", reason });

// Both lanes pin the same approved document. New AI tickets use a stable
// posting version. Previously queued tickets can still match the old hash.
export const browserQueueSnapshotSql = { sourceJoins: SOURCE_JOINS, ready: READY, dialogHeading: DIALOG_HEADING,
  jobVersion: aiJobVersionSql(`COALESCE(${BROWSER_QUEUE_JOB_URL_SQL}, NULLIF(BTRIM(j.apply_url), ''), BTRIM(j.source_url))`),
  jobVersionForUrl: aiJobVersionSql,
  resumeVersion: RESUME_VERSION };

// Same lease exclusions in claim and read-only ticket diagnostics. Aliases are internal.
export function aiLeaseCapacitySql(candidate: "q.candidate_id" | "a.candidate_id") {
  return `NOT EXISTS (SELECT 1 FROM browser_worker_queue_jobs legacy
                WHERE legacy.worker_id=w.id AND legacy.status='leased' AND legacy.queue_lane IS DISTINCT FROM 'ai_apply'
                  AND legacy.lease_expires_at>now())
              AND (SELECT count(*) FROM browser_worker_queue_jobs active_ai
                WHERE active_ai.worker_id=w.id AND active_ai.status='leased' AND active_ai.queue_lane='ai_apply'
                  AND active_ai.lease_expires_at>now()) < w.max_ai_apply_concurrent_jobs
              AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_jobs same_candidate
                WHERE same_candidate.worker_id=w.id AND same_candidate.candidate_id=${candidate}
                  AND same_candidate.status='leased' AND same_candidate.queue_lane='ai_apply'
                  AND same_candidate.lease_expires_at>now())`;
}

// A verified Review releases the preparation lease's unique index. Keep this PC
// on the same candidate until its grant resolves or expires. The ticket's own
// reservation still prevents a retry even after the PC is free for other work.
export const pcCompletingAiSubmissionSql = `EXISTS (
  SELECT 1 FROM browser_worker_queue_jobs active
  LEFT JOIN browser_worker_submission_attempts grant_row ON grant_row.request_id=active.id
  WHERE active.worker_id=w.id AND active.queue_lane='ai_apply' AND active.status='prepared'
    AND active.result @> '{"submissionReady":true}'::jsonb
    AND ((grant_row.id IS NULL AND active.lease_expires_at>now())
      OR (grant_row.status='submission_unknown' AND grant_row.observed_reason IS NULL AND grant_row.expires_at>now())))`;

function publicJob(job: QueueJob) {
  return {
    requestId: job.id, applicationId: job.application_id, candidateId: job.candidate_id, jobId: job.job_id,
    workerId: job.worker_id, requestedBy: job.requested_by, status: job.status, attempt: job.attempt,
    createdAt: job.created_at, leaseExpiresAt: job.lease_expires_at, completedAt: job.completed_at, result: job.result,
  };
}

function workerLabel(label: unknown) {
  if (typeof label !== "string" || label.trim().length === 0 || label.trim().length > 100) {
    throw new BrowserWorkerQueueError(400, "Worker label must contain 1 to 100 characters");
  }
  return label.trim();
}

export async function registerBrowserQueueWorker(input: unknown, actor: string) {
  const { label } = queueObject(input, ["label"]);
  const name = workerLabel(label);
  const credential = `tbwq_${randomBytes(32).toString("hex")}`;
  const row = await queryOne<{ id: string }>(
    `INSERT INTO browser_worker_queue_workers (label, credential_hash, registered_by)
     VALUES ($1, $2, $3) RETURNING id`, [name, sha(credential), actor],
  );
  if (!row) throw new BrowserWorkerQueueError(500, "Worker registration failed");
  return { workerId: row.id, credential };
}

export async function revokeBrowserQueueWorker(value: unknown, actor: string) {
  const workerId = queueUuid(value, "worker ID");
  // Review-only installs can predate the submission ledger. Historical
  // unresolved attempts still count when the AI Apply feature is disabled.
  const hasAttempts = isAiApplyQueueEnabled() || (await queryOne<{ present: boolean }>(
    "SELECT to_regclass('browser_worker_submission_attempts') IS NOT NULL AS present",
  ))?.present === true;
  const connection = sql();
  const [active, revoked] = await connection.transaction<{ id: string }[]>([
    // Claim, enqueue and reservation coordinate on this worker row. Read the
    // jobs in a subsequent statement so the guard sees work committed while waiting.
    connection.query("SELECT id FROM browser_worker_queue_workers WHERE id=$1 AND revoked_at IS NULL FOR UPDATE", [workerId]),
    connection.query(`UPDATE browser_worker_queue_workers w SET revoked_at=now(), revoked_by=$2
      WHERE w.id=$1 AND w.revoked_at IS NULL AND NOT EXISTS (
        SELECT 1 FROM browser_worker_queue_jobs q WHERE q.worker_id=w.id AND (
          q.status IN ('queued','leased','parked','submission_unknown') OR (q.status='prepared' AND q.lease_expires_at>now())
          ${hasAttempts ? `OR EXISTS (SELECT 1 FROM browser_worker_submission_attempts s
            WHERE s.request_id=q.id AND s.status IN ('submission_unknown','receipt_sync_pending'))` : ""}
        )
      ) RETURNING w.id`, [workerId, actor]),
  ]);
  if (active.length && !revoked.length) {
    throw new BrowserWorkerQueueError(409, "Finish this PC’s queued or active work and resolve any unconfirmed submission before retiring it.");
  }
  return { revoked: revoked.length === 1 };
}

export async function listBrowserQueueWorkers() {
  const workers = await query<{ id: string; label: string }>(
    `SELECT id, label FROM browser_worker_queue_workers WHERE revoked_at IS NULL ORDER BY label, id`,
  );
  return { enabled: true, workers };
}

export async function getBrowserQueueJob(applicationId: string) {
  const job = await queryOne<QueueJob>(
    `SELECT * FROM browser_worker_queue_jobs WHERE application_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
    [queueUuid(applicationId, "application ID")],
  );
  return { job: job ? publicJob(job) : null };
}

export async function enqueueBrowserQueueJob(input: unknown, actor: string, idempotency: string | null) {
  // This entry point only creates standalone legacy LinkedIn requests.
  // Already queued work retains its contract. New scoped jobs must route via TalentOS.
  if (requirePortalAccess()) throw new BrowserWorkerQueueError(409,"Use AI Apply routing or manual assistance for this posting.");
  const body = queueObject(input, ["applicationId", "workerId"]);
  const applicationId = queueUuid(body.applicationId, "application ID");
  const requestedWorker = body.workerId === undefined ? null : queueUuid(body.workerId, "worker ID");
  if (!idempotency || !REFERENCE.test(idempotency)) throw new BrowserWorkerQueueError(400, "Valid Idempotency-Key required");
  // Enqueue and attachment selection are one statement. The unique indexes
  // settle retries and concurrent operators without changing applications.
  const aiQueue = isAiApplyQueueEnabled();
  const statement = `WITH workers AS MATERIALIZED (
       SELECT id FROM browser_worker_queue_workers WHERE revoked_at IS NULL
         AND ($2::uuid IS NULL OR id = $2) ORDER BY id LIMIT 2
     ), source AS (
       SELECT a.id, a.candidate_id, a.job_id, ${JOB_URL} AS url, ${DIALOG_HEADING} AS heading,
         ${JOB_VERSION} AS job_version, ${RESUME_VERSION} AS resume_revision, x.id AS export_id, v.id AS resume_version,
         x.content_sha256, x.file_size_bytes
       FROM applications a ${SOURCE_JOINS} WHERE a.id = $1 AND ${manualReady}
       ${aiQueue ? `AND NOT EXISTS (SELECT 1 FROM browser_worker_submission_attempts t WHERE t.application_id = a.id)
         AND NOT (${aiApplyManualTakeoverSql("a")})
         AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_jobs r WHERE r.application_id = a.id
           AND r.queue_lane = 'ai_apply' AND r.status = 'prepared' AND r.lease_expires_at > now())` : ""}
     ) INSERT INTO browser_worker_queue_jobs
       (application_id,candidate_id,job_id,worker_id,requested_by,idempotency_key,job_url,expected_dialog_heading,
        job_version,resume_revision,export_id,resume_version_id,content_sha256,byte_length)
       SELECT source.id,candidate_id,job_id,w.id,$3,$4,url,heading,job_version,resume_revision,export_id,resume_version,
         content_sha256,file_size_bytes
       FROM source JOIN browser_worker_queue_workers w ON w.id = (SELECT id FROM workers LIMIT 1)
       WHERE (SELECT count(*) FROM workers) = 1 AND w.revoked_at IS NULL
       FOR UPDATE OF w
       ON CONFLICT DO NOTHING RETURNING *`;
  const values = [applicationId, requestedWorker, actor, idempotency];
  let inserted: QueueJob | null;
  if (aiQueue) {
    const connection = sql();
    const [, rows] = await connection.transaction<QueueJob[]>([
      connection.query("SELECT id FROM applications WHERE id = $1 FOR UPDATE", [applicationId]),
      connection.query(statement, values),
    ]);
    inserted = rows[0] ?? null;
  } else {
    inserted = await queryOne<QueueJob>(statement, values);
  }
  if (inserted) return { job: publicJob(inserted), duplicate: false };
  const existing = await queryOne<QueueJob>(
    `SELECT * FROM browser_worker_queue_jobs WHERE requested_by = $1 AND idempotency_key = $2`, [actor, idempotency],
  );
  if (existing) {
    if (existing.application_id !== applicationId || (requestedWorker && existing.worker_id !== requestedWorker)) {
      throw new BrowserWorkerQueueError(409, "Idempotency-Key is already bound to a different request");
    }
    return { job: publicJob(existing), duplicate: true };
  }
  const registered = await queryOne<{ count: number }>(
    `SELECT count(*)::integer AS count FROM browser_worker_queue_workers
     WHERE revoked_at IS NULL AND ($1::uuid IS NULL OR id = $1)`, [requestedWorker],
  );
  if (registered?.count !== 1) throw new BrowserWorkerQueueError(409, "Register or select exactly one active browser worker");
  throw new BrowserWorkerQueueError(409, "Application already queued or missing a ready stage, approved review, active candidate, or approved archived PDF");
}

export function workerHash(request: Request) {
  const bearer = request.headers.get("authorization") ?? "";
  if (!/^Bearer tbwq_[a-f0-9]{64}$/.test(bearer)) throw new BrowserWorkerQueueError(401, "Valid registered worker credential required");
  return sha(bearer.slice(7));
}

export function leaseHash(request: Request) {
  const lease = request.headers.get("x-browser-worker-lease") ?? "";
  if (!/^tblq_[a-f0-9]{64}$/.test(lease)) throw new BrowserWorkerQueueError(409, "Valid worker lease required");
  return sha(lease);
}

function registeredProfiles(input: unknown) {
  const { profiles } = queueObject(input, ["visualRecoverySupport", "visualRecoveryMode", "portalAccessSupport", "genericPreparationSupport", "reviewedGenericPreparationSupport", "profiles", "maxConcurrentJobs", "browserSubmissionOrigins", "atsPreparationOrigins", "atsPreparationOnly", "portalPlaybookSupport", "applicationRouteSupport"]);
  if (!Array.isArray(profiles) || profiles.length === 0 || profiles.length > 100) {
    throw new BrowserWorkerQueueError(400, "Supply between 1 and 100 registered candidate profiles");
  }
  const seen = new Set<string>();
  return profiles.map(entry => {
    const body = queueObject(entry, ["candidateId", "profileRef", "profileVersion", "busy"]);
    if (body.busy !== undefined && typeof body.busy !== "boolean") throw new BrowserWorkerQueueError(400, "Invalid profile availability");
    const candidateId = queueUuid(body.candidateId, "candidate ID");
    const { profileRef, profileVersion } = body;
    if (profileRef !== candidateId || typeof profileVersion !== "string" || !REFERENCE.test(profileVersion) || seen.has(candidateId)) {
      throw new BrowserWorkerQueueError(400, "Invalid or duplicate candidate profile");
    }
    seen.add(candidateId);
    return { candidateId, profileVersion, busy: body.busy === true };
  });
}

function requestedWorkerConcurrency(input: unknown): number | null {
  const value = input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>).maxConcurrentJobs : undefined;
  if (value === undefined) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 5) {
    throw new BrowserWorkerQueueError(400, "Worker concurrency must be an integer from 1 to 5");
  }
  return value;
}

// Presence is independent of pickup. In particular a check-in while paused must
// never run availability scheduling, claim a lease or change a ticket's pickup time.
export async function checkInBrowserWorker(request: Request, input: unknown) {
  if (!isAiApplyQueueEnabled()) throw new BrowserWorkerQueueError(404, "AI Apply Queue is disabled");
  const credential = workerHash(request);
  const { label, profiles } = queueObject(input, ["label", "profiles", "applicationRouteSupport"]);
  const candidateIds = registeredProfiles({ profiles }).map(profile => profile.candidateId).sort();
  const routesEnabled = jobApplicationRoutesEnabled();
  const routeSupport = routesEnabled && applicationRouteSupport(input);
  const worker = await queryOne<{ id: string }>(
    `UPDATE browser_worker_queue_workers
        SET last_seen_at = now(), advertised_candidate_ids = $2::uuid[]
          ${routesEnabled ? ",application_route_support=$4::boolean" : ""}
      WHERE credential_hash = $1 AND revoked_at IS NULL AND label = $3
      RETURNING id`,
    routesEnabled ? [credential, candidateIds, workerLabel(label), routeSupport] : [credential, candidateIds, workerLabel(label)],
  );
  if (!worker) throw new BrowserWorkerQueueError(401, "Worker registration did not match");
}

function refreshWaitingAnswersSql(heartbeat: boolean) {
  // The worker advertises its schedule at startup. During a long scoped
  // batch, a later answer restart can spend its whole pickup window behind
  // another lease. Only roll a still-live, never-started restart forward
  // while that PC actually polls with the same profile, posting and PDF.
  // eligible already enforces the exact scope, enrollment, portal and expiry.
  return `, waiting_answers AS MATERIALIZED (
       SELECT q.id FROM eligible e JOIN browser_worker_queue_jobs q ON q.id=e.id
       JOIN worker w ON w.id=q.worker_id
       JOIN ${heartbeat ? "profiles" : "reported_profiles"} p ON p."candidateId"=q.candidate_id
       JOIN browser_worker_queue_jobs answered ON ${answerResumeJoin}
       WHERE q.status='queued' AND q.attempt=0 AND q.started_at IS NULL AND NOT q.parked_resume_pending
         AND q.lease_token_hash IS NULL AND q.lease_expires_at IS NULL AND q.result IS NULL
         AND q.created_at>now()-interval '45 minutes'
         AND COALESCE(q.pickup_after,q.created_at)<=now()-interval '5 minutes'
         AND answered.worker_id=q.worker_id AND answered.profile_version=p."profileVersion"
         AND answered.job_url=q.job_url AND answered.job_version=q.job_version
         AND answered.resume_version_id=q.resume_version_id AND answered.resume_revision=q.resume_revision
         AND answered.export_id=q.export_id AND answered.content_sha256=q.content_sha256
         AND ${labProfileEnabled("w","q.candidate_id")}
         AND NOT EXISTS (SELECT FROM browser_worker_queue_handoffs h WHERE h.application_id=q.application_id)
         AND NOT EXISTS (SELECT FROM browser_worker_submission_attempts t WHERE t.application_id=q.application_id)
         AND NOT EXISTS (SELECT FROM browser_worker_queue_jobs newer WHERE newer.application_id=q.application_id
           AND (newer.created_at,newer.id)>(q.created_at,q.id))
         ${heartbeat ? "AND p.busy" : "AND NOT EXISTS (SELECT FROM candidate picked WHERE picked.id=q.id)"}
         AND (p.busy OR (SELECT count(*)>=w.max_ai_apply_concurrent_jobs OR bool_or(active.candidate_id=q.candidate_id)
           FROM browser_worker_queue_jobs active WHERE active.worker_id=w.id AND active.queue_lane='ai_apply'
             AND active.status='leased' AND active.lease_expires_at>now()))
       FOR UPDATE OF q SKIP LOCKED
     ), refreshed_answers AS (
       UPDATE browser_worker_queue_jobs q SET pickup_after=now() FROM waiting_answers waiting
       WHERE q.id=waiting.id AND q.status='queued' AND q.attempt=0
     )`;
}

export async function updateBrowserWorkerAvailability(request: Request, input: unknown) {
  await assertPortalPlaybookSchemaReady();
  if (!isAiApplyQueueEnabled()) throw new BrowserWorkerQueueError(404, "AI Apply Queue is disabled");
  const credential = workerHash(request);
  const scope = preparationScope(request,input);
  await refreshAutomationSnapshot();
  const maxConcurrentJobs = requestedWorkerConcurrency(input);
  const { profiles, timeZone, acceptingClaims, nextOpenAt } = queueObject(input,
    ["profiles", "maxConcurrentJobs", "timeZone", "acceptingClaims", "nextOpenAt", "browserSubmissionOrigins", "atsPreparationOrigins", "atsPreparationOnly", "portalPlaybookSupport", "applicationRouteSupport", "reviewedGenericPreparationSupport"]);
  portalPlaybookSupport(input);
  const bindings = registeredProfiles({ profiles });
  const candidateIds = bindings.map(profile => profile.candidateId).sort();
  const origins = registeredBrowserOrigins(input);
  const atsOrigins = registeredAtsPreparationOrigins(input);
  const atsOnly = isAtsPreparationOnly(input);
  const supportsPortalPlaybooks = portalPlaybookSupport(input);
  const supportsApplicationRoutes = jobApplicationRoutesEnabled() && applicationRouteSupport(input);
  const mixedGenericSupport = reviewedGenericSupport(input,atsOnly,supportsPortalPlaybooks,supportsApplicationRoutes);
  const browserEnabled = configuredEmployerPolicies().length > 0 || linkedInBrowserEnabled();
  const atsEnabled = configuredAtsPreparationPolicies().length > 0;
  if (typeof timeZone !== "string" || !timeZone.length || timeZone.length > 100 || typeof acceptingClaims !== "boolean") {
    throw new BrowserWorkerQueueError(400, "Invalid worker availability");
  }
  try { new Intl.DateTimeFormat("en", { timeZone }); }
  catch { throw new BrowserWorkerQueueError(400, "Invalid worker time zone"); }
  const opens = typeof nextOpenAt === "string" ? Date.parse(nextOpenAt) : NaN;
  const now = Date.now();
  if (acceptingClaims ? nextOpenAt !== null : (!Number.isFinite(opens) || new Date(opens).toISOString() !== nextOpenAt ||
      opens % 60_000 !== 0 || opens <= now - 60_000 || opens > now + 15 * 86_400_000)) {
    throw new BrowserWorkerQueueError(400, "Invalid next opening time");
  }
  const updateValues: unknown[] = [credential,candidateIds,timeZone,nextOpenAt,maxConcurrentJobs];
  const browserOriginsClause = browserEnabled
    ? (updateValues.push(origins), `,browser_submission_origins=$${updateValues.length}::text[]`) : "";
  const atsOriginsClause = atsEnabled
    ? (updateValues.push(atsOrigins), `,ats_preparation_origins=$${updateValues.length}::text[]`) : "";
  const portalSupportClause = portalPlaybooksEnabled() ?
    (updateValues.push(supportsPortalPlaybooks), `,portal_playbook_support=$${updateValues.length}::boolean`) : "";
  const routeSupportClause = jobApplicationRoutesEnabled()
    ? (updateValues.push(supportsApplicationRoutes), `,application_route_support=$${updateValues.length}::boolean`) : "";
  const mixedSupportClause = reviewedGenericPreparationEnabled()
    ? (updateValues.push(mixedGenericSupport ? 1 : 0), `,lab_controls=jsonb_set(COALESCE(lab_controls,'{}'::jsonb),
        '{reviewedGenericPreparationSupport}',to_jsonb($${updateValues.length}::integer))`) : "";
  const connection = sql();
  // An explicitly busy answer-only heartbeat has no pickup, discovery or
  // answer-recovery path. Do not let it reschedule the ordinary batch.
  const busyHeartbeat = scope && atsOnly && answerResumeOnly(request) && acceptingClaims && bindings.every(p => p.busy);
  const hold = busyHeartbeat && atsEnabled && !await isAiApplyPaused() ? connection.query(`WITH worker AS MATERIALIZED (
       SELECT id, ${labCapacity} AS max_ai_apply_concurrent_jobs,
         to_jsonb(browser_worker_queue_workers)->'lab_controls' AS lab_controls,
         COALESCE((to_jsonb(browser_worker_queue_workers)->>'application_route_support')::boolean,false) AS application_route_support
       FROM browser_worker_queue_workers WHERE credential_hash=$1 AND revoked_at IS NULL
     ), profiles AS (
       SELECT * FROM jsonb_to_recordset($2::jsonb) AS p("candidateId" uuid,"profileVersion" text,busy boolean)
     ), eligible AS MATERIALIZED (
       SELECT q.id FROM browser_worker_queue_jobs q JOIN worker w ON w.id=q.worker_id
       JOIN profiles p ON p."candidateId"=q.candidate_id ${BOUND_JOINS}
       WHERE q.status='queued' AND q.queue_lane='ai_apply' AND q.application_id=ANY($3::uuid[])
         AND (q.profile_version IS NULL OR q.profile_version=p."profileVersion") AND ${browserQueueBoundSql()}
         AND ${aiApplyQueueEnrollmentSql("q")} AND q.browser_policy->>'kind'='ats_preparation'
         AND ${preparationCapabilitySql("q.browser_policy")}=ANY($4::text[]) AND ${currentBrowserPolicySql("$5")}
         ${jobApplicationRoutesEnabled() ? `AND (q.application_route_id IS NULL OR
           (w.application_route_support IS TRUE AND ${applicationRoutePinCurrentSql("q","j")}))` : ""}
         AND COALESCE(q.pickup_after,q.created_at)>now()-interval '15 minutes'
     )${refreshWaitingAnswersSql(true)} SELECT 1`,
  [credential, JSON.stringify(bindings), scope, atsOrigins, JSON.stringify(configuredBrowserRoutePolicies())]) : null;
  const [workers] = await connection.transaction([
    connection.query(`UPDATE browser_worker_queue_workers SET last_seen_at=now(),
      advertised_candidate_ids=$2::uuid[], schedule_time_zone=$3, next_claim_at=$4::timestamptz,
      max_ai_apply_concurrent_jobs=COALESCE($5::integer,max_ai_apply_concurrent_jobs)
      ${browserOriginsClause}${atsOriginsClause}
      ${portalSupportClause}${routeSupportClause}${mixedSupportClause} WHERE credential_hash=$1 AND revoked_at IS NULL RETURNING id`, updateValues),
    // New enqueues lock this same worker. A second statement sees any enqueue
    // committed before the worker lock was acquired, including on concurrent handoff.
    busyHeartbeat ? (hold ?? connection.query("SELECT 1")) : connection.query(`UPDATE browser_worker_queue_jobs q SET pickup_after=COALESCE($3::timestamptz,now())
      FROM browser_worker_queue_workers w WHERE q.worker_id=w.id AND w.credential_hash=$1 AND w.revoked_at IS NULL
        AND q.candidate_id=ANY($2::uuid[]) AND q.queue_lane='ai_apply' AND q.status='queued' AND ${aiApplyQueueEnrollmentSql("q")}
        ${scope ? "AND q.application_id=ANY($5::uuid[])" : ""}
        ${answerResumeOnly(request) ? `AND EXISTS (SELECT FROM browser_worker_queue_jobs answered WHERE ${answerResumeJoin})` : ""}
        ${atsOnly ? `AND q.browser_policy->>'kind'='ats_preparation' AND ${preparationCapabilitySql("q.browser_policy")}=ANY($4::text[])` : ""}
        AND COALESCE(q.pickup_after,q.created_at)>now()-interval '15 minutes'
        AND q.pickup_after IS DISTINCT FROM COALESCE($3::timestamptz,now())`, [credential,candidateIds,nextOpenAt,...(atsOnly ? [atsOrigins] : []),...(scope ? [scope] : [])]),
  ]);
  if (!workers.length) throw new BrowserWorkerQueueError(401, "Worker credential is invalid or revoked");
}

export function registeredBrowserOrigins(input: unknown): string[] {
  const origins = (input as { browserSubmissionOrigins?: unknown }).browserSubmissionOrigins ?? [];
  if (!Array.isArray(origins) || origins.length > 64 || origins.some(o => o !== LINKEDIN_ORIGIN && !employerBrowserOrigin(o)) || new Set(origins).size !== origins.length) {
    throw new BrowserWorkerQueueError(400, "Invalid browser submission origins");
  }
  return origins as string[];
}

/** Explicit per-poll isolation; origins alone retain legacy mixed/manual behavior. */
export function isAtsPreparationOnly(input: unknown): boolean {
  const value = (input as { atsPreparationOnly?: unknown } | null)?.atsPreparationOnly;
  if (value !== undefined && typeof value !== "boolean") {
    throw new BrowserWorkerQueueError(400, "ATS preparation only must be a boolean");
  }
  return value === true;
}

export const PREPARATION_SCOPE_HEADER = "X-TalentOS-Preparation-Scope";
// A single, versioned value keeps older servers fail-closed: the prefix cannot parse as a UUID.
const ANSWER_SCOPE_PREFIX = "answers:";
export function answerResumeOnly(request: Request) {
  return request.headers.get(PREPARATION_SCOPE_HEADER)?.startsWith(ANSWER_SCOPE_PREFIX) === true;
}
const answerResumeJoin = answerResumeJoinSql("q");
const REVIEW_RECOVERY_PREFIX = "ai:review-recovery:";
const MANUAL_REVIEW_RECOVERY_PREFIX = "ai:manual:review-recovery:";
const REVIEW_UNVERIFIED_PREFIX = "ai:review-unverified:";
const reviewRecoveryMarker = `(q.idempotency_key LIKE '${REVIEW_RECOVERY_PREFIX}%' OR q.idempotency_key LIKE '${MANUAL_REVIEW_RECOVERY_PREFIX}%')`;
// A scoped follow-up poll may only pick up a successor of an authentic Review
// receipt on this same PC and exact candidate, profile, posting and document.
const reviewRecoveryJoin = `reviewed.id=CASE
    WHEN q.idempotency_key ~ '^ai:(manual:)?review-recovery:[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
      THEN right(q.idempotency_key,36)::uuid END
    AND q.queue_lane='ai_apply' AND reviewed.queue_lane='ai_apply'
    AND (q.idempotency_key NOT LIKE '${MANUAL_REVIEW_RECOVERY_PREFIX}%' OR reviewed.idempotency_key LIKE 'ai:manual:%')
    AND reviewed.status='prepared' AND reviewed.result @> '{"status":"prepared","reason":"final_review_ready","manualReview":true}'::jsonb
    AND reviewed.worker_id=q.worker_id AND reviewed.requested_by=q.requested_by
    AND reviewed.application_id=q.application_id AND reviewed.candidate_id=q.candidate_id AND reviewed.job_id=q.job_id
    AND reviewed.profile_version=q.profile_version AND reviewed.job_url=q.job_url AND reviewed.job_version=q.job_version
    AND reviewed.browser_policy=q.browser_policy AND reviewed.resume_revision=q.resume_revision
    AND reviewed.export_id=q.export_id AND reviewed.resume_version_id=q.resume_version_id
    AND reviewed.content_sha256=q.content_sha256 AND reviewed.byte_length=q.byte_length
    AND to_jsonb(reviewed)->>'application_route_id' IS NOT DISTINCT FROM to_jsonb(q)->>'application_route_id'
    AND to_jsonb(reviewed)->>'application_route_version' IS NOT DISTINCT FROM to_jsonb(q)->>'application_route_version'
    AND to_jsonb(reviewed)->>'application_route_posting_key' IS NOT DISTINCT FROM to_jsonb(q)->>'application_route_posting_key'
    AND to_jsonb(reviewed)->>'portal_playbook_id' IS NOT DISTINCT FROM to_jsonb(q)->>'portal_playbook_id'
    AND to_jsonb(reviewed)->>'portal_playbook_version' IS NOT DISTINCT FROM to_jsonb(q)->>'portal_playbook_version'
    AND to_jsonb(reviewed)->>'portal_access_id' IS NULL AND to_jsonb(q)->>'portal_access_id' IS NULL
    AND to_jsonb(reviewed)->>'ai_answer_evidence' IS NULL AND to_jsonb(q)->>'ai_answer_evidence' IS NULL`;
const reviewStillOwned = `a.applied_at IS NULL AND a.ae_applied_at IS NULL
    AND COALESCE(a.ae_reviewed_at,'-infinity'::timestamptz)<=reviewed.completed_at
    AND COALESCE((to_jsonb(a)->>'updated_at')::timestamptz,'-infinity'::timestamptz)<=reviewed.completed_at
    AND NOT (${aiApplyManualTakeoverSql("a")})
    AND NOT EXISTS (SELECT FROM browser_worker_submission_attempts t WHERE t.application_id=a.id)
    AND NOT EXISTS (SELECT FROM browser_worker_queue_handoffs h WHERE h.application_id=a.id AND h.created_at>reviewed.completed_at)
    AND NOT EXISTS (SELECT FROM browser_worker_queue_routing_events e WHERE e.application_id=a.id AND e.created_at>reviewed.completed_at
      AND e.reason IN ('staff_reset','manual_takeover','approved_pdf_restored_hold'))`;
const reviewRecoveryStillOwnedSql = () => `(NOT (${reviewRecoveryMarker}) OR (${requirePortalAccess() ? "FALSE" : "TRUE"} AND EXISTS (SELECT FROM browser_worker_queue_jobs reviewed
  WHERE ${reviewRecoveryJoin} AND ${reviewStillOwned} AND NOT EXISTS (SELECT FROM browser_worker_queue_jobs newer
    WHERE newer.application_id=q.application_id AND (newer.created_at,newer.id)>(q.created_at,q.id)))))`;
// This header may only subtract from an authenticated PC's existing scope.
// Missing preserves normal polling. Malformed or empty never means "all".
export function preparationScope(request: Request, input: unknown): string[] | null {
  const raw = request.headers.get(PREPARATION_SCOPE_HEADER);
  if (raw === null) return null;
  const value = answerResumeOnly(request) ? raw.slice(ANSWER_SCOPE_PREFIX.length) : raw;
  const ids = value.length <= 3699 ? value.split(",") : [];
  if (!isAtsPreparationOnly(input) || !ids.length || ids.length > 100 || new Set(ids).size !== ids.length ||
      ids.some(id => id.length !== 36 || !UUID.test(id) || id !== id.toLowerCase())) {
    throw new BrowserWorkerQueueError(400,"Invalid preparation application scope");
  }
  return ids;
}

function reviewedGenericSupport(input:unknown,atsOnly:boolean,playbooks:boolean,routes:boolean) {
  const value=(input as {reviewedGenericPreparationSupport?:unknown} | null)?.reviewedGenericPreparationSupport;
  if (value!==undefined && (value!==1 || !atsOnly || !playbooks || !routes))
    throw new BrowserWorkerQueueError(400,"Reviewed generic preparation requires canonical preparation-only playbooks");
  return value===1;
}

function portalPlaybookSupport(input: unknown): boolean {
  const value = (input as { portalPlaybookSupport?: unknown } | null)?.portalPlaybookSupport;
  if (value !== undefined && value !== 1) throw new BrowserWorkerQueueError(400, "Unsupported portal playbook protocol");
  return value === 1;
}

function applicationRouteSupport(input: unknown): boolean {
  const value = (input as { applicationRouteSupport?: unknown } | null)?.applicationRouteSupport;
  if (value !== undefined && value !== 1) throw new BrowserWorkerQueueError(400, "Unsupported application route protocol");
  return value === 1;
}

export function registeredAtsPreparationOrigins(input: unknown): string[] {
  const origins = (input as { atsPreparationOrigins?: unknown }).atsPreparationOrigins ?? [];
  const allowed = new Set(configuredAtsPreparationPolicies().map(site => site.origin));
  const atsOnly = isAtsPreparationOnly(input);
  if (atsOnly && publicPreparationEnabled()) allowed.add(PUBLIC_PREPARATION);
  if (!Array.isArray(origins) || (atsOnly && origins.length === 0) || origins.length > 64 || origins.some(o => typeof o !== "string" || !allowed.has(o)) ||
      new Set(origins).size !== origins.length) {
    throw new BrowserWorkerQueueError(400, "Invalid ATS preparation origins");
  }
  return origins as string[];
}

// A reviewed retry must retain both independent approvals, including when
// an operator withdraws the supporting capture after the worker picked it up.
const caseReleaseProof = `EXISTS(
  SELECT FROM portal_profiles t JOIN portal_playbook_versions b ON b.profile_id=t.id
    AND t.active_playbook_version=b.version JOIN portal_step_fingerprint_captures cap ON cap.id=b.capture_id
    WHERE q.portal_profile_id=t.id AND q.portal_profile_key=t.profile_key AND q.portal_playbook_id=b.id
      AND q.portal_playbook_version=b.version AND b.status='approved' AND t.status='approved'
      AND b.approved_by<>b.created_by AND b.account_policy='human_only'
      AND b.behaviors=ARRAY[(q.browser_policy->>'portal')||'_apply_v1']
      AND cap.source='synthetic_sandbox' AND cap.status='approved' AND cap.reviewed_by<>cap.submitted_by
      AND cap.origin=t.origin AND cap.route_prefix=t.route_prefix AND cap.step_form_fingerprints=b.step_form_fingerprints)`;

export type ClaimPhase = "claim_preflight" | "claim_transaction" | "claim_connect" | "claim_statements" | "claim_commit" | "claim_rolled_back" | "answer_recovery" | "lease_response";
export async function claimBrowserQueueJob(request: Request, input: unknown, recoverAnswers?: () => Promise<boolean>,
  onPhase?: (phase: ClaimPhase) => void) {
  onPhase?.("claim_preflight");
  await assertPortalPlaybookSchemaReady();
  // Prime the control snapshot so synchronous gates (ATS preparation, pilot
  // enrollment) read fresh state; a missing table reads as off / not paused.
  await refreshAutomationSnapshot();
  // Pause stops new AI Apply claims only; other lanes and already-leased work are untouched.
  const aiPaused = await isAiApplyPaused();
  const credential = workerHash(request);
  const scope = preparationScope(request,input);
  const maxConcurrentJobs = requestedWorkerConcurrency(input);
  const profiles = registeredProfiles(input);
  const origins = registeredBrowserOrigins(input);
  const atsOrigins = registeredAtsPreparationOrigins(input);
  const atsOnly = isAtsPreparationOnly(input);
  const supportsPortalPlaybooks = portalPlaybookSupport(input);
  const supportsApplicationRoutes = jobApplicationRoutesEnabled() && applicationRouteSupport(input);
  const mixedGenericSupport = reviewedGenericSupport(input,atsOnly,supportsPortalPlaybooks,supportsApplicationRoutes);
  const access = (input as { portalAccessSupport?:unknown }).portalAccessSupport;
  if (access !== undefined && (access !== 1 || !atsOnly || !supportsApplicationRoutes)) {
    throw new BrowserWorkerQueueError(400,"Portal access requires canonical preparation-only support");
  }
  const generic=(input as {genericPreparationSupport?:unknown}).genericPreparationSupport;
  if (generic!==undefined && (generic!==1 || access!==1 || !supportsPortalPlaybooks))
    throw new BrowserWorkerQueueError(400,"Generic preparation requires scoped access and playbooks");
  const releasePickup = caseReleaseEnabled() && isAiApplyQueueEnabled() && access===1 && supportsPortalPlaybooks &&
    supportsApplicationRoutes && maxConcurrentJobs===1 && !aiPaused;
  const caseGate = `((q.idempotency_key LIKE 'ai:visual-case-v1:%') IS NOT TRUE${releasePickup ? ` OR
    (e.id IS NOT NULL AND q.profile_version=p."profileVersion" AND q.portal_playbook_required AND ${caseReleaseProof})` : ""})`;
  const accessGate = permissionClaimSql(access === 1,generic===1,mixedGenericSupport);
  const sites = configuredBrowserRoutePolicies();
  const browserEnabled = sites.length > 0 || linkedInBrowserEnabled();
  const submitEnabled = configuredEmployerPolicies().length > 0 || linkedInBrowserEnabled();
  const atsEnabled = configuredAtsPreparationPolicies().length > 0;
  const browserOrigins = submitEnabled ? origins : [];
  const leaseToken = `tblq_${randomBytes(32).toString("hex")}`;
  const stale = expiredResult("application_no_longer_ready");
  const exhausted = expiredResult("worker_lease_exhausted");
  const missingProfile = expiredResult("registered_profile_unavailable");
  const aiQueue = isAiApplyQueueEnabled();
  const handoffEnabled = process.env.AI_APPLY_LINKEDIN_EMPLOYER_HANDOFF === "lab1-reviewed-v1" &&
    aiQueue && !aiPaused && atsOnly && !origins.length && atsOrigins.includes(LINKEDIN_ORIGIN) &&
    (!jobApplicationRoutesEnabled() || verifiedExternalRoutesOnly());
  const employerWorker = handoffEnabled ? `, 'reviewed_employer_worker', ${reviewedLabWorkerSql}` : "";
  const routeSupportParam = jobApplicationRoutesEnabled() ? `$${10 + (browserEnabled ? 3 : 0)}` : "";
  const ticketFilter = scope ? `AND q.application_id=ANY($${10 + (browserEnabled ? 3 : 0) + (routeSupportParam ? 1 : 0)}::uuid[])` : "";
  const routeClaimGate = jobApplicationRoutesEnabled()
    ? `AND (q.application_route_id IS NULL OR (w.application_route_support IS TRUE AND ${applicationRoutePinCurrentSql("q","j")}))` : "";
  const applicationRouteJson = jobApplicationRoutesEnabled() ? `(SELECT jsonb_build_object(
      'routeId',ar.id,'routeVersion',ar.route_version,'postingKey',ar.posting_key,'postingUrl',ar.source_url,
      'destinationUrl',changed.application_route_destination_url,'routeKind',ar.route_kind)
    FROM job_application_routes ar WHERE ar.id=changed.application_route_id AND ar.route_version=changed.application_route_version
      AND ar.posting_key=changed.application_route_posting_key AND ar.destination_status='verified')` : "NULL::jsonb";
  // Lock the worker in a separate statement. At READ COMMITTED, the following
  // claim statement then receives a fresh snapshot after any competing claim
  // finishes, so both the lease count and candidate exclusion are current.
  const answersOnly = answerResumeOnly(request);
  // Expired leases and timed-out pickups deliberately have no eligible row.
  // Verify their original answer restart independently, but leave e null so
  // the terminal result below is recorded without issuing another lease.
  const answerCandidate = answersOnly ? `(e.id IS NOT NULL OR (
    p."profileVersion" IS NOT NULL AND (q.profile_version IS NULL OR q.profile_version=p."profileVersion")
    AND ((q.status='leased' AND q.lease_expires_at<=now())
      OR (q.status='queued' AND COALESCE(q.pickup_after,q.created_at)<=now()-interval '15 minutes'))))`
    : "e.id IS NOT NULL";
  const waitingAnswers = scope && atsOnly && aiQueue && !aiPaused ? refreshWaitingAnswersSql(false) : "";
  const claimStatement = (checkAnswers: boolean) =>
    `WITH worker AS MATERIALIZED (
       SELECT id, ${labCapacity} AS max_ai_apply_concurrent_jobs,
         to_jsonb(browser_worker_queue_workers)->'lab_controls' AS lab_controls,
         COALESCE((to_jsonb(browser_worker_queue_workers)->>'application_route_support')::boolean,false) AS application_route_support
       FROM browser_worker_queue_workers
       WHERE credential_hash = $1 AND revoked_at IS NULL
     ), reported_profiles AS (
       SELECT * FROM jsonb_to_recordset($2::jsonb) AS p("candidateId" uuid, "profileVersion" text, busy boolean)
     )${aiQueue ? `, advertised AS (
       UPDATE browser_worker_queue_workers w
       SET ${submitEnabled ? "browser_submission_origins=$10::text[]," : ""}
         ${atsEnabled ? "ats_preparation_origins=$12::text[]," : ""}
         ${jobApplicationRoutesEnabled() ? `application_route_support=${routeSupportParam}::boolean,` : ""}
         advertised_candidate_ids = ARRAY(SELECT "candidateId" FROM reported_profiles ORDER BY "candidateId"), last_seen_at=now()
       FROM worker WHERE w.id = worker.id AND (w.advertised_candidate_ids IS DISTINCT FROM
         ARRAY(SELECT "candidateId" FROM reported_profiles ORDER BY "candidateId") ${submitEnabled ? 'OR w.browser_submission_origins IS DISTINCT FROM $10::text[]' : ''}
         ${atsEnabled ? 'OR w.ats_preparation_origins IS DISTINCT FROM $12::text[]' : ''}
         ${jobApplicationRoutesEnabled() ? `OR w.application_route_support IS DISTINCT FROM ${routeSupportParam}::boolean` : ""}
         OR w.last_seen_at IS NULL OR w.last_seen_at<now()-interval '1 minute')
     )` : ""}, eligible AS MATERIALIZED (
       SELECT q.id, p."profileVersion", c.name AS candidate_name, j.title AS job_title,
         CASE WHEN (to_jsonb(a)->>'app_number')::bigint BETWEEN 1 AND 2147483647
           THEN (to_jsonb(a)->>'app_number')::integer
         END AS application_number
       FROM browser_worker_queue_jobs q JOIN worker w ON w.id = q.worker_id
       JOIN reported_profiles p ON p."candidateId" = q.candidate_id ${BOUND_JOINS}
       WHERE q.status IN ('queued','leased') AND (q.profile_version IS NULL OR q.profile_version = p."profileVersion") AND ${browserQueueBoundSql()}
         ${aiQueue ? `AND ${reviewRecoveryStillOwnedSql()}` : ""}
         ${ticketFilter}
         AND (to_jsonb(q)->>'queue_lane' IS DISTINCT FROM 'ai_apply' OR ${aiPaused ? "q.status = 'leased'" : aiApplyQueueEnrollmentSql("q")})
         ${atsOnly ? `AND q.queue_lane='ai_apply' AND q.browser_policy->>'kind'='ats_preparation' AND ${preparationCapabilitySql("q.browser_policy")}=ANY($12::text[])` : ""}
         ${routeClaimGate}
         ${browserEnabled ? `AND (q.browser_policy IS NULL OR ${currentBrowserPolicySql("$11")})` : "AND to_jsonb(q)->>'browser_policy' IS NULL"}
         ${aiQueue ? "AND (q.queue_lane <> 'ai_apply' OR (q.status <> 'leased' AND COALESCE(q.pickup_after,q.created_at)>now()-interval '15 minutes'))" : ""}
     ), candidate AS (
       SELECT q.id,e."profileVersion",p."profileVersion" AS reported_version,
         ${checkAnswers ? "q.queue_lane='ai_apply' AND q.status='queued' AND e.id IS NOT NULL AND answered.id IS NULL AND reviewed.id IS NULL AND NOT q.parked_resume_pending AS ordinary," : ""}
         ${aiQueue ? "reviewed.id AS review_recovery_from," : "NULL::uuid AS review_recovery_from,"}
         q.parked_resume_pending AS resumed_from_park FROM browser_worker_queue_jobs q
       JOIN worker w ON w.id = q.worker_id JOIN jobs j ON j.id=q.job_id LEFT JOIN reported_profiles p ON p."candidateId" = q.candidate_id
       LEFT JOIN eligible e ON e.id = q.id
       ${aiQueue ? `LEFT JOIN browser_worker_queue_jobs answered ON ${answerCandidate} AND ${answerResumeJoin}` : ""}
       ${aiQueue ? `LEFT JOIN browser_worker_queue_jobs reviewed ON ${answerCandidate} AND ${reviewRecoveryJoin}` : ""}
       WHERE p.busy IS NOT TRUE AND (q.queue_lane IS DISTINCT FROM 'ai_apply' OR ${labProfileEnabled("w","q.candidate_id")})
          AND (q.queue_lane IS DISTINCT FROM 'ai_apply' OR EXISTS (SELECT FROM browser_worker_queue_workers assigned
            WHERE assigned.id=q.worker_id AND assigned.credential_hash=$1 AND ${rosterLabSql("assigned","q.candidate_id")}))
          AND (q.queue_lane IS DISTINCT FROM 'ai_apply' OR NOT (
            ${rosterCandidateSql("q.candidate_id")} OR EXISTS (SELECT FROM browser_worker_queue_routing_events returned
              WHERE returned.application_id=q.application_id AND returned.idempotency_key LIKE 'muse-stuck:%'
                AND q.idempotency_key='reset-pickup:'||returned.id::text))
            OR (${enabledLabCount("q.candidate_id")}=1 AND NOT ${recheckDuplicateSql("q.candidate_id","q.application_id","q.job_id")}))
          ${ticketFilter}
          ${answersOnly ? (aiQueue ? "AND (answered.id IS NOT NULL OR reviewed.id IS NOT NULL)" : "AND FALSE") : ""}
          AND ((q.queue_lane='ai_apply'
              AND ${aiLeaseCapacitySql("q.candidate_id")})
            OR (q.queue_lane IS DISTINCT FROM 'ai_apply' AND NOT EXISTS (
              SELECT 1 FROM browser_worker_queue_jobs leased WHERE leased.worker_id=w.id AND leased.status='leased'
                AND leased.lease_expires_at>now())))
         AND ((q.status = 'leased' AND q.lease_expires_at <= now())
          OR (q.status = 'queued' ${aiPaused ? "AND to_jsonb(q)->>'queue_lane' IS DISTINCT FROM 'ai_apply'" : ""}
            AND p."profileVersion" IS NOT NULL
            AND (to_jsonb(q)->>'browser_policy' IS NULL ${browserEnabled ? `OR (q.browser_policy->>'kind'='ats_preparation'
              AND ${preparationCapabilitySql("q.browser_policy")}=ANY($12::text[])) OR (q.browser_policy->>'kind' IS DISTINCT FROM 'ats_preparation'
              AND q.browser_policy->>'origin'=ANY($10::text[]))` : ""})
            ${aiQueue ? "AND (q.pickup_after IS NULL OR q.pickup_after<=now())" : ""} ${aiQueue ? `AND NOT ${pcCompletingAiSubmissionSql}` : ""}))
         ${atsOnly ? `AND q.queue_lane='ai_apply' AND q.browser_policy->>'kind'='ats_preparation' AND ${preparationCapabilitySql("q.browser_policy")}=ANY($12::text[])` : ""}
         ${routeClaimGate} AND ${accessGate} AND ${caseGate}
         ${aiQueue && process.env.AI_APPLY_AGENTS_ENABLED === "true" ? `AND ${postingNotHeldSql("q","j")}` : ""}
       ORDER BY (q.status = 'leased') DESC,
         (e.id IS NOT NULL) DESC,
         ${aiQueue ? "(answered.id IS NOT NULL) DESC, (reviewed.id IS NOT NULL) DESC, answered.completed_at ASC NULLS LAST, reviewed.completed_at ASC NULLS LAST," : ""}
         q.created_at, q.id
       FOR UPDATE OF q SKIP LOCKED LIMIT 1
     )${waitingAnswers}, deferred AS MATERIALIZED (
       ${checkAnswers ? `SELECT 1 FROM candidate c WHERE c.ordinary AND EXISTS (
          SELECT FROM browser_worker_queue_jobs q JOIN worker w ON w.id=q.worker_id
          JOIN reported_profiles p ON p."candidateId"=q.candidate_id
          WHERE p.busy IS NOT TRUE AND (q.queue_lane IS DISTINCT FROM 'ai_apply' OR ${labProfileEnabled("w","q.candidate_id")}) AND (${possibleAnsweredStopSql()})
            ${ticketFilter}
            ${atsOnly ? "AND q.browser_policy->>'kind'='ats_preparation' AND q.browser_policy->>'origin'=ANY($12::text[])" : ""}
       )` : "SELECT 1 WHERE false"}
     ), changed AS (
       UPDATE browser_worker_queue_jobs q SET
         ${aiQueue ? "started_at = CASE WHEN (q.attempt < 2 OR q.parked_resume_pending) AND c.\"profileVersion\" IS NOT NULL THEN COALESCE(q.started_at, now()) ELSE q.started_at END," : ""}
         status = CASE WHEN (q.attempt >= 2 AND NOT q.parked_resume_pending) OR c."profileVersion" IS NULL
            THEN 'failed' ELSE 'leased' END,
         attempt = CASE WHEN q.attempt < 2 AND c."profileVersion" IS NOT NULL
            THEN q.attempt + 1 ELSE q.attempt END,
         parked_resume_pending = false,
         profile_version = COALESCE(c."profileVersion", q.profile_version),
         lease_token_hash = CASE WHEN (q.attempt < 2 OR q.parked_resume_pending) AND c."profileVersion" IS NOT NULL THEN $3 ELSE q.lease_token_hash END,
         lease_expires_at = CASE WHEN (q.attempt < 2 OR q.parked_resume_pending) AND c."profileVersion" IS NOT NULL THEN now() + interval '5 minutes' ELSE q.lease_expires_at END,
         completed_at = CASE WHEN (q.attempt >= 2 AND NOT q.parked_resume_pending) OR c."profileVersion" IS NULL THEN now() ELSE NULL END,
         result = CASE WHEN to_jsonb(q)->>'queue_lane'='ai_apply' AND NOT (${aiApplyQueueEnrollmentSql("q")}) THEN jsonb_build_object('status','failed','reason','pilot_enrollment_paused')
           ${aiQueue ? `WHEN q.queue_lane='ai_apply' AND q.status='leased' THEN jsonb_build_object('status','failed','reason','worker_lease_expired')
           WHEN q.queue_lane='ai_apply' AND COALESCE(q.pickup_after,q.created_at)<=now()-interval '15 minutes' THEN jsonb_build_object('status','failed','reason','worker_pickup_timed_out')` : ""} WHEN q.attempt >= 2 AND NOT q.parked_resume_pending THEN $6::jsonb
           WHEN c.reported_version IS NULL OR (q.profile_version IS NOT NULL AND q.profile_version <> c.reported_version) THEN $8::jsonb
           WHEN c."profileVersion" IS NULL THEN $4::jsonb ELSE NULL END,
         result_hash = CASE WHEN to_jsonb(q)->>'queue_lane'='ai_apply' AND NOT (${aiApplyQueueEnrollmentSql("q")}) THEN '${sha(JSON.stringify(expiredResult("pilot_enrollment_paused")))}'
           ${aiQueue ? `WHEN q.queue_lane='ai_apply' AND q.status='leased' THEN '${sha(JSON.stringify(expiredResult("worker_lease_expired")))}'
           WHEN q.queue_lane='ai_apply' AND COALESCE(q.pickup_after,q.created_at)<=now()-interval '15 minutes' THEN '${sha(JSON.stringify(expiredResult("worker_pickup_timed_out")))}'` : ""} WHEN q.attempt >= 2 AND NOT q.parked_resume_pending THEN $7
           WHEN c.reported_version IS NULL OR (q.profile_version IS NOT NULL AND q.profile_version <> c.reported_version) THEN $9
           WHEN c."profileVersion" IS NULL THEN $5 ELSE NULL END
       FROM candidate c WHERE q.id = c.id AND NOT EXISTS (SELECT FROM deferred) RETURNING q.*
     ) SELECT EXISTS(SELECT 1 FROM worker) AS authorized,
       EXISTS(SELECT FROM deferred) AS deferred,
       (SELECT to_jsonb(changed) || jsonb_build_object('candidate_name', e.candidate_name, 'job_title', e.job_title,
         'application_number', e.application_number,
         'resumed_from_park', c.resumed_from_park, 'review_recovery_from', c.review_recovery_from, 'applicationRoute', ${applicationRouteJson}${employerWorker})
        FROM changed JOIN eligible e ON e.id = changed.id JOIN candidate c ON c.id=changed.id
        WHERE changed.status = 'leased') AS job`;
  const claimParams = [credential, JSON.stringify(profiles), sha(leaseToken), JSON.stringify(stale), sha(JSON.stringify(stale)),
      JSON.stringify(exhausted), sha(JSON.stringify(exhausted)), JSON.stringify(missingProfile), sha(JSON.stringify(missingProfile)),
      ...(browserEnabled ? [browserOrigins,JSON.stringify(sites),atsOrigins] : []),
      ...(jobApplicationRoutesEnabled() ? [supportsApplicationRoutes] : []), ...(scope ? [scope] : [])];
  const connection = sql();
  type PickResult = { authorized: boolean; deferred: boolean; job: ClaimWithResumeNaming | null };
  const pick = async (checkAnswers: boolean, retryRollback = true): Promise<PickResult | undefined> => {
    onPhase?.("claim_transaction");
    // Only the native PostgreSQL adapter can prove a failure happened before
    // COMMIT. Other adapters and any missing signal stay on the unknown path.
    let beforeCommit = false;
    const transaction = await connection.transaction([
      connection.query(`UPDATE browser_worker_queue_workers SET
          max_ai_apply_concurrent_jobs=COALESCE($2::integer,max_ai_apply_concurrent_jobs),last_seen_at=now()
        WHERE credential_hash=$1 AND revoked_at IS NULL RETURNING id`, [credential, maxConcurrentJobs]),
      connection.query<PickResult[]>(claimStatement(checkAnswers), claimParams),
    ], {onPgPhase(stage) {
      beforeCommit = stage === "connect" || stage === "statements";
      onPhase?.(stage === "connect" ? "claim_connect" : stage === "statements" ? "claim_statements" : "claim_commit");
    }}).catch((error: unknown) => {
      const failure = error as { code?: string; constraint?: string };
      // Retry a connection failure only before COMMIT. Never replay a lost
      // commit response or an unclassified transaction after a disconnect.
      if (beforeCommit && retryRollback &&
          ["ECONNRESET","ECONNREFUSED","EPIPE","ETIMEDOUT","08006","08001"].includes(failure?.code ?? "")) return "retry" as const;
      if (failure?.code === "40001" || failure?.code === "40P01") {
        onPhase?.("claim_rolled_back");
        if (retryRollback) return "retry" as const;
      }
      if (failure?.code === "23505" && ["browser_worker_queue_worker_ai_candidate_lease", "browser_worker_queue_worker_legacy_lease"].includes(failure.constraint ?? "")) {
        return null;
      }
      throw error;
    });
    if (transaction === "retry") return pick(checkAnswers, false);
    if (!transaction) return { authorized: true, deferred: false, job: null };
    return transaction[1]?.[0] as PickResult | undefined;
  };
  // The scoped ordinary pass may defer for a newly answered ticket on its
  // own list. Answer-only claims have no ordinary work to preempt.
  let result = await pick(Boolean(!answersOnly && recoverAnswers && aiQueue && !aiPaused));
  if (!answersOnly && result?.authorized && result.deferred && recoverAnswers) {
    // Reconnect after an offline approval. Check once, then claim normally
    // even if only some questions were answered. Never preempt a live lease.
    onPhase?.("answer_recovery");
    await recoverAnswers();
    result = await pick(false);
  }
  if (!result?.authorized) throw new BrowserWorkerQueueError(401, "Worker credential is invalid or revoked");
  const job = result.job;
  if (!job) return null;
  onPhase?.("lease_response");
  const permission = job.portal_access_id ? await portalPermission(job.application_id,"claim",job) : null;
  if ((job.portal_access_id || access === 1) && (!permission ||
      (access !== 1 && !(mixedGenericSupport && reviewedGenericPreparationEnabled() && permission.context.generic)))) {
    throw new BrowserWorkerQueueError(409,"Portal permission changed before pickup");
  }
  let portalProfile: { profileId:string; profileKey:string; playbookId:string; playbookVersion:number; origin:string;
    routePrefix:string; behaviors:string[]; stepFingerprints:string[]; accountPolicy:"human_only"|"bot_account_v1" } | undefined;
  if (portalPlaybooksEnabled() && job.queue_lane === "ai_apply" && job.browser_policy && "kind" in job.browser_policy && job.browser_policy.kind === "ats_preparation") {
    const hadPortalPin = job.portal_playbook_required === true || job.portal_profile_id != null || job.portal_profile_key != null ||
      job.portal_playbook_id != null || job.portal_playbook_version != null;
    const resolution = await resolveApprovedPortalProfile({ jobUrl:job.job_url,
      ...(hadPortalPin && job.portal_profile_key ? { expectedProfileKey:job.portal_profile_key } : {}),
      ...(hadPortalPin && job.portal_playbook_version ? { expectedPlaybookVersion:job.portal_playbook_version } : {}) });
    if (resolution.status !== "not_enrolled" || hadPortalPin) {
      let holdReason = resolution.status === "ambiguous" ? "portal_profile_ambiguous" :
        resolution.status === "not_approved" ? resolution.reasonCode :
        hadPortalPin && resolution.status === "not_enrolled" ? "portal_playbook_version_mismatch" : undefined;
      if (resolution.status === "approved") {
        if (!supportsPortalPlaybooks) holdReason = "portal_playbook_required";
        else if (job.browser_policy.portal === "public"
          ? !!permission || !permitsPublicPlaybook(resolution.profile,job.job_url,false)
          : !permitsPortalPreparation(job.browser_policy.portal,resolution.profile.behaviors,
              (generic===1 || mixedGenericSupport && reviewedGenericPreparationEnabled()) && permission?.context.generic?.playbookId===resolution.profile.playbookId)) {
          holdReason = "portal_playbook_behavior_unsupported";
        }
        else if (resolution.profile.behaviors.includes(EMBEDDED_GREENHOUSE_BEHAVIOR) && job.browser_policy.portal !== "public")
          holdReason = "portal_playbook_behavior_unsupported";
        else if (hadPortalPin && (!job.portal_playbook_required || !job.portal_profile_id || !job.portal_profile_key ||
            !job.portal_playbook_id || !job.portal_playbook_version || resolution.profile.profileId !== job.portal_profile_id ||
            resolution.profile.playbookId !== job.portal_playbook_id || resolution.profile.playbookVersion !== job.portal_playbook_version ||
            resolution.profile.profileKey !== job.portal_profile_key)) holdReason = "portal_playbook_version_mismatch";
        else {
          portalProfile = resolution.profile;
          if (!hadPortalPin) {
            const pinned = await queryOne<{id:string}>(`UPDATE browser_worker_queue_jobs SET portal_profile_id=$2::uuid,
              portal_profile_key=$3,portal_playbook_id=$4::uuid,portal_playbook_version=$5,portal_playbook_required=true
              WHERE id=$1::uuid AND status='leased' AND lease_token_hash=$6 RETURNING id`,
              [job.id,portalProfile.profileId,portalProfile.profileKey,portalProfile.playbookId,portalProfile.playbookVersion,sha(leaseToken)]);
            if (!pinned) throw new BrowserWorkerQueueError(409,"Managed portal claim could not be pinned to its approved playbook");
          }
        }
      }
      if (holdReason) {
        const held = { status:"needs_human",reason:holdReason };
        const profile = !hadPortalPin && (resolution.status === "approved" || resolution.status === "not_approved") ? resolution.profile : undefined;
        await recordPortalCaseForQueueJob({queueJobId:job.id,type:"profile_drift",reasonCode:holdReason,
          ...(profile ? {profileId:profile.profileId,profileKey:profile.profileKey,routePrefix:profile.routePrefix} :
            resolution.status === "ambiguous" ? {routePrefix:resolution.routePrefix} : {})});
        const updated = await queryOne<{application_id:string;queue_lane:string}>(`UPDATE browser_worker_queue_jobs
          SET status='needs_human',result=$3::jsonb,result_hash=$4,completed_at=now(),lease_token_hash=NULL,lease_expires_at=NULL
          WHERE id=$1::uuid AND status='leased' AND lease_token_hash=$2 RETURNING application_id,queue_lane`,
          [job.id,sha(leaseToken),JSON.stringify(held),sha(JSON.stringify(held))]);
        if (updated) {
          if (updated.queue_lane === "ai_apply") await deliverAiApplyStaffNotices({applications:[updated.application_id]});
        }
        return null;
      }
    }
  }
  if (permission?.context.generic && (!portalProfile || portalProfile.playbookId!==permission.context.generic.playbookId ||
      portalProfile.playbookVersion!==permission.context.generic.playbookVersion ||
      JSON.stringify(portalProfile.stepFingerprints)!==JSON.stringify(permission.context.generic.steps))) {
    throw new BrowserWorkerQueueError(409,"Generic playbook changed before pickup");
  }
  const candidateName = resumeNamingLabel(job.candidate_name);
  const jobTitle = resumeNamingLabel(job.job_title);
  const applicationNumber = job.application_number;
  const navigator = await getAiApplyNavigatorClaimContract({
    portal: job.browser_policy && "portal" in job.browser_policy ? job.browser_policy.portal : undefined,
    eligible: job.queue_lane === "ai_apply" && !!job.browser_policy && "kind" in job.browser_policy && job.browser_policy.kind === "ats_preparation" &&
      !!currentBrowserPolicy(job.browser_policy, job.job_url),
    paused: aiPaused,
  });
  const preparationPortal = job.browser_policy && "kind" in job.browser_policy &&
    job.browser_policy.kind === "ats_preparation" ? job.browser_policy.portal : undefined;
  const stuckSteps = atsOnly && !portalProfile && !permission && !job.resumed_from_park && !job.review_recovery_from ? await getAiApplyStuckStepContract({
    portal: preparationPortal, paused: aiPaused,
    eligible: job.queue_lane === "ai_apply" && !!currentBrowserPolicy(job.browser_policy, job.job_url),
  }) : null;
  const formUrl = atsOnly && preparationPortal && !portalProfile && !job.applicationRoute &&
    job.queue_lane === "ai_apply" && verifiedFormRoute(job.job_url, preparationPortal, atsOrigins);
  const employerHandoff = handoffEnabled && !portalProfile && !formUrl ? reviewedEmployerHandoff(job) : undefined;
  const route = reviewedLinkedInEmployers.get(job.job_url)?.accountRoute;
  const employerAccountRoute = employerHandoff?.allowDraft && route && validAccountRoute(employerHandoff.landingUrl, route)
    ? route : undefined;
  const visualRecovery=permission && portalProfile && job.applicationRoute && !aiPaused &&
    permission.context.grant.operations.includes("capture") && (input as {visualRecoverySupport?:unknown}).visualRecoverySupport===1
    ? await import("./visualRecoveryService").then(m=>m.issueVisualGrant(request,input,job.id,sha(leaseToken))) : undefined;
  const freefallShadowGrant=!aiPaused && atsOnly && !job.resumed_from_park && request.headers.get("x-talentos-freefall-shadow")==="1"
    ? await import("./freefallShadowService").then(m=>m.issueFreefallShadowGrant(request,input,job.id,leaseToken)) : null;
  const freefallRecoveryGrant=!aiPaused && atsOnly && !job.resumed_from_park && request.headers.get("x-talentos-freefall-recovery")==="1"
    ? await import("./freefallRecoveryService").then(m=>m.issueFreefallRecoveryGrant(request,input,job.id,leaseToken)) : null;
  const embeddedGreenhouseDiscoverySupport = !permission && atsOnly && supportsPortalPlaybooks && portalPlaybooksEnabled() &&
    job.queue_lane === "ai_apply" && preparationPortal === "public" && !job.applicationRoute && !formUrl &&
    embeddedGreenhousePostingAllowed(job.job_url) && (!portalProfile || portalProfile.behaviors.includes(EMBEDDED_GREENHOUSE_BEHAVIOR));
  return {
    ...navigator,
    // An older worker turns Freefall off when this object has a key it does not know.
    // Only a worker of the second contract knows Workday, which has no restart.
    ...(stuckSteps && (preparationPortal!=="workday" || request.headers.get("x-talentos-stuck-steps")==="2") && { stuckSteps: request.headers.get("x-talentos-stuck-steps")==="2" ? {...stuckSteps, remedies:[...(preparationPortal==="workday"?WORKDAY_REMEDIES:STUCK_REMEDIES)]} : stuckSteps }),
    // Only a worker that says it can send stop records is asked to.
    ...(request.headers.get("x-talentos-stop-sites")==="1" && atsOnly && job.queue_lane==="ai_apply" && preparationPortal && { stopSites: true, stopSiteDetail: true }),
    ...(visualRecovery && {visualRecovery}),
    ...(freefallShadowGrant && {freefallShadowGrant}),
    ...(freefallRecoveryGrant && {freefallRecoveryGrant}),
    ...(permission && {portalAccess:permission.context}),
    ...(employerHandoff && { employerHandoff }),
    ...(employerAccountRoute && { employerAccountRoute }),
    ...(formUrl && { preparationFormUrl: formUrl }),
    ...(preparationPortal === "public" &&
      !portalPlaybooksEnabled() && { portalCaseReporting: false }),
    ...(embeddedGreenhouseDiscoverySupport && { embeddedGreenhouseDiscoverySupport: true as const }),
    ...(preparationPortal === "public" && portalProfile && !embeddedGreenhouseDiscoverySupport &&
      { portalCaseReporting: true }),
    requestId: job.id, attempt: job.attempt, leaseToken,
    leaseExpiresAt: new Date(job.lease_expires_at).toISOString(), jobUrl: job.job_url,
    ...(job.applicationRoute ? { applicationRoute: job.applicationRoute } : {}),
    ...(job.resumed_from_park ? { resumedFromPark: true as const } : {}),
    ...(job.review_recovery_from ? { reviewRecoveryFrom: job.review_recovery_from } : {}),
    expectedDialogHeading: job.expected_dialog_heading,
    ...(job.queue_lane === "ai_apply" ? { missingQuestionChoicesVersion: 1 as const } : {}),
    ...(job.browser_policy ? { browserPolicy: job.browser_policy } : {}),
    ...(portalProfile ? { portalProfile: { profileKey:portalProfile.profileKey,playbookId:portalProfile.playbookId,
      playbookVersion:portalProfile.playbookVersion,origin:portalProfile.origin,routePrefix:portalProfile.routePrefix,
      behaviors:portalProfile.behaviors,stepFormFingerprints:portalProfile.stepFingerprints,accountPolicy:portalProfile.accountPolicy },
      playbookRequired:true as const } : {}),
    ...(candidateName && jobTitle ? { resumeNaming: { candidateName, jobTitle } } : {}),
    ...(typeof applicationNumber === "number" && Number.isSafeInteger(applicationNumber) && applicationNumber > 0 &&
      applicationNumber <= 2_147_483_647 && { applicationNumber }),
    manifest: {
      version: 1, mode: "prepare", applicationId: job.application_id, candidateId: job.candidate_id, jobId: job.job_id,
      profileRef: job.candidate_id, profileVersion: job.profile_version, jobVersion: job.job_version,
      effectiveStage: "ready_for_application",
      artifact: { exportId: job.export_id, resumeVersionId: job.resume_version_id, sha256: job.content_sha256,
        byteLength: job.byte_length, contentType: "application/pdf" },
    },
  };
}

async function getQueueLease(requestId: string, credential: string, lease: string, checkAccountWorker = false, operation?: PortalOperation) {
  await assertPortalPlaybookSchemaReady();
  // A follow-up read may hit a different Worker instance from the claim.
  // Both enrollment SQL and the pinned ATS policy read controls synchronously.
  await refreshAutomationSnapshot();
  const workerGate = checkAccountWorker && process.env.AI_APPLY_LINKEDIN_EMPLOYER_HANDOFF === "lab1-reviewed-v1"
    ? `, ${reviewedAccountWorkerSql} AS reviewed_employer_worker` : "";
  const job = await queryOne<ClaimWithResumeNaming>(
    `SELECT q.*${workerGate} FROM browser_worker_queue_jobs q
     JOIN browser_worker_queue_workers w ON w.id = q.worker_id ${BOUND_JOINS}
     WHERE q.id = $1 AND w.credential_hash = $2 AND w.revoked_at IS NULL
       AND (to_jsonb(q)->>'queue_lane' IS DISTINCT FROM 'ai_apply' OR ${aiApplyQueueEnrollmentSql("q")})
       AND q.status = 'leased' AND q.lease_token_hash = $3 AND q.lease_expires_at > now() AND ${browserQueueBoundSql()}
       ${isAiApplyQueueEnabled() ? `AND ${reviewRecoveryStillOwnedSql()}` : ""}`,
    [requestId, credential, lease],
  );
  if (!job) throw new BrowserWorkerQueueError(409, "Lease expired or the pinned application is no longer ready");
  if(job.idempotency_key?.startsWith("ai:visual-case-v1:") && (!caseReleaseEnabled() || !isAiApplyQueueEnabled() ||
    await isAiApplyPaused() || !await queryOne(`SELECT q.id FROM browser_worker_queue_jobs q WHERE q.id=$1
      AND q.status='leased' AND q.lease_token_hash=$2 AND q.lease_expires_at>now() AND ${caseReleaseProof}`,[requestId,lease]))){
    throw new BrowserWorkerQueueError(409,"Portal release paused");
  }
  const required = checkAccountWorker ? "account" : operation;
  const preparationPortal=job.browser_policy && "kind" in job.browser_policy &&
    job.browser_policy.kind==="ats_preparation" ? job.browser_policy.portal : undefined;
  const embeddedMaterialRead = preparationPortal === "public" && (required === "facts" || required === "resume") &&
    job.portal_playbook_required === true && !job.portal_access_id && !job.application_route_id &&
    embeddedGreenhousePostingAllowed(job.job_url);
  const reviewedPublicRead = preparationPortal === "public" && (required === "facts" || required === "resume") &&
    job.queue_lane === "ai_apply" && !job.portal_playbook_required && !job.portal_access_id && !job.application_route_id &&
    reviewedPublicFormPosting(job.job_url);
  if (preparationPortal === "public" && required && !embeddedMaterialRead && !reviewedPublicRead) {
    throw new BrowserWorkerQueueError(409,"Public discovery does not grant candidate access");
  }
  if (job.portal_access_id && preparationPortal==="generic" && !requirePortalAccess() &&
      (!reviewedGenericPreparationEnabled() || !await queryOne<{id:string}>(`SELECT id FROM browser_worker_queue_workers
        WHERE id=$1 AND revoked_at IS NULL AND lab_controls->>'reviewedGenericPreparationSupport'='1'`,[job.worker_id]))) {
    throw new BrowserWorkerQueueError(409,"Reviewed generic worker capability unavailable");
  }
  if (job.portal_access_id && (!required || !await portalPermission(job.application_id,required,job))) {
    throw new BrowserWorkerQueueError(409,"Portal permission unavailable for this operation");
  }
  const routePinFields = [job.application_route_id, job.application_route_version, job.application_route_destination_url,
    job.application_route_posting_key];
  if (routePinFields.some(value => value != null) && routePinFields.some(value => value == null)) {
    throw new BrowserWorkerQueueError(409, "The application route snapshot is incomplete");
  }
  if (job.application_route_id && !jobApplicationRoutesEnabled()) {
    throw new BrowserWorkerQueueError(409, "Canonical application routes are disabled; this lease cannot fall back to a legacy URL");
  }
  if (job.application_route_id && job.application_route_destination_url !== job.job_url) {
    throw new BrowserWorkerQueueError(409, "The exact application route destination changed before preparation completed");
  }
  if (job.browser_policy && !currentBrowserPolicy(job.browser_policy, job.job_url)) {
    throw new BrowserWorkerQueueError(409, "The approved browser submission route changed before preparation completed");
  }
  if (job.portal_playbook_required && !portalPlaybooksEnabled()) {
    throw new BrowserWorkerQueueError(409,"Managed portal playbooks are disabled for this active lease");
  }
  if (portalPlaybooksEnabled() && job.portal_playbook_required) {
    if (!job.portal_profile_id || !job.portal_profile_key || !job.portal_playbook_id || !job.portal_playbook_version ||
        !await isPinnedPortalPlaybookApproved({ profileId:job.portal_profile_id,profileKey:job.portal_profile_key,
          playbookId:job.portal_playbook_id,playbookVersion:job.portal_playbook_version,jobUrl:job.job_url,preparationPortal,genericAuthorized:!!job.portal_access_id && !!required,
          embeddedMaterialRead })) {
      throw new BrowserWorkerQueueError(409,"The approved portal playbook changed before preparation completed");
    }
  } else if (portalPlaybooksEnabled() && job.queue_lane === "ai_apply" && job.browser_policy && "kind" in job.browser_policy &&
      job.browser_policy.kind === "ats_preparation" && (await resolveApprovedPortalProfile({jobUrl:job.job_url})).status !== "not_enrolled") {
    throw new BrowserWorkerQueueError(409,"This saved route now requires a managed portal playbook");
  }
  return job;
}

export async function withQueueLease<T>(request: Request, value: unknown, read: (job: JobClaim) => Promise<T>, operation?: PortalOperation) {
  const requestId = queueUuid(value, "request ID");
  const worker = workerHash(request);
  const lease = leaseHash(request);
  const job = await getQueueLease(requestId, worker, lease, false, operation);
  const data = await read(job);
  await getQueueLease(requestId, worker, lease, false, operation);
  return data;
}

function normalizeCredentialOrigin(value: unknown): string {
  if (typeof value !== "string" || value.length > 253) throw new BrowserWorkerQueueError(400, "Invalid credential site");
  let url: URL;
  try { url = new URL(value); } catch { throw new BrowserWorkerQueueError(400, "Invalid credential site"); }
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash || value !== url.origin || reservedAccountHost(url)) {
    throw new BrowserWorkerQueueError(400, "Credential site must be an HTTPS origin");
  }
  return url.origin;
}

// Credential access never treats an employer redirect as the original job URL.
// Re-derive the permission from the authenticated lease before work and again
// before disclosing a result. No worker-supplied tenant or account key is used.
async function withCredentialLease<T>(request: Request, value: unknown, origin: string | undefined,
  operation: (job: JobClaim, account?: TenantCredentialScope) => Promise<T>) {
  const requestId = queueUuid(value, "request ID");
  const worker = workerHash(request), lease = leaseHash(request);
  const check = async () => {
    const job = await getQueueLease(requestId, worker, lease, true);
    if (job.queue_lane !== "ai_apply") throw new BrowserWorkerQueueError(403, "Credentials are limited to AI Apply tickets");
    const site = new URL(job.job_url);
    const reviewed = reviewedLinkedInEmployers.get(job.job_url);
    const route = reviewed?.accountRoute;
    // The reviewed worker protocol can never fall back to the origin-only
    // vault. A route must exist independently of the request headers.
    if (route ? request.headers.get("x-talentos-account-route") !== "reviewed-v1" :
        request.headers.has("x-talentos-account-route")) {
      throw new BrowserWorkerQueueError(403, "Account protocol does not match the leased ticket");
    }
    if (!route) {
      if (reservedAccountHost(site) || (origin !== undefined && origin !== site.origin) ||
          [...reviewedLinkedInEmployers.values()].some(entry => entry.accountRoute?.kind === "successfactors" &&
            entry.accountRoute.origin === site.origin)) {
        throw new BrowserWorkerQueueError(403, "Credential site does not match this leased ticket");
      }
      return { job, account: undefined };
    }
    if (!validAccountRoute(reviewed.landingUrl, route) || (origin !== undefined && route.origin !== origin) ||
        process.env.AI_APPLY_LINKEDIN_EMPLOYER_HANDOFF !== "lab1-reviewed-v1" ||
        !isAiApplyQueueEnabled() || (jobApplicationRoutesEnabled() && !verifiedExternalRoutesOnly()) ||
        !reviewedEmployerHandoff(job)?.allowDraft || await isAiApplyPaused()) {
      throw new BrowserWorkerQueueError(403, "Employer account is not approved for this lease");
    }
    const email = (await approvedLoginEmail(job.candidate_id))?.toLowerCase();
    if (!email) throw new BrowserWorkerQueueError(409, "An approved employer login email is required");
    return { job, account: { origin: route.origin, key: accountVaultKey(route), email,
      candidateId: job.candidate_id, applicationId: job.application_id, workerId: job.worker_id, requestId } };
  };
  const { job, account } = await check();
  const data = await operation(job, account);
  const current = await check();
  if (current.account?.key !== account?.key || current.account?.email !== account?.email) {
    throw new BrowserWorkerQueueError(409, "Employer account changed during the operation");
  }
  return data;
}

function credentialEmail(value: unknown): string {
  if (typeof value !== "string" || value.length > 320) throw new BrowserWorkerQueueError(400, "Invalid credential email");
  const email = value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BrowserWorkerQueueError(400, "Invalid credential email");
  return email;
}

export async function saveBrowserWorkerCredential(request: Request, requestId: unknown, raw: unknown) {
  if (!isEncryptionAvailable()) throw new BrowserWorkerQueueError(503, "Credential encryption is unavailable");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new BrowserWorkerQueueError(400, "Invalid credential payload");
  const body = raw as Record<string, unknown>;
  if (Object.keys(body).some(key => !["portalOrigin", "loginEmail", "password", "signupConfirmed"].includes(key)) ||
      typeof body.password !== "string" || !body.password.length || body.password.length > 2048 ||
      typeof body.signupConfirmed !== "boolean") throw new BrowserWorkerQueueError(400, "Invalid credential payload");
  const portalOrigin = normalizeCredentialOrigin(body.portalOrigin);
  const loginEmail = credentialEmail(body.loginEmail);
  const password = body.password, confirmed = body.signupConfirmed;
  return withCredentialLease(request, requestId, portalOrigin, async (job, account) => {
    if (account) {
      if (loginEmail !== account.email) throw new BrowserWorkerQueueError(403, "Use the candidate's approved login email");
      const saved = await saveTenantCredential(account, password, confirmed);
      if (!saved) throw new BrowserWorkerQueueError(409, "Employer signup could not be confirmed for this ticket");
      return saved;
    }
    const encrypted = await encryptSecret(password);
    if (body.signupConfirmed) {
      // All version transitions and their audits commit as one statement.
      // The legacy mirror/prune follow separately; version records remain the
      // source of truth, so a mirror failure is safe and retryable.
      await queryOne<{ id: string }>(
        `WITH pending_ae AS MATERIALIZED (
           SELECT id,candidate_id,application_id FROM candidate_employer_credential_versions
            WHERE candidate_id=$1::uuid AND application_id=$2::uuid AND portal_origin=$3
              AND login_email=$4 AND source IN ('ae_signup','ae_reset','ae_login') AND state='pending'
            FOR UPDATE
         ), promoted_ae AS (
           UPDATE candidate_employer_credential_versions v SET state='confirmed',confirmed_at=now()
            FROM pending_ae p WHERE v.id=p.id
            RETURNING v.id,v.candidate_id,v.application_id
         ), latest AS MATERIALIZED (
           SELECT id FROM candidate_employer_credential_versions
            WHERE candidate_id=$1::uuid AND application_id=$2::uuid AND portal_origin=$3
              AND login_email=$4 AND source IN ('worker_signup','worker_reset') AND state='pending'
            ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE
         ), promoted_worker AS (
           UPDATE candidate_employer_credential_versions v SET state='confirmed',confirmed_at=now()
            FROM latest l WHERE v.id=l.id
            RETURNING v.id,v.candidate_id,v.application_id
         ), superseded_worker AS (
           UPDATE candidate_employer_credential_versions v SET state='superseded'
            WHERE v.candidate_id=$1::uuid AND v.portal_origin=$3 AND v.login_email=$4
              AND v.source='worker_signup' AND v.state='pending'
              AND v.id<>(SELECT id FROM latest) AND EXISTS(SELECT 1 FROM latest)
            RETURNING v.id,v.candidate_id,v.application_id
         ), ae_audit AS (
           INSERT INTO candidate_employer_credential_version_events
             (version_id,candidate_id,application_id,actor_worker_id,worker_request_id,action)
           SELECT id,candidate_id,application_id,$5::uuid,$6::uuid,'credential_promoted' FROM promoted_ae
         ), worker_audit AS (
           INSERT INTO candidate_employer_credential_version_events
             (version_id,candidate_id,application_id,actor_worker_id,worker_request_id,action)
           SELECT id,candidate_id,application_id,$5::uuid,$6::uuid,'credential_promoted' FROM promoted_worker
         ), superseded_audit AS (
           INSERT INTO candidate_employer_credential_version_events
             (version_id,candidate_id,application_id,actor_worker_id,worker_request_id,action)
           SELECT id,candidate_id,application_id,$5::uuid,$6::uuid,'credential_invalidated' FROM superseded_worker
         ) SELECT id FROM promoted_worker UNION ALL SELECT id FROM promoted_ae LIMIT 1`,
        [job.candidate_id,job.application_id,portalOrigin,loginEmail,job.worker_id,job.id],
      );
    } else {
      const version = await queryOne<{ id: string; state: "pending" | "confirmed" }>(
        `WITH saved AS (
           INSERT INTO candidate_employer_credential_versions
             (candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,
              created_by_worker_id,worker_request_id,idempotency_key)
           VALUES ($1::uuid,$2::uuid,$3,$4,$5,'worker_signup','pending',$6::uuid,$7::uuid,$8::uuid)
           RETURNING id,candidate_id,application_id,state
         ), audited AS (
           INSERT INTO candidate_employer_credential_version_events
             (version_id,candidate_id,application_id,actor_worker_id,worker_request_id,action)
           SELECT id,candidate_id,application_id,$6::uuid,$7::uuid,'credential_captured' FROM saved
         ) SELECT id,state FROM saved`,
        [job.candidate_id,job.application_id,portalOrigin,loginEmail,encrypted,job.worker_id,job.id,randomUUID()],
      );
      if (!version) throw new BrowserWorkerQueueError(409, "Credential version could not be associated with this ticket");
      await queryOne<{ state: "pending" | "confirmed" }>(
        `INSERT INTO candidate_employer_credentials
           (candidate_id,portal_origin,login_email,encrypted_password,state,confirmed_at,created_by_worker_id,updated_at)
         VALUES ($1::uuid,$2,$3,$4,CASE WHEN $5 THEN 'confirmed' ELSE 'pending' END,
                 CASE WHEN $5 THEN now() ELSE NULL END,$6::uuid,now())
         ON CONFLICT (candidate_id,portal_origin) DO UPDATE SET
           login_email=EXCLUDED.login_email,encrypted_password=EXCLUDED.encrypted_password,
           state=CASE WHEN $5 THEN 'confirmed' ELSE candidate_employer_credentials.state END,
           confirmed_at=CASE WHEN $5 THEN COALESCE(candidate_employer_credentials.confirmed_at,now())
                             ELSE candidate_employer_credentials.confirmed_at END,
           created_by_worker_id=EXCLUDED.created_by_worker_id,updated_at=now()
         WHERE candidate_employer_credentials.state='pending' OR $5
         RETURNING state`,
        [job.candidate_id,portalOrigin,loginEmail,encrypted,false,job.worker_id],
      );
      await query(pruneEmployerCredentialHistorySql,[job.candidate_id,portalOrigin]);
      return { saved: true, state: version.state, accountCreated: false };
    }
    const row = await queryOne<{ state: "pending" | "confirmed" }>(
      `WITH saved AS (
         INSERT INTO candidate_employer_credentials
           (candidate_id,portal_origin,login_email,encrypted_password,state,confirmed_at,created_by_worker_id,updated_at)
         VALUES ($1::uuid,$2,$3,$4,CASE WHEN $5 THEN 'confirmed' ELSE 'pending' END,CASE WHEN $5 THEN now() ELSE NULL END,$6::uuid,now())
         ON CONFLICT (candidate_id,portal_origin) DO UPDATE SET
           login_email=EXCLUDED.login_email,
           encrypted_password=EXCLUDED.encrypted_password,
           state=CASE WHEN $5 THEN 'confirmed' ELSE candidate_employer_credentials.state END,
           confirmed_at=CASE WHEN $5 THEN COALESCE(candidate_employer_credentials.confirmed_at,now())
                             ELSE candidate_employer_credentials.confirmed_at END,
           created_by_worker_id=EXCLUDED.created_by_worker_id,
            updated_at=now()
         WHERE candidate_employer_credentials.state='pending' OR $5
         RETURNING candidate_id,portal_origin,login_email,state,confirmed_at
       ), audited AS (
         INSERT INTO candidate_employer_credential_events
           (candidate_id,portal_origin,worker_id,request_id,action,login_email)
         SELECT candidate_id,portal_origin,$6::uuid,$7::uuid,
                CASE WHEN $5 THEN 'signup_confirmed' ELSE 'credential_pending' END,login_email FROM saved
       ), ledger_event AS (
         INSERT INTO candidate_employer_account_events
           (event_id,candidate_id,instance_id,recorded_by,extension_key_id,portal_key,portal_origin,page_url,
            login_email,event_type,password_field_seen,occurred_at,content_hash)
         SELECT gen_random_uuid(),saved.candidate_id,$6::uuid,NULL,NULL,$2,$2,$2||'/',saved.login_email,
                'signup_confirmed',true,now(),repeat(md5(saved.candidate_id::text||$2||saved.login_email||$7::text),2)
           FROM saved WHERE $5 AND NOT EXISTS (
             SELECT 1 FROM candidate_employer_account_events prior
              WHERE prior.candidate_id=saved.candidate_id AND prior.instance_id=$6::uuid
                AND prior.portal_key=$2 AND prior.event_type='signup_confirmed'
           )
         ON CONFLICT (instance_id,event_id) DO NOTHING
         RETURNING candidate_id,portal_key,portal_origin,page_url,login_email,event_type,password_field_seen,occurred_at,event_id
       ), ledger AS (
         INSERT INTO candidate_employer_accounts
           (candidate_id,portal_key,portal_origin,login_email,state,password_field_seen,last_event_id,last_event_at,last_page_url)
         SELECT candidate_id,portal_key,portal_origin,login_email,event_type,password_field_seen,event_id,occurred_at,page_url
           FROM ledger_event
         ON CONFLICT (candidate_id,portal_key) DO UPDATE SET
           login_email=EXCLUDED.login_email,state='signup_confirmed',password_field_seen=true,
           last_event_id=EXCLUDED.last_event_id,last_event_at=EXCLUDED.last_event_at,
           last_page_url=EXCLUDED.last_page_url,updated_at=now()
         RETURNING candidate_id
       ) SELECT state FROM saved`,
      [job.candidate_id,portalOrigin,loginEmail,encrypted,body.signupConfirmed,job.worker_id,job.id],
    );
    if (!row) throw new BrowserWorkerQueueError(409, "Credential could not be associated with this ticket");
    await query(pruneEmployerCredentialHistorySql,[job.candidate_id,portalOrigin]);
    return { saved: true, state: row.state, accountCreated: row.state === "confirmed" };
  });
}

export async function getBrowserWorkerCredential(request: Request, requestId: unknown, rawOrigin: unknown) {
  if (!isEncryptionAvailable()) throw new BrowserWorkerQueueError(503, "Credential encryption is unavailable");
  const portalOrigin = normalizeCredentialOrigin(rawOrigin);
  return withCredentialLease(request, requestId, portalOrigin, async (job, tenant) => {
    if (tenant) {
      const result = await readTenantCredential(tenant);
      if (!result) throw new BrowserWorkerQueueError(409, "Employer credential does not match the approved account");
      if (result.credential === null && result.accountState === null &&
          request.method === "GET" && request.headers.get("x-talentos-registration-contact") === "profile-v1") {
        const contact = await registrationContact(tenant);
        if (contact) return { ...result, registrationContact: contact };
      }
      return result;
    }
    const account = await queryOne<{ state: string }>(
      `SELECT state FROM candidate_employer_accounts WHERE candidate_id=$1::uuid AND portal_origin=$2`,
      [job.candidate_id,portalOrigin],
    );
    const aeRecord = await queryOne<{ id:string; source:string; login_email: string; encrypted_password: string; state: "pending" | "confirmed" }>(
      `SELECT id,source,login_email,encrypted_password,state FROM candidate_employer_credential_versions
        WHERE candidate_id=$1::uuid AND portal_origin=$2 AND source IN ('ae_signup','ae_reset','ae_login')
          AND state IN ('pending','confirmed')
        ORDER BY CASE state WHEN 'pending' THEN 0 ELSE 1 END,created_at DESC,id DESC LIMIT 1`,
      [job.candidate_id,portalOrigin],
    );
    const workerRecord = aeRecord ? null : await queryOne<{ id:string; source:string; login_email: string; encrypted_password: string; state: "pending" | "confirmed" }>(
      `SELECT id,source,login_email,encrypted_password,state FROM candidate_employer_credential_versions
        WHERE candidate_id=$1::uuid AND portal_origin=$2 AND source IN ('worker_signup','worker_reset')
          AND state IN ('pending','confirmed')
        ORDER BY CASE state WHEN 'pending' THEN 0 ELSE 1 END,created_at DESC,id DESC LIMIT 1`,
      [job.candidate_id,portalOrigin],
    );
    const legacyRecord = await queryOne<{ login_email: string; encrypted_password: string; state: "pending" | "confirmed" }>(
      `SELECT login_email,encrypted_password,state
         FROM candidate_employer_credentials WHERE candidate_id=$1::uuid AND portal_origin=$2`,
      [job.candidate_id,portalOrigin],
    );
    if (legacyRecord && !legacyRecord.encrypted_password.startsWith("enc:")) throw new BrowserWorkerQueueError(503, "Stored credential is not encrypted");
    const versionedRecord = aeRecord ?? workerRecord;
    if (versionedRecord?.state === "confirmed" && legacyRecord &&
        (legacyRecord.login_email !== versionedRecord.login_email ||
         legacyRecord.state !== versionedRecord.state ||
         legacyRecord.encrypted_password !== versionedRecord.encrypted_password &&
           await decryptSecret(legacyRecord.encrypted_password) !== await decryptSecret(versionedRecord.encrypted_password))) {
      throw new BrowserWorkerQueueError(409,"Stored credential conflicts with the confirmed legacy mirror; retry this ticket");
    }
    if (versionedRecord?.state === "confirmed" && legacyRecord && legacyRecord.encrypted_password !== versionedRecord.encrypted_password) {
      // Confirming a sign-in encrypts the same password again, so the two texts differ. Keep the version's copy in both.
      await query(`UPDATE candidate_employer_credentials SET encrypted_password=$3,updated_at=now()
        WHERE candidate_id=$1::uuid AND portal_origin=$2 AND encrypted_password=$4`,
        [job.candidate_id,portalOrigin,versionedRecord.encrypted_password,legacyRecord.encrypted_password]);
    }
    const record = aeRecord ?? workerRecord ?? (legacyRecord ? await materializeWorkerCredentialVersion(job, portalOrigin, legacyRecord) : null);
    if (legacyRecord && !record) throw new BrowserWorkerQueueError(409,"Legacy credential was superseded by newer verified history; retry this ticket");
    if (!record) {
      // Two sign-ups whose passwords were both refused: the address most likely has an account nobody
      // here can open. Reporting a past sign-in makes the worker stop instead of registering again,
      // which could lock that account.
      const refused = account ? null : await queryOne<{ count: number }>(
        `SELECT count(*)::int AS count FROM candidate_employer_credential_versions
          WHERE candidate_id=$1::uuid AND portal_origin=$2 AND source IN ('ae_signup','worker_signup')
            AND state='invalid' AND invalidated_at>now()-interval '30 days'`,
        [job.candidate_id,portalOrigin]);
      return { credential: null, accountState: account?.state ?? ((refused?.count ?? 0) >= 2 ? "signin_submitted" : null) };
    }
    if (!record.encrypted_password.startsWith("enc:")) throw new BrowserWorkerQueueError(503, "Stored credential is not encrypted");
    await query(`INSERT INTO candidate_employer_credential_events
      (candidate_id,portal_origin,worker_id,request_id,action,login_email)
      VALUES ($1::uuid,$2,$3::uuid,$4::uuid,'credential_retrieved',$5)`,
      [job.candidate_id,portalOrigin,job.worker_id,job.id,record.login_email]);
    const audited = await queryOne<{ version_id:string }>(`INSERT INTO candidate_employer_credential_version_events
      (version_id,candidate_id,application_id,actor_worker_id,worker_request_id,action)
      SELECT v.id,$2::uuid,$3::uuid,$4::uuid,$5::uuid,'credential_autofilled'
        FROM candidate_employer_credential_versions v
       WHERE v.id=$1::uuid AND v.candidate_id=$2::uuid AND v.portal_origin=$6
         AND v.encrypted_password=$7 AND v.state IN ('pending','confirmed')
       FOR KEY SHARE
      RETURNING version_id`,
      [record.id,job.candidate_id,job.application_id,job.worker_id,job.id,portalOrigin,record.encrypted_password]);
    if (!audited) throw new BrowserWorkerQueueError(409,"Credential changed before retrieval; retry this ticket");
    const password = await decryptSecret(record.encrypted_password);
    return { credential: { portalOrigin, loginEmail: record.login_email, password, state: record.state,
      accountCreated: record.state === "confirmed", versionId:record.id,
      // Older v3 workers reject worker_signup; keep its provenance in storage/audit
      // and omit only this optional wire field while retaining version-bound outcomes.
      ...(record.source === "worker_signup" || record.source === "worker_reset" ? {} : { source:record.source }) }, accountState: account?.state ?? null };
  });
}

export async function recordBrowserWorkerCredentialOutcome(request: Request, requestId: unknown, raw: unknown) {
  const body=raw as Record<string,unknown>;
  if(!body || typeof body!=="object" || Array.isArray(body) || Object.keys(body).some(key=>!["versionId","outcome"].includes(key)) ||
     typeof body.versionId!=="string" || !/^[0-9a-f-]{36}$/i.test(body.versionId) ||
     !["worked","invalid_password"].includes(String(body.outcome)))
    throw new BrowserWorkerQueueError(400,"Invalid credential outcome");
  return withCredentialLease(request,requestId,undefined,async (job, tenant)=>{
    const state=body.outcome==="worked"?"confirmed":"invalid";
    if (tenant) {
      const changed = await recordTenantCredentialOutcome(tenant, String(body.versionId), state);
      if (!changed) throw new BrowserWorkerQueueError(409, "Credential version is not eligible for this leased ticket");
      return { versionId: changed.id, state: changed.state };
    }
    const portalOrigin=new URL(job.job_url).origin;
    const result=await queryOne<{id:string;state:string}>(
      `WITH changed AS (
         UPDATE candidate_employer_credential_versions SET state=$5,
           confirmed_at=CASE WHEN $5='confirmed' THEN now() ELSE NULL END,
           invalidated_at=CASE WHEN $5='invalid' THEN now() ELSE NULL END
          WHERE id=$1::uuid AND candidate_id=$2::uuid
            AND portal_origin=$4 AND source IN ('ae_signup','ae_reset','ae_login','worker_signup','worker_reset')
            AND (state='pending' OR ($5='invalid' AND state='confirmed'))
            AND EXISTS (SELECT 1 FROM candidate_employer_credential_version_events evidence
              WHERE evidence.version_id=candidate_employer_credential_versions.id
                AND evidence.candidate_id=$2::uuid AND evidence.application_id=$3::uuid
                AND evidence.actor_worker_id=$6::uuid AND evidence.worker_request_id=$7::uuid
                AND evidence.action='credential_autofilled')
          RETURNING id,candidate_id,application_id,portal_origin,login_email,encrypted_password
       ), rejected_mirror AS (
         DELETE FROM candidate_employer_credentials legacy USING changed
          WHERE $5='invalid' AND legacy.candidate_id=changed.candidate_id
            AND legacy.portal_origin=changed.portal_origin AND legacy.login_email=changed.login_email
            AND legacy.encrypted_password=changed.encrypted_password
       ), audit AS (
         INSERT INTO candidate_employer_credential_version_events
           (version_id,candidate_id,application_id,actor_worker_id,worker_request_id,action)
         SELECT id,candidate_id,$3::uuid,$6::uuid,$7::uuid,
           CASE WHEN $5='confirmed' THEN 'credential_promoted' ELSE 'credential_invalidated' END FROM changed
       ) SELECT id,$5::text AS state FROM changed`,
      [body.versionId,job.candidate_id,job.application_id,portalOrigin,state,job.worker_id,job.id]);
    if(!result) throw new BrowserWorkerQueueError(409,"Credential version is not eligible for this leased ticket");
    await query(pruneEmployerCredentialHistorySql,[job.candidate_id,portalOrigin]);
    return {versionId:result.id,state:result.state};
  });
}

export function getBrowserQueueArtifact(request: Request, value: unknown) {
  return withQueueLease(request, value, async job => {
    const record = await findExportById(job.export_id);
    if (!record || record.id !== job.export_id || record.application_id !== job.application_id ||
        record.resume_version_id !== job.resume_version_id || record.export_type !== "pdf" || record.status !== "created" ||
        record.content_sha256 !== job.content_sha256 || Number(record.file_size_bytes) !== job.byte_length) {
      throw new BrowserWorkerQueueError(409, "Pinned résumé export changed");
    }
    let buffer: Uint8Array;
    if (record.storage_provider === "r2" && record.file_path) {
      ({ buffer } = await downloadResumeFile(record.storage_provider, record.file_path, record.storage_url));
    } else {
      // The bound lease already checked the export identity. Recovery checks
      // the current Studio release again before returning the same pinned bytes.
      buffer = await readApprovedResumePdf(record, { allowStudioRecovery: true, signal: request.signal });
    }
    if (buffer.byteLength !== job.byte_length || Buffer.from(buffer.subarray(0, 5)).toString("ascii") !== "%PDF-" ||
        sha(buffer) !== job.content_sha256) throw new BrowserWorkerQueueError(409, "Pinned résumé bytes changed");
    return buffer;
  }, "resume");
}

// Candidate facts are intentionally candidate-wide. Only an explicit approval
// for a reported question on this very posting can establish job-specific
// provenance. Missing history must never exclude an otherwise valid lease.
export const sameJobRevisionsSql = `(
  SELECT jsonb_object_agg(f.id::text, f.revision)
    FROM candidate_application_facts f
    JOIN browser_worker_queue_jobs prior ON prior.application_id = q.application_id
      AND prior.candidate_id = q.candidate_id AND prior.job_id = q.job_id
      AND prior.job_url = q.job_url AND prior.job_version = q.job_version
      AND prior.id <> q.id AND prior.queue_lane = 'ai_apply'
      AND prior.browser_policy->>'kind' = 'ats_preparation'
      AND prior.status = 'needs_human' AND prior.completed_at <= f.reviewed_at
      AND prior.result->>'reason' IN ('missing_required_answers','missing_verified_contact')
      AND prior.result->'missingQuestions' ? f.question
      AND f.source_ref = 'staff-entry:' || f.reviewed_by_user_id::text || ':worker-request:' || prior.id::text
   WHERE f.candidate_id = q.candidate_id AND f.source_kind = 'document'
     AND f.review_state = 'approved' AND f.disposition = 'known'
     AND f.created_by_user_id = f.reviewed_by_user_id AND (f.expires_at IS NULL OR f.expires_at > now())
     AND NOT EXISTS (SELECT FROM candidate_application_facts newer
                      WHERE newer.id=f.id AND newer.candidate_id=f.candidate_id AND newer.revision>f.revision)
)`;

// The worker and the answer agents must resolve the same evidence, even on
// different isolates. Never use the candidate's primary/latest résumé or a
// cached ticket context. BOUND_JOINS pins the selected approved version; the
// binding predicate also checks the export ID, byte length, hash and revision.
export async function getBoundPreparationAnswers(
  requestId: string, applicationId: string, candidateId: string, jobId: string,
  status: "leased" | "needs_human" | "prepared",
  resumeLinkedInCandidate?: string | null,
  selfIdentification = false,
) {
  const latest = `q.id = (SELECT latest.id FROM browser_worker_queue_jobs latest
          WHERE latest.application_id = q.application_id ORDER BY latest.created_at DESC, latest.id DESC LIMIT 1)`;
  const state = status === "leased"
    ? "q.status = 'leased' AND q.lease_expires_at > now()"
    : status === "prepared"
    ? `q.status = 'prepared' AND q.result @> '{"status":"prepared","reason":"final_review_ready","manualReview":true}'::jsonb
       AND jsonb_typeof(q.result->'reviewSnapshot') = 'array' AND ${latest}`
    : `q.status = 'needs_human' AND q.result->>'status' = 'needs_human'
       AND q.result->>'reason' IN ('missing_required_answers','missing_verified_contact')
       AND ${latest}`;
  const [source, approved] = await Promise.all([
    queryOne<PreparationEvidence & { selfIdentification?: unknown; relocation?: unknown; jobLocation?: unknown; jobCompany?: unknown; baseRoles?: unknown }>(
      `SELECT q.resume_version_id AS "resumeVersionId", q.content_sha256 AS "pdfHash",
        ${sameJobRevisionsSql} AS "sameJobRevisions",
        jsonb_build_object(
          'linkedin_url', to_jsonb(c)->'linkedin_url', 'github_url', to_jsonb(c)->'github_url',
          'portfolio_url', to_jsonb(c)->'portfolio_url',
          'current_location', to_jsonb(c)->'current_location', 'timezone', to_jsonb(c)->'timezone',
          'target_roles', to_jsonb(c)->'target_roles', 'target_industries', to_jsonb(c)->'target_industries',
          'preferred_locations', to_jsonb(c)->'preferred_locations', 'location_preference', to_jsonb(c)->'location_preference',
          'work_mode_preference', to_jsonb(c)->'work_mode_preference', 'verified_skills', to_jsonb(c)->'verified_skills'
        ) AS profile, to_jsonb(v)->'content' AS resume${status === "leased" && selfIdentification ? `,
        jsonb_build_object('gender', to_jsonb(c)->'eeo_gender', 'race', to_jsonb(c)->'eeo_race',
          'veteran', to_jsonb(c)->'eeo_veteran', 'disability', to_jsonb(c)->'eeo_disability') AS "selfIdentification",
        jsonb_build_object('open', to_jsonb(c)->'open_to_relocation', 'preferred', to_jsonb(c)->'preferred_locations',
          'location', to_jsonb(c)->'location_preference') AS relocation,
        (SELECT posting.location FROM jobs posting WHERE posting.id=q.job_id) AS "jobLocation",
        (SELECT posting.company FROM jobs posting WHERE posting.id=q.job_id) AS "jobCompany",
        (SELECT jsonb_agg(to_jsonb(base)->'content'->'experience') FROM base_resumes base
          WHERE base.candidate_id=q.candidate_id) AS "baseRoles"` : ""}
       FROM browser_worker_queue_jobs q ${BOUND_JOINS}
       WHERE q.id=$1::uuid AND q.application_id=$2::uuid AND q.candidate_id=$3::uuid AND q.job_id=$4::uuid
         AND q.queue_lane='ai_apply' AND q.browser_policy->>'kind'='ats_preparation'
         AND q.browser_policy->>'portal' <> 'linkedin' AND ${state} AND ${browserQueueBoundSql()}`,
      [requestId, applicationId, candidateId, jobId],
    ),
    status === "leased"
      ? getApprovedApplicationAnswers(candidateId, jobId, undefined, "leased_ats_preparation")
      : getApprovedApplicationAnswers(candidateId, jobId),
  ]);
  if (!source || !UUID.test(source.resumeVersionId) || !/^[a-f0-9]{64}$/.test(source.pdfHash)) {
    throw new BrowserWorkerQueueError(409, "The approved preparation evidence is no longer current");
  }
  // A per-read opt-in cannot select another candidate, alter the lease query
  // or carry over to a later answer check or prepared review.
  const scope = status === "leased" && resumeLinkedInCandidate === candidateId && UUID.test(candidateId)
    ? candidateId : undefined;
  const { selfIdentification: saved, relocation, jobLocation, jobCompany, baseRoles, ...document } = source;
  const workHistory = savedWorkHistory(jobCompany, document.resume, baseRoles);
  const packet = withPreparationEvidence(approved, { ...document, resumeLinkedInCandidate: scope }, { applicationId, candidateId, jobId },
    status === "needs_human" ? "draft" : "preparation");
  return status === "leased" && selfIdentification
    ? { ...packet, selfIdentification: savedSelfIdentification(saved), relocation: savedRelocation(relocation),
      ...(typeof jobLocation === "string" && jobLocation.trim() && jobLocation.length <= 300 && { jobLocation: jobLocation.trim() }), ...(workHistory && { workHistory }) } : packet;
}

// The employer of this posting beside every employer on the candidate's résumés,
// for "Have you worked here before?" (Skarion, 25 December 2026: No when the
// employer is not on the résumé, a person decides when it is). The tailored résumé
// can leave a role out, so the base résumés count too. A role without a company
// name, or no roles at all, says nothing, and the question stays with a person.
export function savedWorkHistory(company: unknown, resume: unknown, baseRoles: unknown): { company: string; employers: string[] } | undefined {
  const record = (value: unknown) => value && typeof value === "object" ? value as Record<string, unknown> : {};
  const tailored = record(resume).experience;
  if (typeof company !== "string" || !company.trim() || company.length > 200 || !Array.isArray(tailored) || !tailored.length) return;
  const roles = [...tailored, ...(Array.isArray(baseRoles) ? baseRoles.flat() : [])].filter(role => role != null);
  const names = roles.map(role => record(role).company);
  if (names.some(name => typeof name !== "string" || !name.trim() || name.length > 200)) return;
  const employers = [...new Set(names.map(name => (name as string).trim()))];
  return employers.length <= 60 ? { company: company.trim(), employers } : undefined;
}

// What the profile says about relocating, for office questions that take several
// answers. The worker ticks every US office only when everything saved agrees, so
// text too long to send whole counts as "not open" instead of being cut short.
export function savedRelocation(raw: unknown): { open?: boolean; preference: string } {
  const row = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const preference = [row.preferred, row.location].flat()
    .filter((value): value is string => typeof value === "string").map(value => value.trim()).filter(Boolean).join("; ");
  if (preference.length > 600) return { open: false, preference: "" };
  return { ...(typeof row.open === "boolean" && { open: row.open }), preference };
}

// The candidate's own voluntary answers from their profile, for the leased form
// only. An empty object tells the worker that nothing is saved. Answer agents
// and saved reviews never receive them.
export function savedSelfIdentification(raw: unknown): Record<string, string> {
  const row = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const saved = Object.fromEntries(["gender", "race", "veteran", "disability"].flatMap(field => {
    const value = row[field];
    return typeof value === "string" && value.trim() && value.length <= 160 ? [[field, value.trim()]] : [];
  }));
  // The federal race choices also say whether someone is Hispanic or Latino.
  if (/\(not hispanic or latino\)$/i.test(saved.race ?? "")) saved.hispanicLatino = "No";
  else if (/^hispanic or latino$/i.test(saved.race ?? "")) saved.hispanicLatino = "Yes";
  return saved;
}

export function getPreparationAnswers(job: JobClaim, resumeLinkedInCandidate?: string | null, selfIdentification = false) {
  return getBoundPreparationAnswers(job.id, job.application_id, job.candidate_id, job.job_id, "leased", resumeLinkedInCandidate, selfIdentification);
}

export function getBrowserQueueFacts(request: Request, value: unknown) {
  return withQueueLease(request, value, async job => {
    const accountEmail = job.queue_lane === "ai_apply" && !job.portal_access_id ? await approvedLoginEmail(job.candidate_id) : null;
    const withAccountEmail = (facts: object) =>
      accountEmail ? { ...facts, accountEmail } : facts;
    const config = job.queue_lane === "ai_apply" ? submissionProvider() : null;
    const browser = job.queue_lane === "ai_apply" && currentBrowserPolicy(job.browser_policy, job.job_url);
    if (browser && (!("kind" in browser) || browser.kind !== "ats_preparation")) {
      const snapshot = await resolveBrowserSubmissionFacts(job.candidate_id, job.job_id);
      if (!snapshot) throw new BrowserWorkerQueueError(409, "Candidate answers changed while preparing the ticket");
      return withAccountEmail({ ...snapshot.facts, browserSubmission: { factsDigest: snapshot.factsDigest } });
    }
    if (browser && "kind" in browser && browser.kind === "ats_preparation" && browser.portal !== "linkedin") {
      const answers = await getPreparationAnswers(job, request.method === "GET"
        ? request.headers.get("X-TalentOS-Resume-LinkedIn-Candidate") : null,
        request.method === "GET" && request.headers.get("X-TalentOS-Self-Identification") === "v1");
      // Older workers ignore unknown response keys. The field is present only when it is true.
      const employerTermsAuthorized = await isEmployerTermsAuthorizedForTicket({ candidateId: job.candidate_id, jobUrl: job.job_url,
        policyOrigin: browser.origin, policyPortal: browser.portal, routeDestinationUrl: job.application_route_destination_url });
      const accountTicket = { queueLane: job.queue_lane,
        portalAccessId: job.portal_access_id, playbookRequired: job.portal_playbook_required, jobUrl: job.job_url,
        policyOrigin: browser.origin, policyPortal: browser.portal, accountEmail };
      const workdayAccountAutomation = await isWorkdayAccountAutomationAllowed(accountTicket);
      const accountSite = await employerAccountSiteAllowed(accountTicket);
      const employerAccountAutomation = accountSite === "ultipro" && !await ultiproSignInFitsTicket(job.candidate_id, job.job_url)
        ? null : accountSite;
      return withAccountEmail({ ...answers, ...(employerTermsAuthorized && { employerTermsAuthorized: true as const }),
        ...(workdayAccountAutomation && { workdayAccountAutomation: true as const }),
        ...(employerAccountAutomation && { employerAccountAutomation }) });
    }
    if (!config || job.browser_policy) return withAccountEmail(await getApprovedApplicationAnswers(job.candidate_id, job.job_id));
    const readDigest = () => queryOne<{ digest: string }>(
      `SELECT ${SUBMISSION_FACTS_DIGEST_SQL} AS digest FROM candidates c WHERE c.id = $1`, [job.candidate_id]);
    const snapshot = await readDigest();
    const facts = await getApprovedApplicationAnswers(job.candidate_id, job.job_id);
    if (!snapshot || snapshot.digest !== (await readDigest())?.digest) {
      throw new BrowserWorkerQueueError(409, "Candidate answers changed while preparing the ticket");
    }
    return withAccountEmail({ ...facts, submission: { factsDigest: snapshot.digest, provider: config.provider, endpoint: config.endpoint } });
  }, "facts");
}

export function validateBrowserQueueResult(input: unknown): QueueResult {
  const body = queueObject(input, ["status", "reason", "missingQuestions", "missingQuestionChoices", "submissionReady", "submissionBlocker", "browserReview", "manualReview", "reviewSnapshot", "informationReason"]);
  const { status, reason, missingQuestions } = body;
  if (status !== "prepared" && status !== "needs_human" && status !== "failed") {
    throw new BrowserWorkerQueueError(400, "Only preparation outcomes are accepted");
  }
  if (typeof reason !== "string" || !/^(?!fixture_)[a-z][a-z0-9_]{0,120}$/.test(reason) ||
      (status === "prepared" ? reason !== "final_review_ready" : reason === "final_review_ready")) {
    throw new BrowserWorkerQueueError(400, "Invalid preparation outcome reason");
  }
  if (body.informationReason !== undefined && body.informationReason !== "account_email_differs_from_answers") {
    throw new BrowserWorkerQueueError(400, "Invalid informational result reason");
  }
  const questionBlocker = reason === "missing_required_answers" || reason === "missing_verified_contact";
  if (missingQuestions !== undefined && (!Array.isArray(missingQuestions) || missingQuestions.length > 50 ||
      missingQuestions.some(question => typeof question !== "string" || !question.trim() || question.length > 400))) {
    throw new BrowserWorkerQueueError(400, "Invalid missing question labels");
  }
  const questions: string[] = (missingQuestions as string[] | undefined) ?? [];
  if ((questionBlocker && (status !== "needs_human" || questions.length === 0)) || (!questionBlocker && questions.length)) {
    throw new BrowserWorkerQueueError(400, "Missing questions require a waiting preparation outcome");
  }
  const labels = [...new Set(questions.map(question => question.trim()))];
  const choices = parseReportedQuestionChoices(body.missingQuestionChoices, labels);
  if (!choices || (body.missingQuestionChoices !== undefined && (!questionBlocker || body.missingQuestionChoices === null))) {
    throw new BrowserWorkerQueueError(400, "Invalid missing question choices");
  }
  if (body.submissionReady !== undefined && (status !== "prepared" || body.submissionReady !== true)) {
    throw new BrowserWorkerQueueError(400, "Submission readiness requires verified final Review");
  }
  if (body.browserReview !== undefined && (body.browserReview !== true || body.submissionReady !== true)) {
    throw new BrowserWorkerQueueError(400, "Browser submission requires a verified final Review");
  }
  if (body.manualReview !== undefined && (body.manualReview !== true || status !== "prepared" ||
      body.submissionReady !== undefined || body.browserReview !== undefined)) {
    throw new BrowserWorkerQueueError(400, "Manual review cannot request an automatic submission");
  }
  const reviewSnapshot = body.reviewSnapshot;
  if (reviewSnapshot !== undefined && (status !== "prepared" || reason !== "final_review_ready" || body.manualReview !== true ||
      !Array.isArray(reviewSnapshot) || reviewSnapshot.length > 80 || reviewSnapshot.some(field =>
        !field || typeof field !== "object" || Array.isArray(field) ||
        Object.keys(field).some(key => !["label", "displayedValue"].includes(key)) ||
        typeof (field as Record<string, unknown>).label !== "string" || !(field as Record<string, unknown>).label ||
        ((field as Record<string, unknown>).label as string).length > 160 ||
        typeof (field as Record<string, unknown>).displayedValue !== "string" ||
        ((field as Record<string, unknown>).displayedValue as string).length > 500 ||
        CONTROL_CHARACTER.test((field as Record<string, unknown>).label as string + (field as Record<string, unknown>).displayedValue as string) ||
        /password|passcode|one.?time|verification code|security code|ssn|social security/i.test((field as Record<string, unknown>).label as string)))) {
    throw new BrowserWorkerQueueError(400, "Invalid manual Review snapshot.");
  }
  const blocker = body.submissionBlocker;
  if (blocker !== undefined && (status !== "prepared" || body.submissionReady ||
      (blocker !== "submission_endpoint_not_configured" && blocker !== "submission_endpoint_mismatch"))) {
    throw new BrowserWorkerQueueError(400, "Invalid submission setup issue");
  }
  return { status, reason, ...(labels.length ? { missingQuestions: labels } : {}),
    ...(choices.length ? { missingQuestionChoices: choices } : {}),
    ...(body.submissionReady === true ? { submissionReady: true as const } : {}),
    ...(body.browserReview === true ? { browserReview: true as const } : {}),
    ...(body.manualReview === true ? { manualReview: true as const } : {}),
    ...(Array.isArray(reviewSnapshot) ? { reviewSnapshot: reviewSnapshot as Array<{ label: string; displayedValue: string }> } : {}),
    ...(blocker === "submission_endpoint_not_configured" || blocker === "submission_endpoint_mismatch" ? { submissionBlocker: blocker } : {}),
    ...(body.informationReason === "account_email_differs_from_answers" ? { informationReason: body.informationReason } : {}) };
}

export async function recordBrowserQueueResult(request: Request, value: unknown, input: unknown) {
  const requestId = queueUuid(value, "request ID");
  const credential = workerHash(request);
  const lease = leaseHash(request);
  const result = validateBrowserQueueResult(input);
  const encoded = JSON.stringify(result);
  const resultHash = sha(encoded);
  const requireReady = result.status === "prepared" || result.reason === "missing_required_answers" ||
    result.reason === "missing_verified_contact";
  const fallback = result.manualReview || result.browserReview ? null : !submissionProvider() ? "submission_provider_unavailable" :
    !result.submissionReady ? result.submissionBlocker ?? "submission_worker_update_required" : null;
  // A result request can arrive in a fresh isolate even when timeline recording is off.
  await refreshAutomationSnapshot();
  const recordTicketEvents = await isTicketEventRecordingAvailable();
  const eventCtes = recordTicketEvents ? emitTicketEventFromRows("event_source", {
    stage: "worker",
    eventType: "worker_result_stored",
    actorType: "worker",
    payload: { resultStatus: result.status, reasonCode: result.reason,
      ...(result.informationReason && { informationReason: result.informationReason }),
      missingQuestionCount: result.missingQuestions?.length ?? 0,
      ...workerFinalReviewPayload(result) },
  }, 8) : { sql: "", values: [] as string[] };
  const returnAtReview = `to_jsonb(q)->>'queue_lane' = 'ai_apply' AND $4 = 'prepared' AND $7::text IS NOT NULL
    AND q.browser_policy->>'kind' IS DISTINCT FROM 'ats_preparation'`;
  const updateSql = `UPDATE browser_worker_queue_jobs q SET status = CASE WHEN ${returnAtReview} THEN 'needs_human' ELSE $4 END,
       result = CASE WHEN ${returnAtReview} THEN jsonb_build_object('status','needs_human','reason',$7::text) ||
         CASE WHEN $5::jsonb ? 'informationReason' THEN jsonb_build_object('informationReason',$5::jsonb->'informationReason') ELSE '{}'::jsonb END
         ELSE $5::jsonb END, result_hash = $6, completed_at = now()
     FROM browser_worker_queue_workers w WHERE w.id = q.worker_id AND w.credential_hash = $2 AND w.revoked_at IS NULL
     AND q.id = $1 AND q.status = 'leased' AND q.lease_token_hash = $3 AND q.lease_expires_at > now()
     ${requireReady ? `AND (to_jsonb(q)->>'queue_lane' IS DISTINCT FROM 'ai_apply' OR ${aiApplyQueueEnrollmentSql("q", true)})` : ""}
     ${result.browserReview ? "AND to_jsonb(q)->>'queue_lane'='ai_apply' AND to_jsonb(q)->>'browser_policy' IS NOT NULL AND q.browser_policy->>'kind' IS DISTINCT FROM 'ats_preparation'" : ""}
     ${result.missingQuestionChoices?.length ? "AND to_jsonb(q)->>'queue_lane'='ai_apply'" : ""}
     ${requireReady ? `AND EXISTS (SELECT 1 FROM applications a ${SOURCE_JOINS} WHERE a.id = q.application_id AND ${browserQueueBoundSql()}
       ${isAiApplyQueueEnabled() ? `AND ${reviewRecoveryStillOwnedSql()}` : ""})` : ""}
     RETURNING q.id, q.application_id, ${recordTicketEvents ? "q.candidate_id, to_jsonb(q)->'browser_policy'->>'kind' AS policy_kind, " : ""}to_jsonb(q)->>'queue_lane' AS lane, q.status`;
  const statement = recordTicketEvents
    ? `WITH updated AS (${updateSql}), event_source AS (
       SELECT id::text AS request_id, application_id, candidate_id FROM updated
        WHERE lane = 'ai_apply' AND application_id IS NOT NULL AND candidate_id IS NOT NULL
     )${eventCtes.sql}
     SELECT * FROM updated`
    : updateSql;
  const updateValues = recordTicketEvents
    ? [requestId, credential, lease, result.status, encoded, resultHash, fallback, ...eventCtes.values]
    : [requestId, credential, lease, result.status, encoded, resultHash, fallback];
  const updated = await queryOne(statement, updateValues);
  // The v3 acknowledgement echoes the accepted PC result (legacy clients check
  // for exact equality). The stored job is the authoritative staff-facing outcome.
  if (updated) {
    if (recordTicketEvents && process.env.AI_APPLY_AGENTS_ENABLED === "true" &&
        updated.lane === "ai_apply" && updated.policy_kind === "ats_preparation" &&
        updated.status === "needs_human" && result.missingQuestions?.length &&
        (result.reason === "missing_required_answers" || result.reason === "missing_verified_contact")) {
      scheduleAnswerChecks(updated.application_id, requestId);
    } else if (updated.lane === "ai_apply" && ["failed","needs_human"].includes(updated.status)) {
      await deliverAiApplyStaffNotices({applications:[updated.application_id]});
    }
    return { requestId, status: result.status, duplicate: false };
  }
  const replay = await queryOne(
    `SELECT q.id FROM browser_worker_queue_jobs q JOIN browser_worker_queue_workers w ON w.id = q.worker_id
     WHERE q.id = $1 AND w.credential_hash = $2 AND w.revoked_at IS NULL
       AND q.lease_token_hash = $3 AND q.result_hash = $4 AND q.status NOT IN ('queued','leased')`,
    [requestId, credential, lease, resultHash],
  );
  if (replay) return { requestId, status: result.status, duplicate: true };
  throw new BrowserWorkerQueueError(409, "Result conflicts with an expired, stale, or completed lease");
}

// A manual Review is a historical receipt, not continuing authorization to
// modify the form. Preserve that immutable result and issue a separate,
// freshly leased successor only when its exact scope is still current.
export async function reportReviewDraftLoss(request: Request, value: unknown, input: unknown) {
  const requestId = queueUuid(value, "request ID");
  const credential = workerHash(request);
  const body = queueObject(input, ["applicationId", "candidateId", "jobId", "profileVersion", "resumeVersionId", "exportId", "contentSha256", "reason", "reviewSession"]);
  const applicationId = queueUuid(body.applicationId, "application ID");
  const candidateId = queueUuid(body.candidateId, "candidate ID");
  const jobId = queueUuid(body.jobId, "job ID");
  const resumeVersionId = queueUuid(body.resumeVersionId, "resume version ID");
  const exportId = queueUuid(body.exportId, "export ID");
  const reviewSession = body.reviewSession === undefined ? null : queueUuid(body.reviewSession, "review session");
  if (reviewSession && body.reason !== "review_draft_unverified") throw new BrowserWorkerQueueError(400, "Invalid Review inventory reconciliation");
  if (typeof body.profileVersion !== "string" || !REFERENCE.test(body.profileVersion) ||
      typeof body.contentSha256 !== "string" || !/^[a-f0-9]{64}$/.test(body.contentSha256) ||
      (body.reason !== "review_draft_lost" && body.reason !== "review_draft_unverified")) {
    throw new BrowserWorkerQueueError(400, "Invalid Review draft-loss report");
  }
  await refreshAutomationSnapshot();
  if (!isAiApplyQueueEnabled()) throw new BrowserWorkerQueueError(409, "AI Apply is disabled");
  const aiPaused = await isAiApplyPaused();
  const routesEnabled = jobApplicationRoutesEnabled();
  const playbooksEnabled = portalPlaybooksEnabled();
  await assertPortalPlaybookSchemaReady();
  const intent = body.reason === "review_draft_lost" ? REVIEW_RECOVERY_PREFIX : REVIEW_UNVERIFIED_PREFIX;
  const successorKey = intent + requestId;
  const lostResult = {status:"needs_human", reason:body.reason === "review_draft_lost" ? "review_draft_recovery_unavailable" : "review_draft_unverified"};
  // The new scoped route and answer grants have their own release workflow.
  // A legacy Review loss cannot manufacture a new grant or discard its pin.
  const recoveryPermitted = body.reason === "review_draft_lost" && !aiPaused && !requirePortalAccess();
  const routePins = routesEnabled ? ["application_route_id", "application_route_version", "application_route_destination_url", "application_route_posting_key"] : [];
  const playbookPins = playbooksEnabled ? ["portal_profile_id", "portal_profile_key", "portal_playbook_id", "portal_playbook_version", "portal_playbook_required"] : [];
  const pins = [...routePins, ...playbookPins];
  const statement = `WITH prior AS MATERIALIZED (
    SELECT q.* FROM browser_worker_queue_jobs q JOIN browser_worker_queue_workers w ON w.id=q.worker_id
      WHERE q.id=$1 AND w.credential_hash=$2 AND w.revoked_at IS NULL
        AND ($15::uuid IS NULL OR (to_jsonb(w)->'lab_controls'->'reviewPresence'->>'sessionId'=$15::text
          AND (to_jsonb(w)->'lab_controls'->'reviewPresence'->>'checkedAt')::timestamptz>clock_timestamp()-interval '90 seconds'
          AND (to_jsonb(w)->'lab_controls'->'reviewPresence'->'missing') ? q.id::text
          AND q.candidate_id=ANY(w.advertised_candidate_ids)))
        AND q.application_id=$3 AND q.candidate_id=$4 AND q.job_id=$5 AND q.profile_version=$6
        AND q.resume_version_id=$7 AND q.export_id=$8 AND q.content_sha256=$9
        AND q.queue_lane='ai_apply' AND q.browser_policy->>'kind'='ats_preparation'
        AND q.status='prepared' AND q.result @> '{"status":"prepared","reason":"final_review_ready","manualReview":true}'::jsonb
      FOR SHARE OF w
    ), existing AS MATERIALIZED (
      SELECT s.id,s.idempotency_key,(s.status='queued' OR s.attempt>0 OR s.result->>'reason' NOT IN
        ('review_draft_recovery_unavailable','review_draft_unverified')) AS queued
        FROM prior q JOIN browser_worker_queue_jobs s ON s.requested_by=q.requested_by
        AND s.application_id=q.application_id AND s.candidate_id=q.candidate_id AND s.job_id=q.job_id AND s.worker_id=q.worker_id
        AND s.idempotency_key IN ('${REVIEW_RECOVERY_PREFIX}'||q.id::text,'${MANUAL_REVIEW_RECOVERY_PREFIX}'||q.id::text,'${REVIEW_UNVERIFIED_PREFIX}'||q.id::text)
    ), source AS MATERIALIZED (
      SELECT q.*, CASE WHEN $10 LIKE '${REVIEW_RECOVERY_PREFIX}%' AND q.idempotency_key LIKE 'ai:manual:%'
        THEN '${MANUAL_REVIEW_RECOVERY_PREFIX}'||q.id::text ELSE $10 END AS successor_key,
        ($11::boolean AND ${aiApplyQueueEnrollmentSql("q")} AND ${labProfileEnabled("w","q.candidate_id")}
        AND q.candidate_id=ANY(w.advertised_candidate_ids)
        AND ${preparationCapabilitySql("q.browser_policy")}=ANY(w.ats_preparation_origins)
        AND ${currentBrowserPolicySql("$12")}
        AND to_jsonb(q)->>'portal_access_id' IS NULL AND to_jsonb(q)->>'ai_answer_evidence' IS NULL
        AND ${routesEnabled ? "(q.application_route_id IS NULL OR w.application_route_support IS TRUE)" : "(to_jsonb(q)->>'application_route_id') IS NULL"}
        AND ${playbooksEnabled ? "TRUE" : "NOT COALESCE((to_jsonb(q)->>'portal_playbook_required')::boolean,false)"}
        AND jsonb_typeof(q.result->'reviewSnapshot')='array' AND jsonb_array_length(q.result->'reviewSnapshot')>0
        AND NOT (${reviewRecoveryMarker}) AND NOT EXISTS (
          SELECT FROM browser_worker_queue_jobs earlier WHERE earlier.application_id=q.application_id
            AND (earlier.idempotency_key LIKE '${REVIEW_RECOVERY_PREFIX}%' OR earlier.idempotency_key LIKE '${MANUAL_REVIEW_RECOVERY_PREFIX}%')
            AND earlier.created_at>COALESCE((SELECT max(e.created_at) FROM browser_worker_queue_routing_events e
              WHERE e.application_id=q.application_id AND e.reason='staff_reset' AND e.created_at<=q.completed_at),'-infinity'::timestamptz)
        )) AS can_retry
      FROM prior q JOIN browser_worker_queue_workers w ON w.id=q.worker_id ${BOUND_JOINS}
      CROSS JOIN LATERAL (SELECT q.completed_at) reviewed
      WHERE NOT EXISTS (SELECT FROM existing) AND ${browserQueueBoundSql()} AND ${reviewStillOwned}
        AND a.source_type IS DISTINCT FROM 'custom_interview'
        AND NOT EXISTS (SELECT FROM browser_worker_queue_jobs newer WHERE newer.application_id=q.application_id
          AND (newer.created_at,newer.id)>(q.created_at,q.id))
    ), inserted AS (
      INSERT INTO browser_worker_queue_jobs(application_id,candidate_id,job_id,worker_id,requested_by,idempotency_key,queue_lane,
        job_url,expected_dialog_heading,job_version,resume_revision,export_id,resume_version_id,content_sha256,byte_length,browser_policy,profile_version,
        status,completed_at,result,result_hash${pins.map(pin => `,${pin}`).join("")})
      SELECT application_id,candidate_id,job_id,worker_id,requested_by,successor_key,'ai_apply',job_url,expected_dialog_heading,job_version,resume_revision,
        export_id,resume_version_id,content_sha256,byte_length,browser_policy,profile_version,
        CASE WHEN can_retry THEN 'queued' ELSE 'needs_human' END,
        CASE WHEN NOT COALESCE(can_retry,false) THEN now() END, CASE WHEN NOT COALESCE(can_retry,false) THEN $13::jsonb END,
        CASE WHEN NOT COALESCE(can_retry,false) THEN $14 END${pins.map(pin => `,${pin}`).join("")}
      FROM source ON CONFLICT DO NOTHING RETURNING id,status='queued' AS queued
    ) SELECT id AS "requestId", CASE WHEN queued THEN 'queued' ELSE 'needs_human' END AS status, false AS duplicate, true AS same_intent FROM inserted
      UNION ALL SELECT id,CASE WHEN queued THEN 'queued' ELSE 'needs_human' END,true,
        idempotency_key=$10 OR ($10 LIKE '${REVIEW_RECOVERY_PREFIX}%' AND idempotency_key='${MANUAL_REVIEW_RECOVERY_PREFIX}'||$1::text) FROM existing`;
  const connection = sql();
  const [, rows] = await connection.transaction<{requestId:string;status:"queued"|"needs_human";duplicate:boolean;same_intent:boolean}[]>([
    connection.query("SELECT id FROM applications WHERE id=$1 FOR UPDATE", [applicationId]),
    connection.query(statement, [requestId,credential,applicationId,candidateId,jobId,body.profileVersion,resumeVersionId,exportId,
      body.contentSha256,successorKey,recoveryPermitted,JSON.stringify(configuredBrowserRoutePolicies()),JSON.stringify(lostResult),sha(JSON.stringify(lostResult)),reviewSession]),
  ]);
  const row = rows[0];
  if (!row || !row.same_intent) throw new BrowserWorkerQueueError(409, "Review draft report conflicts with the current ticket or worker scope");
  if (row.status === "needs_human" && !row.duplicate) await deliverAiApplyStaffNotices({applications:[applicationId]});
  return {requestId:row.requestId,status:row.status,duplicate:row.duplicate};
}

// A server-side historical receipt does not prove a browser tab is still
// available. The owning worker publishes only native grouping acknowledgments
// and receives its own unresolved, exact-profile historical review bindings.
// Store bounded transient presence separately from the lab's staff controls.
export async function reconcileReviewInventory(request: Request, input: unknown) {
  const credential = workerHash(request);
  const body = queueObject(input, ["profiles", "sessionId", "tracked", "ready", "closed"]);
  const profiles = registeredProfiles({ profiles:body.profiles });
  const sessionId = queueUuid(body.sessionId, "review session");
  const ids = (value:unknown) => {
    if (!Array.isArray(value) || value.length>400) throw new BrowserWorkerQueueError(400,"Invalid Review inventory");
    const result=value.map(id=>queueUuid(id,"review request ID"));
    if (new Set(result).size!==result.length) throw new BrowserWorkerQueueError(400,"Duplicate Review request ID");
    return result;
  };
  const tracked=ids(body.tracked), ready=ids(body.ready);
  if (body.closed!==undefined && typeof body.closed!=="boolean" || body.closed===true && (tracked.length||ready.length))
    throw new BrowserWorkerQueueError(400,"Invalid Review inventory shutdown");
  if (ready.some(id=>!tracked.includes(id))) throw new BrowserWorkerQueueError(400,"Untracked Review acknowledgement");
  const row=await queryOne<{untracked:unknown[]}>(`WITH supplied AS MATERIALIZED (
    SELECT * FROM jsonb_to_recordset($2::jsonb) p("candidateId" uuid,"profileVersion" text)
  ), eligible AS MATERIALIZED (
    SELECT q.id,q.application_id,q.candidate_id,q.job_id,q.resume_version_id,q.export_id,q.content_sha256,q.profile_version
    FROM browser_worker_queue_jobs q JOIN browser_worker_queue_workers w ON w.id=q.worker_id
    JOIN supplied p ON p."candidateId"=q.candidate_id AND p."profileVersion"=q.profile_version
    ${BOUND_JOINS}
    CROSS JOIN LATERAL (SELECT q.completed_at) reviewed
    WHERE w.credential_hash=$1 AND w.revoked_at IS NULL AND q.candidate_id=ANY(w.advertised_candidate_ids)
      AND q.queue_lane='ai_apply' AND q.browser_policy->>'kind'='ats_preparation'
      AND q.status='prepared' AND q.result @> '{"status":"prepared","reason":"final_review_ready","manualReview":true}'::jsonb
      AND ${browserQueueBoundSql()} AND ${reviewStillOwned} AND a.source_type IS DISTINCT FROM 'custom_interview'
      AND NOT EXISTS (SELECT FROM browser_worker_queue_jobs newer WHERE newer.application_id=q.application_id
        AND (newer.created_at,newer.id)>(q.created_at,q.id))
  ), missing AS MATERIALIZED (
    SELECT * FROM eligible e WHERE NOT($6) AND NOT(e.id=ANY($4::uuid[])) ORDER BY e.id LIMIT 50
  ), owner AS (
    UPDATE browser_worker_queue_workers w SET lab_controls=jsonb_set(w.lab_controls,'{reviewPresence}',
      jsonb_build_object('sessionId',$3::uuid,'checkedAt',CASE WHEN $6 THEN clock_timestamp()-interval '91 seconds' ELSE clock_timestamp() END,
        'ready',coalesce((SELECT jsonb_agg(e.id) FROM eligible e WHERE e.id=ANY($5::uuid[])),'[]'::jsonb),
        'missing',coalesce((SELECT jsonb_agg(e.id) FROM missing e),'[]'::jsonb)))
    WHERE w.credential_hash=$1 AND w.revoked_at IS NULL
      AND (w.lab_controls->'reviewPresence'->>'sessionId' IS NULL OR
        w.lab_controls->'reviewPresence'->>'sessionId'=$3::text OR
        (w.lab_controls->'reviewPresence'->>'checkedAt')::timestamptz<=clock_timestamp()-interval '90 seconds')
    RETURNING w.id
  ) SELECT coalesce((SELECT jsonb_agg(detail) FROM (
      SELECT jsonb_build_object('requestId',e.id,'applicationId',e.application_id,'candidateId',e.candidate_id,
        'jobId',e.job_id,'profileVersion',e.profile_version,'resumeVersionId',e.resume_version_id,'exportId',e.export_id,
        'contentSha256',e.content_sha256) AS detail FROM missing e
    ) records),'[]'::jsonb) AS untracked FROM owner`,
  [credential,JSON.stringify(profiles),sessionId,tracked,ready,body.closed===true]);
  if(!row)throw new BrowserWorkerQueueError(409,"Review inventory belongs to a different active worker session");
  return row;
}
