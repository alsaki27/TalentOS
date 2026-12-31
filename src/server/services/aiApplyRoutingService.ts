import { questionPreflight, type QuestionPreflight } from "./aiApplyQuestionPreflight";
import { visualCandidates, visualCandidateSql } from "./visualCasePreview";
import { caseReleaseEnabled, glassdoorEvidenceSql, portalAccessEnabled, requirePortalAccess, portalPermission, routingPortalPermission, permissionSourceSql, reviewedGenericPreparationEnabled } from "./portalPermission";
import { enabledLabCount, labCapacity, labPreparationProfileFree, labPreparationSlot, labProfileEnabled } from "./labControlSql";
import { recheckDuplicateSql, rosterCandidateSql, rosterLabSql } from "./aeReturnPolicy";
import { aiLeaseCapacitySql } from "./browserWorkerQueueService";
import { TEMPORARY_RESUME_PDF_PROVIDER } from "../storage/approvedResumePdfStorage";
import { preparationCapabilitySql } from "./browserWorkerEmployerPolicy";
import { createHash } from "node:crypto";
import { BROWSER_QUEUE_JOB_URL_SQL } from "@/lib/browserWorkerQueuePosting";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { parseAiApplyQueueFilters, type AiApplyQueueFilters } from "@/lib/aiApplyQueueFilters";
import { AI_APPLY_MANUAL_REASONS } from '@/lib/aiApplyStaffHandoff';
import { deliverAiApplyStaffNotices } from "./aiApplyStaffNotifications";
import { answerChecksEnabled } from "./aiApplyAgents/answerHandoff";
import { aiApplyEnrollmentSql, aiApplyQueueEnrollmentSql } from "./aiApplyEnrollment";
import { scopedQuestionsEnabled, answerEvidenceSql, browserGrantRetrySql, currentAiBlockSql, type AiApplyRecovery } from "./aiApplyRecoveryEvidence";
import { browserPolicySiteJoin, configuredAtsPreparationPolicies, configuredBrowserRoutePolicies, employerJobUrlSql, linkedInBrowserEnabled } from "./browserWorkerEmployerPolicy";
import { applicationRouteUrlSql, jobApplicationRoutesEnabled, jobApplicationRouteJoinSql, verifiedExternalRoutesOnly } from "./jobApplicationRouteProjection";
import { discoveryIntake } from "./portalDiscoveryIntake";
import { scopedBoardPath } from "./portalAccessPolicy";
import { jobApplicationRouteObservationsEnabled, ensureJobApplicationRouteCase } from "./jobApplicationRouteService";
import { query, queryOne, sql } from "@/server/db/neon";
import { BrowserWorkerQueueError, browserQueueSnapshotSql as snapshot, pcCompletingAiSubmissionSql, isAtsPreparationOnly, preparationScope, registeredAtsPreparationOrigins, registeredBrowserOrigins, workerHash } from "./browserWorkerQueueService";
import { aiApplyStateJoins, aiHandoffEventId, aiApplyHasAssignedActivity, aiApplyManualTakeoverSql, aiApplyNeedsAttention, canResetAnswerHandoffSql } from "../repositories/aiApplyQueueProjection";
import { easyApplyProjectionSql } from "../repositories/jobEasyApplyRepository";
import { aeQueueScopeSql, museStuckHeldSql, museStuckSql } from "../repositories/museStuckSql";
import { aiApplyQueueFilterSql } from "../repositories/aiApplyQueueFiltersSql";
import { isAiApplyPaused, refreshAutomationSnapshot } from "./automationControls";
import { emitTicketEventFromRows, isTicketEventRecordingAvailable } from "./aiApplyAgents/ticketEvents";
import { approvedPdfDiagnosticMessages, recoverMissingApprovedPdf } from "./recoverMissingApprovedPdf";
import { ticketResumeEvidence } from "./ticketResumeEvidence";
import { deskPolicies, deskRowsSql } from "./applyDeskSql";

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const activityTimestamp = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
function checkTicket(id: unknown): asserts id is string {
  if (!isAiApplyQueueEnabled()) throw new BrowserWorkerQueueError(404, "AI Apply Queue is disabled");
  if (typeof id !== "string" || !uuid.test(id)) throw new BrowserWorkerQueueError(400, "Invalid application ID");
}

// Verified-external dispatch keeps the posting's ordinary policies for a ticket
// with no verified route. A route URL falls back to any posting URL there, so
// LinkedIn also has to check that the posting really is a LinkedIn job.
const routeless = "application_route.id IS NULL";
const routelessLinkedIn = `${routeless} AND ${BROWSER_QUEUE_JOB_URL_SQL} IS NOT NULL`;

// Backlog discovery and staff-reset pickup choose a ticket before routing it, so
// they must judge what routing would queue: with verified-external routes that is
// the verified destination, not the saved board posting. Other modes are unchanged.
export function pickupRoute(binding: string) {
  if (!verifiedExternalRoutesOnly()) return { external: false, join: browserPolicySiteJoin(binding) };
  return { external: true, join: `${jobApplicationRouteJoinSql()} ${browserPolicySiteJoin(binding,
    applicationRouteUrlSql("j", "application_route"), true, routelessLinkedIn, routeless)}` };
}

export async function listAiApplyCandidateWorkers(applicationId: string, manualSelection = false) {
  checkTicket(applicationId);
  const routesEnabled = jobApplicationRoutesEnabled();
  const externalOnly = verifiedExternalRoutesOnly();
  const sites = routesEnabled && !externalOnly ? configuredAtsPreparationPolicies() : configuredBrowserRoutePolicies();
  const browserEnabled = sites.length > 0 || linkedInBrowserEnabled();
  const routeJoin = jobApplicationRouteJoinSql();
  const routeUrl = routesEnabled ? applicationRouteUrlSql("j", "application_route") : undefined;
  return { workers: await query<{ id: string; label: string }>(
    `SELECT w.id, w.label FROM applications a JOIN browser_worker_queue_workers w
       ON w.revoked_at IS NULL AND a.candidate_id = ANY(w.advertised_candidate_ids) AND ${labProfileEnabled("w","a.candidate_id")}
     JOIN jobs j ON j.id=a.job_id
     ${routeJoin} ${browserEnabled ? browserPolicySiteJoin("$2", routeUrl, !routesEnabled || externalOnly,
       externalOnly ? routelessLinkedIn : "TRUE", externalOnly ? routeless : undefined) : ""}
     WHERE a.id = $1 AND ${manualSelection ? "TRUE" : aiApplyEnrollmentSql("a")} ${routesEnabled ? `AND (${externalOnly ? "application_route.id IS NULL OR" : ""} (w.application_route_support IS TRUE AND w.last_seen_at>now()-interval '5 minutes'
       AND application_route.destination_status='verified' AND application_route.route_kind IN ('board_native','direct_site','external')
       AND ${routeUrl} IS NOT NULL AND site.policy->>'kind'='ats_preparation'))` : ""} ${browserEnabled ? `AND ((${linkedInBrowserEnabled() && (!routesEnabled || externalOnly) ? `site.policy IS NULL AND ${BROWSER_QUEUE_JOB_URL_SQL} IS NOT NULL${externalOnly ? " AND application_route.id IS NULL" : ""}` : "FALSE"})
       OR (site.policy->>'kind'='ats_preparation' AND ${preparationCapabilitySql("site.policy")}=ANY(w.ats_preparation_origins))
       OR (site.policy->>'kind' IS DISTINCT FROM 'ats_preparation' AND site.policy->>'origin'=ANY(w.browser_submission_origins)))` : ""}
     ORDER BY w.label,w.id`, [applicationId,...(browserEnabled ? [JSON.stringify(sites)] : [])]) };
}

type RouteResult = { questionPreflight?: QuestionPreflight; status: string; requestId: string | null; reason: string | null; resetEventId?: string | null; error?: string };
const recoveryMessages = {
  ...approvedPdfDiagnosticMessages,
  missing_proof: "TalentOS could not verify the selected résumé’s approval, version and export together. Check the approved version in Studio.",
  content_changed: "The saved résumé content differs from the approved version. Review the current version in Studio.",
  render_failed: "TalentOS could not print and validate the saved résumé. Check the Studio preview before retrying.",
  pdf_changed: "The PDF made from the saved résumé differs from the approved file. Restore the original PDF or review a new export in Studio.",
  storage_unavailable: "TalentOS could not store and verify the approved résumé. Check PDF storage before retrying.",
  ticket_changed: "The ticket or its approved export changed during recovery. Refresh the ticket before retrying.",
  unavailable: "The approved PDF recovery check failed. Please retry or check the approved export in Studio.",
};
async function scopedBoardStop(applicationId:string, manual=false, record=false) {
  if (!portalAccessEnabled()) return null;
  const row = await queryOne<{source:string; key:string|null; kind:string|null; verified:boolean; destination:string|null;
    status:string|null}>(`SELECT src.url AS source,job_application_posting_key(src.url) AS key,r.route_kind AS kind,
      r.destination_url AS destination,r.destination_status AS status,
      (r.source_url=src.url AND r.destination_status='verified' AND ${glassdoorEvidenceSql("r")} AND
        ((r.evidence_source='staff_review' AND r.observation_method='staff_review') OR
         (r.evidence_source='background_verifier' AND r.observation_method=CASE WHEN r.route_kind='board_native'
            THEN 'verified_native_form_on_posting' ELSE 'verified_final_main_frame_url' END))
        AND NOT EXISTS (SELECT FROM job_application_route_cases c WHERE c.route_id=r.id AND c.status IN ('open','assigned')
          AND c.reason_code NOT IN ('application_route_platform_not_qualified','application_route_worker_unavailable',
            'application_route_duplicate'))) IS TRUE AS verified
    FROM applications a JOIN jobs j ON j.id=a.job_id JOIN candidates c ON c.id=a.candidate_id
    CROSS JOIN LATERAL (SELECT coalesce(nullif(btrim(j.source_url),''),nullif(btrim(j.apply_url),'')) AS url) src
    LEFT JOIN job_application_routes r ON r.job_id=a.job_id AND r.posting_key=job_application_posting_key(src.url)
    WHERE a.id=$1 AND ${manual ? "TRUE" : aiApplyEnrollmentSql("a")}
      AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'
      AND a.status IN ('ready_for_application','assigned','in_progress','stacked') AND a.source_type IS DISTINCT FROM 'custom_interview'
      AND c.status='active' AND c.pipeline_stage='applying' AND j.is_active IS TRUE
      AND a.applied_at IS NULL AND a.ae_applied_at IS NULL AND NOT (${aiApplyManualTakeoverSql("a")})`,[applicationId]);
  if (!row?.source) return null;
  const path=scopedBoardPath(row.source,row.key,row.kind,row.verified,row.destination);
  if (path==='closed') return 'application_route_closed';
  if (path==='review') {
    if (record && row.key && jobApplicationRouteObservationsEnabled()) {
      const reason=row.status==='verified'?'application_route_platform_not_qualified':'application_route_unresolved';
      await persistCentralRouteCase(applicationId,reason);
    }
    return 'application_route_unresolved';
  }
  return path==='employer' ? null : path;
}

const identityReasons = new Set(["application_route_duplicate", "application_route_identity_review"]);

// Recheck on mutation. Preserve assigned reviewers and any more specific open
// evidence. A changed route may no longer join through the current source URL.
async function recordIdentityHold(applicationId:string, manual:boolean) {
  const result = await queryOne<{reason:string}>(`WITH held AS MATERIALIZED (
    SELECT r.id AS route_id,r.job_id,r.posting_key,ai_apply_route_issue(a.id) AS reason
    FROM applications a JOIN ai_apply_portal_grants g ON g.application_id=a.id AND g.revoked_at IS NULL
    JOIN job_application_routes r ON r.id=g.route_id AND r.job_id=g.job_id
    WHERE a.id=$1 AND ${manual ? "TRUE" : aiApplyEnrollmentSql("a")}
      AND a.candidate_id=g.candidate_id AND a.job_id=g.job_id
      AND COALESCE(a.application_stage,a.ae_stage)='ready_for_application'
      AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
      AND NOT ${aiApplyManualTakeoverSql("a")}
      AND r.route_kind<>'closed'
  ), reopened AS (
    INSERT INTO job_application_route_cases AS c(route_id,job_id,posting_key,reason_code)
      SELECT route_id,job_id,posting_key,reason FROM held WHERE reason IS NOT NULL
    ON CONFLICT (route_id) DO UPDATE SET status=CASE WHEN c.owner_user_id IS NULL THEN 'open' ELSE 'assigned' END,
      reason_code=EXCLUDED.reason_code,resolved_at=NULL,updated_at=now()
      WHERE c.status IN ('resolved','rejected')
  ) SELECT reason FROM held WHERE reason IS NOT NULL`,[applicationId]);
  return result?.reason;
}

const centralRouteReasons = new Set(["application_route_unresolved", "application_route_platform_not_qualified", "application_route_worker_unavailable"]);

async function persistCentralRouteCase(applicationId: string, reason: string) {
  const context = await queryOne<{ jobId: string; sourceObservationId: string; platformId: string | null; routeKind: string | null; workerFamily: string | null }>(`
    SELECT j.id AS "jobId",o.id AS "sourceObservationId",r.destination_platform_id AS "platformId",
      r.route_kind AS "routeKind",p.worker_family AS "workerFamily"
    FROM applications a JOIN jobs j ON j.id=a.job_id
    JOIN candidates c ON c.id=a.candidate_id
    -- The source observation writer derives identity only from the exact saved
    -- primary posting URL; invalid/search URLs produce no observation or case.
    JOIN LATERAL record_job_source_observation(j.id,
      COALESCE(NULLIF(BTRIM(j.source_url),''),NULLIF(BTRIM(j.apply_url),'')),j.source,false) seeded ON true
    JOIN job_source_observations o ON o.id=seeded.source_observation_id AND o.posting_key=seeded.observed_posting_key
    LEFT JOIN job_application_routes r ON r.job_id=j.id AND r.posting_key=seeded.observed_posting_key
    LEFT JOIN job_platforms p ON p.id=r.destination_platform_id
    WHERE a.id=$1 AND j.is_active IS TRUE AND c.status='active' AND c.pipeline_stage='applying'
      AND COALESCE(a.application_stage,a.ae_stage)='ready_for_application'
      AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
      AND a.status IN ('ready_for_application','assigned','in_progress','stacked')
      AND CASE $2::text WHEN 'application_route_unresolved' THEN (r.id IS NULL OR r.destination_status<>'verified')
        ELSE r.destination_status='verified' END
    ORDER BY (o.source_url=COALESCE(NULLIF(BTRIM(j.source_url),''),NULLIF(BTRIM(j.apply_url),''))) DESC,
      o.first_observed_at,o.id LIMIT 1`, [applicationId,reason]);
  if (!context) throw new BrowserWorkerQueueError(409,
    "application_route_state_changed_or_posting_identity_unavailable: the ticket or exact saved posting no longer qualifies for route review");
  const caseRow = await ensureJobApplicationRouteCase(context.jobId, context.sourceObservationId,
    reason as "application_route_unresolved" | "application_route_platform_not_qualified" | "application_route_worker_unavailable",
    { platformId: context.platformId, workerFamily: context.workerFamily, routeKind: context.routeKind, reason });
  if (!caseRow) throw new BrowserWorkerQueueError(503, "The central application route case could not be recorded");
}

export type AiApplyResetExpected = { runId: string | null; createdAt: string };
type BulkResetView = "ai_apply" | "ai_apply_history" | "ai_apply_attention" | "ai_apply_easy"
  | "ae_open" | "ae_attention" | "ae_stuck";
type ResetRouteContext = AiApplyResetExpected & {
  dispatching?: boolean;
  bulk?: { view: BulkResetView; cutoff: string; filters: AiApplyQueueFilters; assignedTo?: string; answerEvidence?: string };
};
const BULK_RESET_BATCH_SIZE = 25;
const bulkViews = new Set<string>(["ai_apply", "ai_apply_history", "ai_apply_attention", "ai_apply_easy",
  "ae_open", "ae_attention", "ae_stuck"]);
const activityId = `(CASE WHEN ai_issue.application_id IS NOT NULL THEN (${aiHandoffEventId}) ELSE ai_job.id END)`;
const activityCreatedAt = "coalesce(ai_issue.created_at,ai_job.created_at)";
const bulkResetJoins = "JOIN jobs j ON j.id=a.job_id LEFT JOIN candidates c ON c.id=a.candidate_id";
// Manual Review projects as needs_human. Require the explicit Review reached
// filter to include these drafts in a bulk reset, even after the lease expires.
function bulkResetActivity(view: BulkResetView, filters: AiApplyQueueFilters) {
  const predicates = {
    ai_apply: "FALSE",
    ai_apply_history: aiApplyHasAssignedActivity,
    ai_apply_attention: aiApplyNeedsAttention,
    ai_apply_easy: `(${easyApplyProjectionSql()}->>'mode') = 'native'`,
    // AE Queue tabs. They need the candidate joined as "c", which bulkResetJoins does.
    ae_open: `${aeQueueScopeSql} AND ${aiApplyHasAssignedActivity}`,
    ae_attention: `${aeQueueScopeSql} AND ${aiApplyNeedsAttention}`,
    ae_stuck: `${aeQueueScopeSql} AND ${museStuckSql("a")}`,
  };
  const routingBlock = view === "ai_apply_attention" || view === "ai_apply_easy" ? `OR (ai_state.status='routing_blocked'
    AND ai_issue.reason NOT IN ('manual_takeover','review_handoff_pending') AND (${aiHandoffEventId}) IS NOT NULL)` : "";
  return `(${predicates[view]}) AND ((ai_state.status IN ('needs_human','failed') AND ai_job.worker_id IS NOT NULL
    AND ai_job.status IN ('needs_human','failed','prepared')) ${routingBlock}) AND ai_attempt.request_id IS NULL
    ${filters.action === "prepared" ? "" : `AND (ai_job.status='prepared' AND ai_job.result @> '{"manualReview":true}'::jsonb) IS NOT TRUE`}
    AND COALESCE(a.application_stage,a.ae_stage)='ready_for_application' AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
    AND a.status IN ('ready_for_application','assigned','in_progress','stacked') AND a.source_type IS DISTINCT FROM 'custom_interview'
    AND NOT (${aiApplyManualTakeoverSql("a")}) AND ${aiApplyEnrollmentSql("a")}`;
}

export async function resetAiApplyActivity(applicationId: string, actor: string, expected: AiApplyResetExpected, workerId: string | null = null): Promise<RouteResult> {
  checkTicket(applicationId);
  if (!expected || typeof expected !== "object" || Array.isArray(expected) ||
      Object.keys(expected).some(key => key !== "runId" && key !== "createdAt") ||
      (expected.runId !== null && (typeof expected.runId !== "string" || !uuid.test(expected.runId))) ||
      typeof expected.createdAt !== "string" ||
      !activityTimestamp.test(expected.createdAt) ||
      !Number.isFinite(Date.parse(expected.createdAt))) {
    throw new BrowserWorkerQueueError(400, "Refresh the activity before resetting it.");
  }
  return resetAiApplyActivityVersion(applicationId, actor, expected, workerId);
}

function resetAiApplyActivityVersion(applicationId: string, actor: string, expected: ResetRouteContext, workerId: string | null) {
  const version = createHash("sha256").update(JSON.stringify([
    applicationId.toLowerCase(), expected.runId?.toLowerCase() ?? null, expected.createdAt, workerId,
    ...(expected.bulk ? [expected.bulk.cutoff, ...(expected.bulk.view === "ai_apply_history" ? [] : [expected.bulk.view])] : []),
  ])).digest("hex");
  return routeAiApplyTicket(applicationId, actor, "reset:" + version, workerId, false, false, undefined, expected);
}

export async function resetAllAiApplyActivities(actor: string, cursor: string | null, requestedView: string | null = null,
  filters: AiApplyQueueFilters = parseAiApplyQueueFilters(new URLSearchParams()), assignedTo?: string) {
  if (!isAiApplyQueueEnabled()) throw new BrowserWorkerQueueError(404, "AI Apply Queue is disabled");
  if (!uuid.test(actor)) throw new BrowserWorkerQueueError(400, "Invalid reset requester");
  const view = (requestedView ?? "ai_apply_history") as BulkResetView;
  if (!bulkViews.has(view)) throw new BrowserWorkerQueueError(400, "Invalid bulk reset view");
  const parts = cursor?.split("/") ?? [];
  const isFiltered = Object.values(filters).some(Boolean);
  const filterScope = createHash("sha256").update(JSON.stringify([actor, filters])).digest("hex");
  // Older cursors were issued for unfiltered lists only.
  const [cursorView, cutoff = null, after = null, cursorScope, extra] = parts.length === 2 ? ["ai_apply_history", ...parts] : parts;
  if (cursor !== null && (cursorView !== view || !after || !uuid.test(after) || !cutoff ||
      !activityTimestamp.test(cutoff) || !Number.isFinite(Date.parse(cutoff)) || extra !== undefined ||
      (cursorScope === undefined ? isFiltered : cursorScope !== filterScope))) {
    throw new BrowserWorkerQueueError(400, "Invalid bulk reset cursor for this view and filters");
  }
  const skippedReasons: Record<string, number> = {};
  if (view === "ai_apply") return { resetCount: 0, skippedCount: 0, failedCount: 0, nextCursor: null, skippedReasons };

  const values: unknown[] = [BULK_RESET_BATCH_SIZE + 1, actor, cutoff, after];
  const filter = aiApplyQueueFilterSql(filters, values, "settings.cutoff");
  const needsAnswers = filters.action === "needs_answers";
  const activities = await query<{ applicationId: string; runId: string; createdAt: string; cutoff: string;
    candidateId:string; answerEvidence?:string }>(`
    SELECT a.id AS "applicationId", ${activityId} AS "runId", to_jsonb(${activityCreatedAt})#>>'{}' AS "createdAt",
      to_jsonb(settings.cutoff)#>>'{}' AS cutoff, a.candidate_id AS "candidateId"
      ${needsAnswers ? `, ${answerEvidenceSql("a.candidate_id")} AS "answerEvidence"` : ""}
    FROM applications a ${bulkResetJoins} ${aiApplyStateJoins(await answerChecksEnabled())}
    CROSS JOIN (SELECT LEAST($3::timestamptz, statement_timestamp()) AS cutoff) settings
    WHERE ${bulkResetActivity(view, filters)} AND EXISTS (SELECT FROM profiles p WHERE p.user_id=$2 AND p.is_active)
      ${needsAnswers && assignedTo ? `AND a.assigned_to_user_id=$${values.push(assignedTo)}::uuid` : ""}
      AND ($4::uuid IS NULL OR a.id > $4::uuid) AND ${activityCreatedAt} <= settings.cutoff
      AND CASE WHEN ai_issue.application_id IS NOT NULL THEN ai_issue.created_at WHEN ai_job.status = 'prepared' THEN ai_job.lease_expires_at
        ELSE COALESCE(ai_job.completed_at, ai_job.created_at) END <= settings.cutoff
      ${filter}
    ORDER BY a.id LIMIT $1`, values);
  const batch = activities.slice(0, BULK_RESET_BATCH_SIZE);
  const last = batch.at(-1);
  const nextCursor = activities.length > batch.length && last ? `${view}/${last.cutoff}/${last.applicationId}/${filterScope}` : null;
  const pendingQuestions = needsAnswers
    ? await (await import("./aiApplyTicketAnswers")).getAiTicketQuestionsForApplications(
      batch.map(item => item.applicationId), assignedTo, { questionsOnly: true })
    : null;

  const resetApplications: string[] = [];
  let failedCount = 0;
  const skipped = (reason: string) => { skippedReasons[reason] = (skippedReasons[reason] ?? 0) + 1; };
  for (const { applicationId, runId, createdAt, cutoff, candidateId, answerEvidence } of batch) {
    const pending = pendingQuestions?.get(applicationId);
    if (needsAnswers && (!answerEvidence || !pending?.questions.length || pending.runId !== runId || pending.candidateId !== candidateId)) {
      skipped("answers_already_resolved");
      continue;
    }
    try {
      const result = await resetAiApplyActivityVersion(applicationId, actor, { runId, createdAt,
        bulk: { view, cutoff, filters, ...(needsAnswers ? { assignedTo, answerEvidence } : {}) } }, null);
      if (!result.reason && result.resetEventId) resetApplications.push(applicationId);
      else skipped(result.reason ?? "staff_handoff_changed");
    } catch (error) {
      // The original version may lose eligibility while another request changes this ticket.
      if (error instanceof BrowserWorkerQueueError && [403, 404, 409].includes(error.status)) {
        skipped(error.status === 403 ? "pilot_not_enrolled" : "staff_handoff_changed");
        continue;
      }
      failedCount++;
      console.error("[AI Apply] Bulk activity reset failed", (error as { code?: string })?.code ?? "unknown");
    }
  }
  if (resetApplications.length) await deliverAiApplyStaffNotices({ applications: resetApplications });
  return { resetCount: resetApplications.length, skippedCount: batch.length - resetApplications.length - failedCount, failedCount, nextCursor, skippedReasons };
}

// Keep the diagnostic path outside all routing mutations, locks and PDF recovery.
// A preview has no idempotency key or pending handoff actor to consume.
async function buildRoutingDecision(applicationId: string, request: {actor: string; key: string; accessId?: string} | null,
  workerId: string | null = null, pendingOnly = true, requireLinkedInSubmission = false, recovery?: AiApplyRecovery,
  reset?: ResetRouteContext, eventActorType: "ae" | "system" = "system", atsOrigins?: readonly string[], manualSelection = false) {
  const mixedGenericProfile = reviewedGenericPreparationEnabled() && (await routingPortalPermission(applicationId)).required;
  const routesEnabled = jobApplicationRoutesEnabled();
  const externalOnly = verifiedExternalRoutesOnly();
  const routeJoin = jobApplicationRouteJoinSql();
  const routeUrl = routesEnabled ? applicationRouteUrlSql("j", "application_route") : undefined;
  // Canonical route dispatch is prepare-only and requires the existing reviewed
  // ATS policy for that exact destination. Legacy dispatch keeps its old policy set.
  const employerSites = routesEnabled && !externalOnly ? configuredAtsPreparationPolicies() : configuredBrowserRoutePolicies();
  const employerEnabled = employerSites.length > 0 || linkedInBrowserEnabled();
  const siteJoin = employerEnabled ? browserPolicySiteJoin("$6", routeUrl, !routesEnabled || externalOnly,
    externalOnly ? routelessLinkedIn : "TRUE", externalOnly ? routeless : undefined) : "";
  const legacyUrl = employerEnabled ? `(CASE WHEN site.policy->>'kind'='linkedin_easy_apply' THEN ${BROWSER_QUEUE_JOB_URL_SQL}
    ELSE ${employerJobUrlSql("site.policy")} END)` : BROWSER_QUEUE_JOB_URL_SQL;
  const routedUrl = routesEnabled
    ? employerEnabled ? `(CASE WHEN application_route.destination_status='verified' AND site.policy->>'kind'='ats_preparation'
        THEN ${employerJobUrlSql("site.policy", routeUrl ?? "NULL::text")} END)` : "NULL::text"
    : legacyUrl;
  const url = externalOnly ? `(CASE WHEN application_route.id IS NULL THEN ${legacyUrl} ELSE ${routedUrl} END)` : routedUrl;
  const routeDestination = externalOnly ? `(CASE WHEN application_route.id IS NOT NULL THEN ${url} END)` : url;
  const params: unknown[] = [applicationId, request?.actor ?? null, request ? `ai:${manualSelection ? "manual:" : ""}${request.key}` : null, workerId, !!request && pendingOnly,
    ...(employerEnabled ? [JSON.stringify(employerSites)] : [])];
  const ticketEnrollment = manualSelection ? "TRUE" : aiApplyEnrollmentSql("a");
  const poolReset = Boolean(reset && !reset.dispatching && workerId === null);
  const bulkReset = reset?.bulk;
  const bulkFilter = bulkReset
    ? aiApplyQueueFilterSql(bulkReset.filters, params,
      bulkReset.filters.timeline ? `$${params.push(bulkReset.cutoff)}::timestamptz` : undefined)
    : "";
  // An approval or reassignment may land while an earlier ticket in the same
  // batch is being reset. Recheck the evidence in the existing write guard.
  const answerGuard = bulkReset?.answerEvidence
    ? `AND ai_job.candidate_id=a.candidate_id AND ${answerEvidenceSql("a.candidate_id")}=$${params.push(bulkReset.answerEvidence)}
        ${bulkReset.assignedTo ? `AND a.assigned_to_user_id=$${params.push(bulkReset.assignedTo)}::uuid` : ""}`
    : "";
  const manualReasons = reset ? null : '$' + params.push(AI_APPLY_MANUAL_REASONS);
  const checkAnswers = !!reset && await answerChecksEnabled();
  const singleReset = `ai_state.status IN ('needs_human','failed','routing_blocked')
    AND (ai_issue.reason IS DISTINCT FROM 'review_handoff_pending' OR ${canResetAnswerHandoffSql})`;
  const resetSelection = (run: string, created: string) => `SELECT 1 FROM applications a
    ${bulkReset ? bulkResetJoins : ""} ${aiApplyStateJoins(checkAnswers)}
    WHERE a.id=$1 AND ${reset?.dispatching ? "ai_issue.reason='staff_reset_waiting_worker'" : bulkReset ? bulkResetActivity(bulkReset.view, bulkReset.filters) : singleReset}
      AND ${activityId} IS NOT DISTINCT FROM ${run}::uuid
      AND ${activityCreatedAt}=${created}::timestamptz
      ${bulkFilter} ${answerGuard}`;
  let selectedReset = "";
  let resetRunBinding = "NULL";
  if (reset) {
    const run = "$" + params.push(reset.runId), created = "$" + params.push(reset.createdAt);
    resetRunBinding = run;
    selectedReset = resetSelection(run, created);
  }
  const recordTicketEvents = !!request && await isTicketEventRecordingAvailable();
  const isAutomaticRecovery = eventActorType === "system" || Boolean(recovery || reset?.dispatching);
  let recoveryGate = "";
  let grantProfile = "";
  let restoredParameter = 0;
  if (recovery) {
    const run = "$" + params.push(recovery.runId), reason = "$" + params.push(recovery.reason);
    const facts = recovery.answerEvidence ? `AND ${answerEvidenceSql("b.candidate_id")}=$${params.push(recovery.answerEvidence)}` : "";
    if (recovery.grantProfileVersion) grantProfile = "$" + params.push(recovery.grantProfileVersion);
    const grant = grantProfile ? `AND ${browserGrantRetrySql("old", "b.reason")}
          AND old.worker_id=$4 AND old.requested_by=$2 AND old.profile_version=${grantProfile}
          AND old.browser_policy IS NOT NULL AND old.expected_dialog_heading=s.heading
          AND old.resume_version_id=s.version_id AND old.resume_revision=s.revision AND old.byte_length=s.file_size_bytes` : "";
    // A lost archive breaks the normal source join. Only the exact previous
    // ATS snapshot can reach the repair preflight. The original export ID may
    // requeue only after this request has verified and published its bytes.
    let missingSnapshot = "", restoredSnapshot = "";
    if (recovery.reason === "approved_pdf_unavailable" && workerId && employerEnabled && eventActorType === "ae"
        && !grantProfile && !pendingOnly && !atsOrigins && !requireLinkedInSubmission) {
      restoredParameter = params.push(false);
      missingSnapshot = `(NOT EXISTS (SELECT 1 FROM source) AND EXISTS (
        SELECT FROM browser_worker_queue_jobs old JOIN application_resume_versions v ON v.id=old.resume_version_id
        WHERE old.id=b.run_id AND old.worker_id=$4 AND old.application_id=a.id AND old.candidate_id=a.candidate_id
          AND old.job_id=a.job_id AND old.job_url=${url} AND old.job_version=${snapshot.jobVersionForUrl(url)}
          AND old.browser_policy=site.policy AND site.policy->>'kind'='ats_preparation'
          AND old.expected_dialog_heading=${snapshot.dialogHeading}
          ${routesEnabled ? `AND old.application_route_id IS NOT DISTINCT FROM application_route.id
          AND old.application_route_version IS NOT DISTINCT FROM application_route.route_version
          AND old.application_route_destination_url IS NOT DISTINCT FROM ${routeDestination}
          AND old.application_route_posting_key IS NOT DISTINCT FROM application_route.posting_key` : ""}
          AND v.id=a.tailored_resume_version_id AND old.resume_revision=${snapshot.resumeVersion}
          AND old.export_id::text=to_jsonb(v)->'release_receipt'->>'exportId'
          AND old.content_sha256=to_jsonb(v)->'release_receipt'->>'pdfHash')) OR `;
      restoredSnapshot = ` OR ($${restoredParameter}::boolean AND old.worker_id=$4 AND old.job_version=s.job_version
        AND old.expected_dialog_heading=s.heading AND old.browser_policy->>'kind'='ats_preparation'
        AND old.resume_version_id=s.version_id AND old.resume_revision=s.revision AND old.export_id=s.export_id
        AND old.content_sha256=s.content_sha256 AND old.byte_length=s.file_size_bytes)`;
    }
    recoveryGate = `WHEN NOT EXISTS (SELECT 1 FROM profiles p WHERE p.user_id=$2 AND p.is_active) THEN 'reviewer_unavailable'
      WHEN NOT EXISTS (SELECT 1 FROM (${currentAiBlockSql()}) b
      WHERE b.application_id=a.id AND b.run_id=${run}::uuid AND b.reason=${reason} AND (b.worker_id IS NULL OR b.worker_id=$4)
      ${facts} AND (${grantProfile ? "" : "b.worker_id IS NULL OR "}${missingSnapshot}EXISTS (SELECT 1 FROM browser_worker_queue_jobs old JOIN source s ON s.id=old.application_id
        WHERE old.id=b.run_id AND old.candidate_id=s.candidate_id AND old.job_id=s.job_id AND old.job_url=s.url
          ${routesEnabled ? `AND old.application_route_id IS NOT DISTINCT FROM s.application_route_id
          AND old.application_route_version IS NOT DISTINCT FROM s.application_route_version
          AND old.application_route_destination_url IS NOT DISTINCT FROM s.application_route_destination_url
          AND old.application_route_posting_key IS NOT DISTINCT FROM s.application_route_posting_key` : ""}
          AND old.browser_policy IS NOT DISTINCT FROM ${employerEnabled ? 's.policy' : 'NULL::jsonb'}
          AND (${reason} NOT IN ('chrome_window_not_ready','resume_not_verified') OR (old.browser_policy->>'kind'='ats_preparation'
            AND old.status IN ('needs_human','failed') AND old.completed_at IS NOT NULL AND old.worker_id=$4))
          ${grant}
          AND (${reason}<>'employer_sign_in_required' OR (old.browser_policy IS NOT NULL AND old.browser_policy->>'kind' IS DISTINCT FROM 'linkedin_easy_apply'))
          AND (${reason}<>'linkedin_sign_in_required' OR old.browser_policy IS NULL OR old.browser_policy->>'kind'='linkedin_easy_apply')
          AND CASE WHEN ${reason}='approved_pdf_unavailable' THEN old.export_id<>s.export_id${restoredSnapshot}
            ELSE old.export_id=s.export_id AND old.content_sha256=s.content_sha256 END)))
      THEN 'staff_handoff_changed'`;
  }
  // Poll-only scope survives selection-to-routing races. Default staff/background routing is unchanged.
  const atsScope = atsOrigins ? (employerEnabled
    ? `(site.policy->>'kind'='ats_preparation' AND ${preparationCapabilitySql("site.policy")}=ANY($${params.push(atsOrigins)}::text[]))`
    : "FALSE") : null;
  const workerAvailability = routesEnabled
    ? externalOnly ? "AND (application_route.id IS NULL OR (w.application_route_support IS TRUE AND w.last_seen_at>now()-interval '5 minutes'))" +
      (pendingOnly && employerEnabled ? " AND (site.policy->>'kind' IS DISTINCT FROM 'ats_preparation' OR w.last_seen_at>now()-interval '5 minutes')" : "")
      : "AND w.application_route_support IS TRUE AND w.last_seen_at>now()-interval '5 minutes'"
    : pendingOnly && employerEnabled
      ? "AND (site.policy->>'kind' IS DISTINCT FROM 'ats_preparation' OR w.last_seen_at>now()-interval '5 minutes')"
      : "";
  const permission = request?.accessId ? "$" + params.push(request.accessId) : "";
  const decision = (forRecovery = false, deskGuard = "") => `WITH candidate_workers AS MATERIALIZED (
      SELECT w.id FROM applications a JOIN browser_worker_queue_workers w ON
        w.revoked_at IS NULL AND a.candidate_id = ANY(w.advertised_candidate_ids) AND ${labProfileEnabled("w","a.candidate_id")}
      JOIN jobs j ON j.id=a.job_id ${routeJoin} ${siteJoin}
      WHERE a.id = $1 AND ${ticketEnrollment} AND ($4::uuid IS NULL OR w.id = $4)
        AND ${rosterLabSql("w","a.candidate_id")}
        ${workerAvailability}
        ${mixedGenericProfile ? `AND (site.policy->>'portal'<>'generic' OR
          (to_jsonb(w)->'lab_controls'->>'reviewedGenericPreparationSupport'='1' AND w.portal_playbook_support IS TRUE))` : ""}
        ${employerEnabled ? `AND (site.policy IS NULL OR
          (site.policy->>'kind'='ats_preparation' AND ${preparationCapabilitySql("site.policy")}=ANY(w.ats_preparation_origins)) OR
          (site.policy->>'kind' IS DISTINCT FROM 'ats_preparation' AND site.policy->>'origin'=ANY(w.browser_submission_origins)))` : ""}
      ORDER BY w.id LIMIT 2${request ? ' FOR SHARE OF w' : ''}
    ), existing AS MATERIALIZED (
      SELECT q.* FROM browser_worker_queue_jobs q WHERE q.requested_by=$2 AND q.idempotency_key=$3
    ${poolReset ? `), existing_reset AS MATERIALIZED (
      SELECT e.id FROM browser_worker_queue_routing_events e ${bulkReset ? '' : `JOIN browser_worker_queue_handoffs h
        ON h.application_id=e.application_id AND h.requested_by=e.requested_by AND h.created_at=e.created_at AND h.reason=e.reason`}
      WHERE e.application_id=$1 AND e.requested_by=$2 AND e.idempotency_key=$3 AND e.reason='staff_reset_waiting_worker'` : ''}
    ), source AS MATERIALIZED (
      SELECT a.id, a.candidate_id, a.job_id, ${url} AS url, ${snapshot.dialogHeading} AS heading,
        ${employerEnabled ? "site.policy," : ""}
        ${snapshot.jobVersionForUrl(url)} AS job_version, ${snapshot.resumeVersion} AS revision, x.id AS export_id,${permission ? permission + "::uuid AS portal_access_id," : ""}
        v.id AS version_id, x.content_sha256, x.file_size_bytes
        ${routesEnabled ? `,application_route.id AS application_route_id,application_route.route_version AS application_route_version,
          ${routeDestination} AS application_route_destination_url,application_route.posting_key AS application_route_posting_key` : ""}
      FROM applications a ${snapshot.sourceJoins} ${routeJoin}
      ${siteJoin} WHERE a.id=$1 AND ${ticketEnrollment} AND ${snapshot.ready} AND ${url} IS NOT NULL${permission ? (employerEnabled && routesEnabled ? " AND " + permissionSourceSql(permission,url) : " AND FALSE") : ""}
        ${routesEnabled ? `AND (${externalOnly ? "application_route.id IS NULL OR" : ""}
          (application_route.destination_status='verified' AND application_route.route_kind IN ('board_native','direct_site','external')))` : ""}
    ), decision AS MATERIALIZED (
      SELECT a.id, CASE${deskGuard}${atsScope ? `
        WHEN (${atsScope}) IS NOT TRUE THEN 'staff_handoff_changed'` : ""}
        WHEN NOT (${ticketEnrollment}) THEN 'pilot_not_enrolled'
        WHEN ${rosterCandidateSql("a.candidate_id")} AND ${recheckDuplicateSql("a.candidate_id","a.id","a.job_id")} THEN 'staff_handoff_changed'
        ${reset ? `WHEN NOT EXISTS (SELECT FROM profiles p WHERE p.user_id=$2 AND p.is_active) THEN 'reviewer_unavailable'
          ${reset.dispatching ? `WHEN ${rosterCandidateSql("a.candidate_id")} AND EXISTS (SELECT FROM browser_worker_queue_routing_events dedicated
            JOIN browser_worker_queue_handoffs current_handoff ON current_handoff.application_id=dedicated.application_id
              AND current_handoff.requested_by=dedicated.requested_by AND current_handoff.created_at=dedicated.created_at
              AND current_handoff.reason=dedicated.reason
            WHERE dedicated.id=${resetRunBinding}::uuid AND dedicated.application_id=a.id AND dedicated.idempotency_key LIKE 'muse-stuck:%'
              AND dedicated.reason='staff_reset_waiting_worker') AND (
                ${enabledLabCount("a.candidate_id")}<>1 OR ${aiApplyManualTakeoverSql("a")}
                OR ${recheckDuplicateSql("a.candidate_id","a.id","a.job_id")}
                OR EXISTS (SELECT FROM browser_worker_queue_routing_events held WHERE held.application_id=a.id AND held.reason='approved_pdf_restored_hold')
                OR EXISTS (SELECT FROM browser_worker_queue_jobs prior WHERE prior.application_id=a.id AND prior.queue_lane='ai_apply'
                  AND NOT (prior.status='failed' AND prior.attempt=0 AND prior.started_at IS NULL
                    AND coalesce(prior.result->>'reason','')='worker_pickup_timed_out')))
            THEN 'staff_handoff_changed'` : ''}
          WHEN EXISTS (SELECT FROM browser_worker_submission_attempts t WHERE t.application_id=a.id) THEN 'submission_already_reserved'
          WHEN COALESCE(a.application_stage,a.ae_stage,'') <> 'ready_for_application' OR a.applied_at IS NOT NULL
            OR a.ae_applied_at IS NOT NULL OR a.status NOT IN ('ready_for_application','assigned','in_progress','stacked')
            OR a.source_type='custom_interview' THEN 'ticket_not_ready'` : ''}
        ${poolReset ? `WHEN EXISTS (SELECT FROM existing_reset) THEN '${bulkReset ? "staff_handoff_changed" : "duplicate_reset"}'` : ''}
        WHEN EXISTS (SELECT 1 FROM existing) THEN CASE WHEN EXISTS
          (SELECT 1 FROM existing WHERE application_id=$1 AND ($4::uuid IS NULL OR worker_id=$4) AND queue_lane='ai_apply'
           ${requireLinkedInSubmission ? "AND browser_policy->>'kind'='linkedin_easy_apply'" : ""})
          THEN 'duplicate' ELSE 'idempotency_conflict' END
        WHEN EXISTS (SELECT 1 FROM browser_worker_submission_attempts t WHERE t.application_id=a.id) THEN 'submission_already_reserved'
        ${reset ? `WHEN EXISTS (SELECT FROM browser_worker_queue_jobs q WHERE q.application_id=a.id AND
          (q.status IN ('queued','leased','parked','submission_unknown') OR (q.status='prepared' AND q.lease_expires_at>now())))
          THEN 'existing_worker_request'
          WHEN NOT EXISTS (${selectedReset}) THEN 'staff_handoff_changed'` : `
        WHEN ${aiApplyManualTakeoverSql("a")} THEN 'staff_handoff_changed'
        WHEN EXISTS (SELECT FROM browser_worker_queue_handoffs h WHERE h.application_id=a.id
          AND (h.reason LIKE 'external\\_apply\\_%' OR h.reason=ANY(${manualReasons}::text[]))) THEN 'staff_handoff_changed'`}
        ${recoveryGate}
        ${recovery || reset ? '' : `WHEN EXISTS (SELECT FROM LATERAL (SELECT q.status,q.attempt,q.result FROM browser_worker_queue_jobs q
          WHERE q.application_id=a.id AND q.queue_lane='ai_apply' ORDER BY q.created_at DESC,q.id DESC LIMIT 1) last
          WHERE last.status IN ('needs_human','failed') AND NOT (last.attempt=0 AND coalesce(last.result->>'reason','')='worker_pickup_timed_out'))
          THEN 'staff_handoff_changed'`}
        WHEN $5 AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_handoffs h WHERE h.application_id=a.id
          AND h.reason='review_handoff_pending' AND h.requested_by=$2
          AND $3='ai:'||h.application_id::text||':'||extract(epoch FROM h.created_at)::text) THEN 'not_pending'
        WHEN EXISTS (SELECT 1 FROM browser_worker_queue_jobs q WHERE q.application_id=a.id
          AND (q.status IN ('queued','leased','parked','submission_unknown') OR
            (q.queue_lane='ai_apply' AND q.status='prepared' AND q.lease_expires_at > now()))) THEN 'existing_worker_request'
        WHEN COALESCE(a.application_stage,a.ae_stage,'') <> 'ready_for_application' OR a.applied_at IS NOT NULL
          OR a.ae_applied_at IS NOT NULL OR a.status NOT IN ('ready_for_application','assigned','in_progress','stacked')
          OR a.source_type='custom_interview' THEN 'ticket_not_ready'
        WHEN a.review_status IS NULL OR a.review_status NOT IN ('approved','not_required')
          OR (a.ae_reviewed_at IS NULL AND a.review_status <> 'approved') THEN 'review_incomplete'
        WHEN c.status IS DISTINCT FROM 'active' THEN 'candidate_inactive'
        WHEN c.pipeline_stage IS DISTINCT FROM 'applying' THEN 'candidate_not_applying'
        WHEN j.is_active IS DISTINCT FROM TRUE THEN 'posting_closed'
        ${portalAccessEnabled() ? "WHEN ai_apply_route_issue(a.id) IS NOT NULL THEN ai_apply_route_issue(a.id)\n        " : ""}${routesEnabled ? `WHEN application_route.route_kind='closed' THEN 'application_route_closed'
        WHEN ${externalOnly ? "application_route.id IS NOT NULL AND" : "application_route.id IS NULL OR"} application_route.destination_status<>'verified' THEN 'application_route_unresolved'
        WHEN ${externalOnly ? "application_route.id IS NOT NULL AND" : ""} ${employerEnabled ? "site.policy IS NULL" : "application_route.id IS NOT NULL"} THEN 'application_route_platform_not_qualified'` : ""}
        WHEN coalesce(nullif(btrim(j.apply_url),''),nullif(btrim(j.source_url),'')) IS NULL THEN 'posting_url_missing'
        ${pendingOnly && !linkedInBrowserEnabled() && !employerSites.some(site => "portal" in site && site.portal === "linkedin") ? `WHEN ${BROWSER_QUEUE_JOB_URL_SQL} IS NOT NULL THEN 'linkedin_browser_submission_unavailable'` : ""}
        ${requireLinkedInSubmission ? "WHEN site.policy->>'kind' IS DISTINCT FROM 'linkedin_easy_apply' THEN 'linkedin_browser_submission_unavailable'" : ""}
        WHEN ${url} IS NULL THEN 'unsupported_platform'
        WHEN octet_length(BTRIM(j.company)) NOT BETWEEN 1 AND 160 OR j.company IS NULL OR j.company ~ '[[:cntrl:]]' THEN 'posting_company_unverified'
        WHEN NOT EXISTS (SELECT 1 FROM source) THEN 'approved_pdf_unavailable'
        ${routesEnabled ? `WHEN ${externalOnly ? "application_route.id IS NOT NULL AND" : ""} NOT EXISTS (SELECT 1 FROM candidate_workers) THEN 'application_route_worker_unavailable'` : ""}
        ${!poolReset && employerEnabled ? `WHEN site.policy IS NOT NULL AND NOT EXISTS (SELECT 1 FROM candidate_workers)
          THEN CASE WHEN site.policy->>'kind'='linkedin_easy_apply' THEN 'linkedin_submit_worker_unavailable' ELSE 'employer_worker_unavailable' END` : ''}
        ${poolReset ? '' : `WHEN NOT EXISTS (SELECT 1 FROM candidate_workers) THEN 'candidate_profile_not_registered'
        WHEN (SELECT count(*) FROM candidate_workers)>1 THEN 'multiple_candidate_workers'`}
        ELSE NULL END AS reason${forRecovery && employerEnabled ? ", site.policy->>'kind'='ats_preparation' AS ats" : ""}
      FROM applications a LEFT JOIN candidates c ON c.id=a.candidate_id LEFT JOIN jobs j ON j.id=a.job_id ${routeJoin} ${siteJoin} WHERE a.id=$1
    )`;
  // Recovery requires the original bytes unless a manager explicitly selected
  // a new, separately recorded print of this ticket's reviewed P29 version.
  return { decision, params, recordTicketEvents, isAutomaticRecovery, employerEnabled, employerSites, grantProfile,
    routesEnabled, poolReset, bulkReset, resetSelection, restoredParameter, routeJoin, siteJoin, url, routeUrl, ticketEnrollment };
}

// Strip posting paths, query parameters and credentials before returning diagnostics.
function postingHost(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.hostname : null;
  } catch { return null; }
}

function nextOwner(reason: string | null) {
  if (!reason || reason === "worker_busy" || reason === "worker_scheduled") return "Lab worker";
  if (["pilot_not_enrolled","automation_paused"].includes(reason)) return "Automation manager";
  if (["candidate_profile_not_registered","multiple_candidate_workers","application_route_worker_unavailable",
      "employer_worker_unavailable","linkedin_submit_worker_unavailable","worker_offline"].includes(reason)) return "Lab operator";
  if (identityReasons.has(reason) || ["application_route_unresolved","application_route_platform_not_qualified","unsupported_platform","portal_permission_required",
      "linkedin_browser_submission_unavailable"].includes(reason)) return "Portal review team";
  return "AE";
}

// This path cannot invoke automatic cleanup, PDF recovery or a pool reset.
// Preview and the ordinary route decision must both pass again after locking.
export async function releaseVisualCase(caseId:string,applicationId:string,actor:string,revision:string){
  const changed=()=>new BrowserWorkerQueueError(409,"The case, ticket or worker changed. Refresh the preview.");
  if(!caseReleaseEnabled() || !isAiApplyQueueEnabled())throw new BrowserWorkerQueueError(404,"Portal releases are disabled.");
  if(![caseId,applicationId,actor].every(id=>typeof id==="string" && uuid.test(id)) ||
    typeof revision!=="string" || !/^[a-f0-9]{64}$/.test(revision))throw changed();
  const selection={caseId,actor,applicationId};
  const {rows:[prior]}=await visualCandidates(selection);
  if(!prior || prior.reason || prior.revision!==revision || !prior.version)throw changed();
  const releaseKey=createHash("sha256").update(JSON.stringify([caseId.toLowerCase(),prior.version,applicationId.toLowerCase()])).digest("hex");
  const {decision,params,recordTicketEvents,routesEnabled,employerEnabled}=await buildRoutingDecision(
    applicationId,{actor,key:"visual-case-v1:"+releaseKey,accessId:prior.accessId},prior.workerId,false,false,
    undefined,{runId:prior.runId,createdAt:prior.createdAt},"ae");
  if(!routesEnabled || !employerEnabled || !caseReleaseEnabled() || await isAiApplyPaused())throw changed();
  const review=visualCandidateSql(params,selection);
  const caseParam="$"+params.push(caseId), approval="$"+params.push(revision);
  const routed=recordTicketEvents ? emitTicketEventFromRows("event_source",{
    stage:"queued",eventType:"ticket_routed",actorType:"ae",actorId:actor,payload:{source:"ai_apply_queue"},
  },params.length+1) : null;
  if(routed)params.push(...routed.values);
  const enqueue=`${decision()}, checked AS MATERIALIZED (${review}), enqueued AS (
    INSERT INTO browser_worker_queue_jobs(application_id,candidate_id,job_id,worker_id,requested_by,idempotency_key,queue_lane,
      job_url,expected_dialog_heading,job_version,resume_revision,export_id,resume_version_id,content_sha256,byte_length,
      ai_answer_evidence,portal_access_id,browser_policy,profile_version,application_route_id,application_route_version,
      application_route_destination_url,application_route_posting_key,portal_profile_id,portal_profile_key,portal_playbook_id,
      portal_playbook_version,portal_playbook_required)
    SELECT s.id,s.candidate_id,s.job_id,w.id,$2,$3,'ai_apply',s.url,s.heading,s.job_version,s.revision,s.export_id,s.version_id,
      s.content_sha256,s.file_size_bytes,r.answer_pin,s.portal_access_id,s.policy,r.profile_version,s.application_route_id,
      s.application_route_version,s.application_route_destination_url,s.application_route_posting_key,
      r."profileId",r."profileKey",r."bookId",r.version,true
    FROM source s JOIN decision d ON d.id=s.id AND d.reason IS NULL
      JOIN checked r ON r."applicationId"=s.id AND r."accessId"=s.portal_access_id
      JOIN candidate_workers w ON w.id=r."workerId"
    WHERE r.reason IS NULL AND r.revision=${approval} AND r.answer_pin IS NOT NULL
      AND s.policy->>'kind'='ats_preparation' AND s.url=r."jobUrl"
      AND NOT EXISTS(SELECT FROM portal_discovery_case_events e WHERE e.case_id=${caseParam}::uuid
        AND e.event_type='retry_requested' AND e.details->>'releaseKey'=$3)
    ON CONFLICT DO NOTHING RETURNING id,application_id,candidate_id,portal_playbook_version
  ), audit AS (
    INSERT INTO portal_discovery_case_events(case_id,actor_id,event_type,details)
    SELECT ${caseParam}::uuid,$2,'retry_requested',jsonb_build_object('applicationId',application_id,
      'requestId',id,'version',portal_playbook_version,'releaseKey',$3::text) FROM enqueued RETURNING case_id
  )${routed?`, event_source AS (SELECT application_id,candidate_id,id::text AS request_id FROM enqueued)${routed.sql}`:""}
  SELECT id FROM enqueued CROSS JOIN audit`;
  const db=sql();
  const results=await db.transaction<{id:string}[]>([
    // Serialize the case before reading its rate and audit records. The next
    // statement obtains a new snapshot, including any competing release.
    db.query("SELECT id FROM portal_discovery_cases WHERE id=$1 FOR UPDATE",[caseId]),
    db.query("SELECT id FROM applications WHERE id=$1 FOR UPDATE",[applicationId]),
    db.query("SELECT c.id FROM candidates c JOIN applications a ON a.candidate_id=c.id WHERE a.id=$1 FOR UPDATE OF c",[applicationId]),
    db.query(`SELECT j.id FROM jobs j JOIN job_application_routes r ON r.job_id=j.id
      JOIN ai_apply_portal_grants g ON g.route_id=r.id WHERE g.id=$1 FOR SHARE OF j,r,g`,[prior.accessId]),
    db.query(`SELECT t.id FROM portal_profiles t JOIN portal_playbook_versions b ON b.profile_id=t.id
      JOIN portal_step_fingerprint_captures cap ON cap.id=b.capture_id
      WHERE b.id=$1 FOR SHARE OF t,b,cap`,[prior.bookId]),
    db.query("SELECT id FROM browser_worker_queue_workers WHERE id=$1 FOR UPDATE",[prior.workerId]),
    db.query(enqueue,params),
  ]);
  const fresh=results[results.length-1][0];
  if(!fresh)throw changed();
  return {status:"queued",requestId:fresh.id};
}

export async function explainPreparation(applicationId: string, desk?: {actor:string; worker:string; recovery?:AiApplyRecovery}) {
  checkTicket(applicationId);
  await refreshAutomationSnapshot();
  const paused = await isAiApplyPaused();
  const { decision, params, routeJoin, siteJoin, url, routeUrl, ticketEnrollment, employerEnabled } =
    await buildRoutingDecision(applicationId, desk ? {actor:desk.actor,key:"desk-preview"} : null,
      desk?.worker, !desk, false, desk?.recovery);
  const row = await queryOne<{
    reason: string | null; hold: string | null; source: string | null; destination: string | null;
    stage: boolean; review: boolean; candidate: boolean; job: boolean; pdf: boolean; reviewer: boolean;
    enrolled: boolean; policy: boolean; workers: number; availability: string | null; previous: boolean;
  }>(`${decision()}, capacity AS (
    SELECT id, last_seen_at, next_claim_at, ${labCapacity} AS max_ai_apply_concurrent_jobs
    FROM browser_worker_queue_workers WHERE id IN (SELECT id FROM candidate_workers)
  )
  SELECT d.reason, COALESCE(NULLIF(btrim(j.source_url),''),j.apply_url) AS source,
    ${routeUrl ?? "COALESCE(NULLIF(btrim(j.apply_url),''),j.source_url)"} AS destination,
    (COALESCE(a.application_stage,a.ae_stage)='ready_for_application'
      AND a.status IN ('ready_for_application','assigned','in_progress','stacked')
      AND a.applied_at IS NULL AND a.ae_applied_at IS NULL AND a.source_type IS DISTINCT FROM 'custom_interview') IS TRUE AS stage,
    (a.review_status='approved' OR (a.review_status='not_required' AND a.ae_reviewed_at IS NOT NULL)) IS TRUE AS review,
    (c.status='active' AND c.pipeline_stage='applying') IS TRUE AS candidate,
    (j.is_active AND octet_length(btrim(j.company)) BETWEEN 1 AND 160 AND j.company !~ '[[:cntrl:]]') IS TRUE AS job,
    (${ticketEnrollment}) IS TRUE AS enrolled,
    (${url} IS NOT NULL ${employerEnabled ? "AND site.policy IS NOT NULL" : "AND FALSE"}) IS TRUE AS policy,
    EXISTS (SELECT FROM applications a ${snapshot.sourceJoins} WHERE a.id=$1 AND v.status='approved'
      AND ((x.storage_provider='sharepoint' AND NULLIF(btrim(x.storage_url),'') IS NOT NULL)
        OR (x.storage_provider IN ('r2','${TEMPORARY_RESUME_PDF_PROVIDER}') AND NULLIF(btrim(x.file_path),'') IS NOT NULL))) AS pdf,
    EXISTS (SELECT FROM profiles p WHERE p.is_active AND p.user_id=CASE WHEN h.reason='review_handoff_pending'
      THEN h.requested_by ELSE COALESCE(a.ae_reviewed_by_user_id,a.reviewed_by_user_id,
        CASE WHEN h.reason<>'reviewer_unavailable' THEN h.requested_by END) END) AS reviewer,
    CASE WHEN ${aiApplyManualTakeoverSql("a")} THEN (SELECT e.reason FROM browser_worker_queue_routing_events e
      WHERE e.application_id=a.id AND e.reason IN ('manual_takeover','approved_pdf_restored_hold','staff_reset')
      ORDER BY e.created_at DESC,e.id DESC LIMIT 1) END AS hold,
    EXISTS (SELECT FROM browser_worker_queue_jobs q WHERE q.application_id=a.id AND q.queue_lane='ai_apply'
      AND NOT (q.status='failed' AND q.attempt=0 AND q.started_at IS NULL
        AND COALESCE(q.result->>'reason','')='worker_pickup_timed_out')) AS previous,
    (SELECT count(*)::int FROM capacity) AS workers,
    (SELECT CASE WHEN w.next_claim_at>now() THEN 'worker_scheduled'
      WHEN w.last_seen_at IS NULL OR w.last_seen_at<=now()-interval '5 minutes' THEN 'worker_offline'
      WHEN ${pcCompletingAiSubmissionSql} OR NOT (${aiLeaseCapacitySql("a.candidate_id")}) THEN 'worker_busy'
      END FROM capacity w ORDER BY w.id LIMIT 1) AS availability
  FROM decision d JOIN applications a ON a.id=d.id
  LEFT JOIN candidates c ON c.id=a.candidate_id LEFT JOIN jobs j ON j.id=a.job_id
  LEFT JOIN browser_worker_queue_handoffs h ON h.application_id=a.id ${routeJoin} ${siteJoin}`, params);
  if (!row) throw new BrowserWorkerQueueError(404, "Application not found");
  const { reason: original, hold, previous, source, destination, availability, ...checks } = row;
  const permissionGate = await routingPortalPermission(applicationId);
  const permission = permissionGate.permission;
  const denied = permissionGate.required && !permission;
  const board=denied && !hold && !paused && (!original || original.startsWith("application_route_") ||
    ["unsupported_platform","candidate_profile_not_registered","multiple_candidate_workers"].includes(original))
    ? await scopedBoardStop(applicationId) : null;
  const intake=denied && !hold && !paused && !board && (!original || original.startsWith("application_route_") ||
    original==="unsupported_platform") ? await discoveryIntake(applicationId,false,false) : null;
  const gate=intake ? "portal_discovery_needed" : board ?? original;
  const reason = gate === "submission_already_reserved" ? gate : hold ??
    (gate === "existing_worker_request" ? gate : paused ? "automation_paused" : gate) ?? (denied ? "portal_permission_required" : null) ??
    (previous && !desk?.recovery ? "existing_worker_request" : !checks.reviewer ? "reviewer_unavailable" :
      !checks.policy ? "unsupported_platform" : !checks.pdf ? "approved_pdf_unavailable" : availability);
  const forecast = !hold && !paused && checks.stage && checks.review && checks.candidate && checks.job && checks.enrolled
    ? await questionPreflight(applicationId,permission?.id) : undefined;
  return { ...(forecast && { questionPreflight: forecast }), reason, owner: intake?.owner ?? nextOwner(reason), ...(intake?.id && {portalCaseId:intake.id}), source: postingHost(source), destination: postingHost(destination),
    checks: { ...checks, paused, availability: checks.workers === 1 ? availability : null } };
}

// The first statement takes the same ticket lock used when reserving a submission.
// The second then reads a fresh snapshot, pins the PDF, and either routes the ticket
// or records a specific explanation for the regular queue, all in the same commit.
export async function routeAiApplyTicket(applicationId: string, actor: string, key: string, workerId: string | null = null,
  pendingOnly = false, requireLinkedInSubmission = false, recovery?: AiApplyRecovery, reset?: ResetRouteContext,
  eventActorType: "ae" | "system" = "ae", atsOrigins?: readonly string[],
  options: { manualSelection?: boolean; reprint?: boolean; deskRevision?: string } = {}): Promise<RouteResult> {
  const manualSelection = options.manualSelection === true;
  const desk = options.deskRevision !== undefined;
  if (desk && (process.env.AI_APPLY_DESK_ENABLED !== "true" || !/^[0-9a-f]{64}$/.test(options.deskRevision!) ||
      manualSelection || !workerId || pendingOnly || reset || requireLinkedInSubmission || eventActorType !== "ae" ||
      !atsOrigins?.length || key !== "desk:" + options.deskRevision)) {
    throw new BrowserWorkerQueueError(409, "Invalid Apply Desk confirmation");
  }
  if (options.reprint && !manualSelection) {
    throw new BrowserWorkerQueueError(400, "Reprinting requires an individual staff handoff");
  }
  if (manualSelection && (pendingOnly || requireLinkedInSubmission || recovery || reset || eventActorType !== "ae" || atsOrigins)) {
    throw new BrowserWorkerQueueError(400, "Manual selection is only available for an explicit staff preparation handoff");
  }
  checkTicket(applicationId);
  if (requireLinkedInSubmission && jobApplicationRoutesEnabled() && !verifiedExternalRoutesOnly()) {
    throw new BrowserWorkerQueueError(409, "Canonical application routes only prepare an application; an AE must review and submit it");
  }
  if (requireLinkedInSubmission && !linkedInBrowserEnabled()) throw new BrowserWorkerQueueError(409, "LinkedIn browser submission is disabled");
  if (!/^[a-z0-9][a-z0-9._:-]{0,110}$/i.test(key) || !uuid.test(actor) || (workerId !== null && !uuid.test(workerId))) {
    throw new BrowserWorkerQueueError(400, "Invalid worker or handoff request ID");
  }
  await refreshAutomationSnapshot();
  // Pause stops new routing; nothing is written so resuming picks the ticket up as before.
  if (await isAiApplyPaused()) return { status: "routing_blocked", requestId: null, reason: "automation_paused" };
  const permissionGate = await routingPortalPermission(applicationId);
  const access = permissionGate.permission;
  if (permissionGate.required && !access) {
    if (desk) return { status:"routing_blocked", requestId:null, reason:"portal_permission_required" };
    const hold = portalAccessEnabled() ? await recordIdentityHold(applicationId,manualSelection) : null;
    const board = hold ? null : await scopedBoardStop(applicationId,manualSelection,true);
    const intake=hold || board ? null : await discoveryIntake(applicationId,manualSelection,true);
    return { status:"routing_blocked", requestId:null,
      reason:hold ?? board ?? (intake ? "portal_discovery_needed" : "portal_permission_required") };
  }
  const connection = sql();
  const { decision, params, recordTicketEvents, isAutomaticRecovery, employerEnabled, employerSites, grantProfile,
    routesEnabled, poolReset, bulkReset, resetSelection, restoredParameter } =
    await buildRoutingDecision(applicationId, { actor, key, accessId:access?.id }, workerId, pendingOnly, requireLinkedInSubmission,
      recovery, reset, eventActorType, atsOrigins, manualSelection);
  // Use the same eligibility decision before and after rendering. Background
  // polling, batch resets and submission lanes must never initiate a repair.
  let recoveryError: string | undefined;
  if (!access && employerEnabled && !pendingOnly && !bulkReset && !reset?.dispatching && !requireLinkedInSubmission &&
      eventActorType === "ae" && !atsOrigins && (!recovery || recovery.reason === "approved_pdf_unavailable")) {
    const recovered = await recoverMissingApprovedPdf({ decision: decision(true), params, ...(options.reprint === true && { reprint: true }) }).catch(() => {
      console.warn("[AI Apply] Could not recover the approved PDF.");
      return "unavailable" as const;
    });
    if (recovered !== "recovered") recoveryError = recoveryMessages[recovered];
    else {
      if (await isAiApplyPaused()) return { status: "routing_blocked", requestId: null, reason: "automation_paused" };
      if (restoredParameter) params[restoredParameter - 1] = true;
    }
  }
  // The recovery decision already checks this evidence under the candidate
  // lock. Keep the same snapshot through pickup and each protected read.
  const pinAnswers = access && recovery?.answerEvidence && scopedQuestionsEnabled()
    ? "$" + params.push(recovery.answerEvidence) : "";
  const routedEvent = recordTicketEvents ? emitTicketEventFromRows("event_source", {
    stage: "queued",
    eventType: "ticket_routed",
    actorType: isAutomaticRecovery && !desk ? "system" : "ae",
    actorId: isAutomaticRecovery && !desk ? null : actor,
    payload: { source: "ai_apply_queue" },
  }, params.length + 1) : null;
  if (routedEvent) params.push(...routedEvent.values);
  const routedEventCte = routedEvent ? `, event_source AS (
      SELECT source.id AS application_id, source.candidate_id, enqueued.id::text AS request_id
        FROM source CROSS JOIN enqueued
    )${routedEvent.sql}` : "";
  // Re-read the ticket after taking the locks. A preview never grants ownership.
  // Compare the precise ATS snapshot, including the current account or PDF revision.
  const deskGuard = desk ? `
        WHEN NOT EXISTS (SELECT FROM (
          ${deskRowsSql(snapshot, "$2", "$" + params.push(JSON.stringify(deskPolicies())), "a.id=$1")}
        ) current_desk JOIN source s ON s.id=current_desk.id
          AND s.export_id=current_desk.export_id AND s.content_sha256=current_desk.content_sha256
          AND s.revision=current_desk.revision AND s.url=current_desk.policy->>'jobUrl'
          ${employerEnabled ? "AND s.policy=current_desk.policy" : "AND FALSE"}
          WHERE current_desk.decision='check_preparation' AND current_desk.available_worker=$4
            AND current_desk.revision_key=$${params.push(options.deskRevision)})
          THEN 'staff_handoff_changed'` : "";
  const statement = `${decision(false, deskGuard)}, enqueued AS (
      INSERT INTO browser_worker_queue_jobs(application_id,candidate_id,job_id,worker_id,requested_by,idempotency_key,queue_lane,
        job_url,expected_dialog_heading,job_version,resume_revision,export_id,resume_version_id,content_sha256,byte_length${pinAnswers ? ",ai_answer_evidence" : ""}${access ? ",portal_access_id" : ""}${employerEnabled ? ",browser_policy" : ""}${grantProfile ? ",profile_version" : ""}${routesEnabled ? ",application_route_id,application_route_version,application_route_destination_url,application_route_posting_key" : ""})
      SELECT s.id,s.candidate_id,s.job_id,w.id,$2,$3,'ai_apply',s.url,s.heading,s.job_version,s.revision,s.export_id,s.version_id,
        s.content_sha256,s.file_size_bytes${pinAnswers ? ","+pinAnswers : ""}${access ? ",s.portal_access_id" : ""}${employerEnabled ? ",s.policy" : ""}${grantProfile ? ` ,${grantProfile}` : ""}${routesEnabled ? ",s.application_route_id,s.application_route_version,s.application_route_destination_url,s.application_route_posting_key" : ""} FROM source s CROSS JOIN candidate_workers w JOIN decision d ON d.reason IS NULL
      WHERE ${poolReset ? 'FALSE' : 'TRUE'}
      ON CONFLICT DO NOTHING RETURNING id
    ), outcome AS (
      SELECT d.id, CASE WHEN d.reason IS NULL AND NOT EXISTS (SELECT 1 FROM enqueued) AND ${poolReset ? 'FALSE' : 'TRUE'} THEN 'existing_worker_request'
        ELSE d.reason END AS reason FROM decision d
    ), logged AS (
      INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason)
      SELECT id,$2,$3,reason FROM outcome WHERE ${recovery || bulkReset ? 'FALSE' : 'TRUE'} AND reason IS NOT NULL AND reason NOT IN ('duplicate','duplicate_reset','idempotency_conflict','not_pending','pilot_not_enrolled','staff_handoff_changed','application_route_closed'${reset ? ",'submission_already_reserved','existing_worker_request','ticket_not_ready'" : ''}${reset && !reset.dispatching ? ",'reviewer_unavailable'" : ''})
      ON CONFLICT(application_id,requested_by,idempotency_key) DO NOTHING
    ), reset_logged AS (
      INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason,created_at)
      SELECT $1,$2,$3,'staff_reset',clock_timestamp() FROM enqueued WHERE ${reset ? 'TRUE' : 'FALSE'}
      ON CONFLICT(application_id,requested_by,idempotency_key) DO NOTHING
    ), pool_pending AS (
      INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason,created_at)
      SELECT id,$2,'staff_reset_waiting_worker',clock_timestamp() FROM outcome
      WHERE ${poolReset ? 'TRUE' : 'FALSE'} AND reason IS NULL
      ON CONFLICT(application_id) DO UPDATE SET requested_by=EXCLUDED.requested_by,reason=EXCLUDED.reason,created_at=EXCLUDED.created_at
      RETURNING application_id,requested_by,reason,created_at
    ), pool_logged AS (
      INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason,created_at)
      SELECT application_id,requested_by,$3,reason,created_at FROM pool_pending
      ON CONFLICT(application_id,requested_by,idempotency_key) DO NOTHING RETURNING id
    ), returned AS (
      INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason)
      SELECT id,$2,reason FROM outcome WHERE ${recovery || bulkReset ? 'FALSE' : 'TRUE'} AND reason IS NOT NULL
        AND reason NOT IN ('duplicate','duplicate_reset','idempotency_conflict','not_pending','pilot_not_configured','pilot_not_enrolled','submission_already_reserved','existing_worker_request','ticket_not_ready','staff_handoff_changed','application_route_closed'${reset && !reset.dispatching ? ",'reviewer_unavailable'" : ''})
      ON CONFLICT(application_id) DO UPDATE SET requested_by=EXCLUDED.requested_by,created_at=now(),reason=EXCLUDED.reason
    ), cleared AS (
      DELETE FROM browser_worker_queue_handoffs h USING outcome o WHERE ${poolReset ? 'FALSE' : 'TRUE'} AND h.application_id=o.id AND
      (o.reason IS NULL ${reset?.dispatching ? "OR (h.reason='staff_reset_waiting_worker' AND o.reason IN ('ticket_not_ready','submission_already_reserved'))" :
        reset ? '' : "OR (h.reason='review_handoff_pending' AND o.reason IN ('existing_worker_request','ticket_not_ready','submission_already_reserved','pilot_not_enrolled'))"})
    )${routedEventCte}
    SELECT CASE WHEN reason='duplicate' THEN (SELECT status FROM existing) WHEN reason IS NULL OR reason='duplicate_reset' THEN 'queued'
        ELSE 'routing_blocked' END AS status, CASE WHEN reason='duplicate' THEN (SELECT id FROM existing)
        ELSE (SELECT id FROM enqueued) END AS "requestId", CASE WHEN reason IN ('duplicate','duplicate_reset') THEN NULL ELSE reason END AS reason
      ${poolReset ? `,CASE WHEN reason='duplicate_reset' THEN (SELECT id FROM existing_reset) ELSE (SELECT id FROM pool_logged) END AS "resetEventId"` : ''}
      FROM outcome`;
  const cleanupParams: unknown[] = reset ? [applicationId,reset.runId,reset.createdAt,actor] : [applicationId];
  let cleanupScope = "";
  if (atsOrigins) {
    if (!employerEnabled) cleanupScope = "AND FALSE";
    else {
      const policies = "$" + cleanupParams.push(JSON.stringify(employerSites));
      const origins = "$" + cleanupParams.push(atsOrigins);
      cleanupScope = `AND q.browser_policy->>'kind'='ats_preparation' AND ${preparationCapabilitySql("q.browser_policy")}=ANY(${origins}::text[])
        AND EXISTS (SELECT 1 FROM applications a JOIN jobs j ON j.id=a.job_id ${browserPolicySiteJoin(policies)}
          WHERE a.id=$1 AND site.policy->>'kind'='ats_preparation' AND ${preparationCapabilitySql("site.policy")}=ANY(${origins}::text[]))`;
    }
  }
  const forecast = await questionPreflight(applicationId,access?.id);
  const results = await connection.transaction<RouteResult[]>([
    connection.query("SELECT id FROM applications WHERE id=$1 FOR UPDATE", [applicationId]),
    ...(desk ? [connection.query("SELECT c.id FROM candidates c JOIN applications a ON a.candidate_id=c.id WHERE a.id=$1 FOR UPDATE OF c", [applicationId])] : []),
    // Take the candidate lock in a separate statement so a competing source
    // sees the winner after waiting. A partial unique index covers a stale snapshot.
    ...(access ? [
      connection.query("SELECT c.id FROM candidates c JOIN applications a ON a.candidate_id=c.id WHERE a.id=$1 FOR UPDATE OF c",[applicationId]),
      connection.query(`SELECT j.id FROM jobs j JOIN job_application_routes r ON r.job_id=j.id
        JOIN ai_apply_portal_grants g ON g.route_id=r.id WHERE g.id=$1 FOR SHARE OF j,r,g`,[access.id]),
    ] : []),
    // Stabilize the posting from the scope recheck through cleanup and the canonical decision.
    ...(atsOrigins ? [connection.query("SELECT j.id FROM jobs j JOIN applications a ON a.job_id=j.id WHERE a.id=$1 FOR SHARE OF j", [applicationId])] : []),
    ...(recovery?.answerEvidence ? [connection.query("SELECT c.id FROM candidates c JOIN applications a ON a.candidate_id=c.id WHERE a.id=$1 FOR UPDATE OF c", [applicationId])] : []),
    ...(desk || recovery || bulkReset ? [] : [connection.query(`UPDATE browser_worker_queue_jobs q SET status='failed',completed_at=now(),
      result=jsonb_build_object('status','failed','reason',CASE WHEN q.status='leased' THEN 'worker_lease_expired' ELSE 'worker_pickup_timed_out' END),
      result_hash=encode(sha256(convert_to((CASE WHEN q.status='leased' THEN 'worker_lease_expired' ELSE 'worker_pickup_timed_out' END),'UTF8')),'hex')
      FROM browser_worker_queue_workers w WHERE q.application_id=$1 AND q.queue_lane='ai_apply' AND q.worker_id=w.id
        AND ${aiApplyQueueEnrollmentSql("q")}${cleanupScope ? `
        ${cleanupScope}` : ""}
        AND ((q.status='leased' AND q.lease_expires_at<=now()) OR
          (q.status='queued' AND COALESCE(q.pickup_after,q.created_at)<=now()-interval '15 minutes'))
        AND NOT EXISTS (SELECT 1 FROM browser_worker_submission_attempts t WHERE t.application_id=q.application_id)
        ${reset ? `AND EXISTS (${resetSelection("$2", "$3")})
          AND EXISTS (SELECT FROM profiles p WHERE p.user_id=$4 AND p.is_active)
          AND EXISTS (SELECT FROM applications a WHERE a.id=$1 AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'
            AND a.applied_at IS NULL AND a.ae_applied_at IS NULL)` : ''}`, cleanupParams)]),
    connection.query(statement, params),
  ]);
  const rows = results[results.length - 1];
  if (!rows[0]) throw new BrowserWorkerQueueError(404, "Application not found");
  if (rows[0].reason === "pilot_not_enrolled") {
    if (pendingOnly) return rows[0];
    throw new BrowserWorkerQueueError(403, "This ticket is outside the AI Apply pilot");
  }
  if (rows[0].reason === "idempotency_conflict") throw new BrowserWorkerQueueError(409, "Request ID belongs to a different ticket or worker");
  if (access && rows[0].reason && identityReasons.has(rows[0].reason)) {
    await recordIdentityHold(applicationId,manualSelection);
    return rows[0];
  }
  // Route cases live in the observation tables. With observations off there is no
  // central queue, so these stops are ordinary staff handoffs and must not fail here.
  const centralQueue = jobApplicationRouteObservationsEnabled() && centralRouteReasons.has(rows[0].reason ?? "");
  if (routesEnabled && centralQueue) {
    await persistCentralRouteCase(applicationId, rows[0].reason!);
  }
  // A scoped poll losing its selection is a quiet no-op, before notices as well as queue/audit writes.
  if (atsOrigins && rows[0].reason === 'staff_handoff_changed') return rows[0];
  if (rows[0].reason === 'staff_handoff_changed' && !recovery) {
    throw new BrowserWorkerQueueError(409, reset ? "This activity changed. Refresh before resetting it." : "Open the current handoff to resolve this ticket.");
  }
  if (!recovery && !bulkReset && !centralQueue &&
      (rows[0].status === "routing_blocked" || reset && (rows[0].requestId || rows[0].resetEventId))) {
    await deliverAiApplyStaffNotices({applications:[applicationId]});
  }
  if (rows[0].reason === "approved_pdf_unavailable" && recoveryError) {
    const detail = await ticketResumeEvidence(applicationId,actor).catch(() => "");
    return { ...rows[0], error: [recoveryError, detail].filter(Boolean).join(" ") };
  }
  return forecast && rows[0].status==="queued" ? { ...rows[0], questionPreflight:forecast } : rows[0];
}

// Only reopen a pre-assignment PDF stop after a successful staff approval.
// Keep the reviewer's identity. Dispatch still rechecks eligibility under lock.
export async function resumePdfHandoff(applicationId: string) {
  if (!isAiApplyQueueEnabled() || await isAiApplyPaused()) return;
  const reopened = await queryOne<{ application_id: string }>(`
    UPDATE browser_worker_queue_handoffs h
       SET reason='review_handoff_pending',created_at=clock_timestamp()
      FROM applications a ${snapshot.sourceJoins}
     WHERE a.id=$1 AND h.application_id=a.id AND h.reason='approved_pdf_unavailable'
       AND ${snapshot.ready} AND ${aiApplyEnrollmentSql("a")}
       AND a.source_type IS DISTINCT FROM 'custom_interview'
       AND (a.review_status='approved' OR a.ae_reviewed_at IS NOT NULL)
       AND to_jsonb(v)->'release_receipt'->>'exportId'=x.id::text
       AND to_jsonb(v)->'release_receipt'->>'pdfHash'=x.content_sha256
       AND NOT (${aiApplyManualTakeoverSql("a")})
       AND NOT EXISTS (SELECT FROM browser_worker_queue_jobs q WHERE q.application_id=a.id)
       AND NOT EXISTS (SELECT FROM browser_worker_submission_attempts t WHERE t.application_id=a.id)
    RETURNING h.application_id`, [applicationId]);
  if (reopened) {
    await dispatchReviewedAiTicket(applicationId);
    return;
  }
  const created = await queryOne<{ application_id: string }>(`
    INSERT INTO browser_worker_queue_handoffs(application_id,requested_by)
    SELECT a.id,COALESCE(a.ae_reviewed_by_user_id,a.reviewed_by_user_id)
      FROM applications a ${snapshot.sourceJoins}
     WHERE a.id=$1 AND COALESCE(a.ae_reviewed_by_user_id,a.reviewed_by_user_id) IS NOT NULL
       AND ${snapshot.ready} AND ${aiApplyEnrollmentSql("a")}
       AND a.source_type IS DISTINCT FROM 'custom_interview'
       AND (a.review_status='approved' OR a.ae_reviewed_at IS NOT NULL)
       AND to_jsonb(v)->'release_receipt'->>'exportId'=x.id::text
       AND to_jsonb(v)->'release_receipt'->>'pdfHash'=x.content_sha256
       AND NOT (${aiApplyManualTakeoverSql("a")})
       AND NOT EXISTS (SELECT FROM browser_worker_queue_jobs q WHERE q.application_id=a.id)
       AND NOT EXISTS (SELECT FROM browser_worker_submission_attempts t WHERE t.application_id=a.id)
    ON CONFLICT(application_id) DO NOTHING
    RETURNING application_id`, [applicationId]);
  if (created) await dispatchReviewedAiTicket(applicationId);
}

export async function dispatchReviewedAiTicket(applicationId: string, atsOrigins?: readonly string[]) {
  if (!isAiApplyQueueEnabled()) return;
  const pending = await queryOne<{ requested_by: string; key: string }>(
    `SELECT h.requested_by, h.application_id::text || ':' || extract(epoch from h.created_at)::text AS key
       FROM browser_worker_queue_handoffs h JOIN applications a ON a.id=h.application_id
      WHERE h.application_id=$1 AND h.reason='review_handoff_pending' AND NOT ${museStuckHeldSql("a")}`, [applicationId]);
  if (pending) return await routeAiApplyTicket(applicationId, pending.requested_by, pending.key, null, true,
    undefined, undefined, undefined, "system", atsOrigins);
}

// The claims endpoint authenticates the PC and validates its advertised registry first.
// Only the winning poll creates the immutable request, with that PC as its owner.
export async function dispatchPendingAiReset(request: Request, input: unknown): Promise<boolean> {
  if (!isAiApplyQueueEnabled() || aiApplyEnrollmentSql("a") === "FALSE") return false;
  const profiles = (input as { profiles?: { candidateId: string; busy?: boolean }[] } | null)?.profiles;
  if (!Array.isArray(profiles) || !profiles.length || profiles.some(profile => !uuid.test(profile.candidateId))) return false;
  const origins = registeredBrowserOrigins(input);
  const atsOrigins = registeredAtsPreparationOrigins(input);
  const atsOnly = isAtsPreparationOnly(input);
  const available = profiles.filter(p => !atsOnly || !p.busy).map(p => p.candidateId);
  if (!available.length) return false;
  const scope = preparationScope(request,input);
  const route = pickupRoute("$4");
  const pending = await queryOne<{ applicationId: string; actor: string; workerId: string; runId: string; createdAt: string }>(`
    SELECT a.id AS "applicationId", h.requested_by AS actor, w.id AS "workerId", e.id AS "runId",
      h.created_at::text AS "createdAt"
    FROM browser_worker_queue_workers w
    JOIN applications a ON a.candidate_id=ANY($2::uuid[]) AND a.candidate_id=ANY(w.advertised_candidate_ids) AND ${labProfileEnabled("w","a.candidate_id")}
    JOIN browser_worker_queue_handoffs h ON h.application_id=a.id AND h.reason='staff_reset_waiting_worker'
    JOIN jobs j ON j.id=a.job_id
    ${route.join}
    JOIN LATERAL (SELECT r.id,r.idempotency_key,r.idempotency_key LIKE 'muse-stuck:%' AS "dedicatedReturn",
      r.idempotency_key LIKE 'muse-stuck:recheck:%' AS "rechecked" FROM browser_worker_queue_routing_events r
      WHERE r.application_id=h.application_id AND r.requested_by=h.requested_by
        AND r.reason=h.reason AND r.created_at=h.created_at ORDER BY r.id DESC LIMIT 1) e ON true
    WHERE w.credential_hash=$1 AND w.revoked_at IS NULL AND ${aiApplyEnrollmentSql("a")}
      AND ${rosterLabSql("w","a.candidate_id")}
      AND (strpos(e.idempotency_key, ':pc:')=0 OR split_part(e.idempotency_key, ':pc:', 2)=w.id::text)
      AND (e."dedicatedReturn" IS NOT TRUE OR (${enabledLabCount("a.candidate_id")}=1 AND site.policy->>'kind'='ats_preparation'))
      ${atsOnly ? "" : 'AND e."rechecked" IS NOT TRUE'}
      ${scope ? "AND a.id=ANY($6::uuid[])" : ""}
      AND (w.next_claim_at IS NULL OR w.next_claim_at<=now())
      ${atsOnly ? `AND site.policy->>'kind'='ats_preparation' AND ${preparationCapabilitySql("site.policy")}=ANY($5::text[])` : ""}
      ${route.external ? "AND (application_route.id IS NULL OR w.application_route_support IS TRUE)" : ""}
      AND (site.policy IS NULL OR
        (site.policy->>'kind'='ats_preparation' AND ${preparationCapabilitySql("site.policy")}=ANY($5::text[]) AND
          ${preparationCapabilitySql("site.policy")}=ANY(w.ats_preparation_origins)) OR
        (site.policy->>'kind' IS DISTINCT FROM 'ats_preparation' AND site.policy->>'origin'=ANY($3::text[]) AND
          site.policy->>'origin'=ANY(w.browser_submission_origins)))
      AND NOT ${pcCompletingAiSubmissionSql}
      AND ${atsOnly ? `${labPreparationSlot("w")} AND ${labPreparationProfileFree("w","a.candidate_id")}`
        : "NOT EXISTS (SELECT FROM browser_worker_queue_jobs busy WHERE busy.worker_id=w.id AND busy.status='leased')"}
    ORDER BY h.created_at,h.application_id LIMIT 1`,
  [workerHash(request),available,origins,JSON.stringify(configuredBrowserRoutePolicies()),atsOrigins,...(scope ? [scope] : [])]);
  if (!pending) return false;
  try {
    const result = await routeAiApplyTicket(pending.applicationId, pending.actor, "reset-pickup:" + pending.runId,
      pending.workerId, false, false, undefined, { runId: pending.runId, createdAt: pending.createdAt, dispatching: true }, "system", atsOnly ? atsOrigins : undefined);
    return Boolean(result.requestId && result.reason === null);
  } catch (error) {
    // Another eligible PC or a staff action may have consumed this exact intent.
    if (error instanceof BrowserWorkerQueueError && error.status === 409) return false;
    throw error;
  }
}

export async function recoverPendingAiHandoff() {
  if (!isAiApplyQueueEnabled()) return false;
  const pending = await queryOne<{ application_id: string }>(
    `SELECT h.application_id FROM browser_worker_queue_handoffs h JOIN applications a ON a.id=h.application_id
       WHERE h.reason='review_handoff_pending' AND ${aiApplyEnrollmentSql("a")} AND NOT ${museStuckHeldSql("a")}
       ORDER BY h.created_at,h.application_id LIMIT 1`);
  if (!pending) return false;
  await dispatchReviewedAiTicket(pending.application_id);
  return true;
}
