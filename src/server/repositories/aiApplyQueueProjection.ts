import { aiApplyEnrollmentSql, aiApplyQueueEnrollmentSql } from "../services/aiApplyEnrollment";
import { checkingAnswersSql } from "../services/aiApplyAgents/answerHandoff";

export const aiGrantRefusalReasonSql = (job: "ai_job" | "q") => `(SELECT e.reason
  FROM browser_worker_queue_routing_events e WHERE e.application_id=${job}.application_id
    AND e.requested_by=${job}.requested_by AND e.idempotency_key='browser-grant:'||${job}.id::text
    AND starts_with(e.reason,'submission_grant_'))`;

// The application row remains canonical. Only the latest AI handoff determines its
// work list. A receipt reservation takes precedence over all later routing messages.
export const aiRunStatusSql = (checkAnswers = false) => `CASE
  WHEN ai_attempt.status='submission_unknown' AND ai_attempt.expires_at>now() AND ai_attempt.observed_reason IS NULL THEN 'submitting'
  WHEN ai_attempt.status IS NOT NULL THEN ai_attempt.status
  ${checkAnswers ? `WHEN ${checkingAnswersSql("ai_job")} THEN 'checking_answers'` : ""}
  WHEN ai_job.status='queued' AND NOT (${aiApplyQueueEnrollmentSql("ai_job")}) THEN 'pilot_paused'
  WHEN ai_job.status='parked' THEN 'needs_human'
  WHEN ai_job.status='prepared' AND ai_job.result @> '{"manualReview":true}'::jsonb THEN 'needs_human'
  WHEN ai_job.status IN ('leased','prepared') AND ai_job.lease_expires_at<=now() THEN 'needs_human'
  WHEN ai_job.status='queued' AND ai_job.pickup_after>now() THEN 'scheduled'
  WHEN ai_job.status='queued' AND COALESCE(ai_job.pickup_after,ai_job.created_at)<=now()-interval '15 minutes' THEN 'needs_human'
  ELSE ai_job.status END`;

export const aiRunReasonSql = `CASE WHEN ai_state.status='submitting' THEN NULL
  WHEN ai_state.status='checking_answers' THEN 'checking_answers'
  WHEN ai_state.status='pilot_paused' THEN 'pilot_enrollment_paused'
  WHEN ai_attempt.status='submission_unknown' THEN COALESCE(ai_attempt.observed_reason,'submission_unknown')
  WHEN ai_attempt.status IS NOT NULL THEN ai_attempt.status
  WHEN ai_job.status='prepared' AND ai_job.result @> '{"manualReview":true}'::jsonb THEN 'manual_final_review_ready'
  WHEN ai_job.status='parked' THEN 'captcha_required'
  WHEN ai_job.status='prepared' THEN COALESCE(${aiGrantRefusalReasonSql("ai_job")},
    CASE WHEN ai_state.status='needs_human' THEN 'submission_authorization_expired' ELSE ai_job.result->>'reason' END)
  WHEN ai_job.status='leased' AND ai_state.status='needs_human' THEN 'worker_lease_expired'
  WHEN ai_job.status='queued' AND ai_state.status='needs_human' THEN 'worker_pickup_timed_out'
  ELSE ai_job.result->>'reason' END`;

// The receipt stays historical. Current queue badges require the owning PC's
// fresh native group acknowledgement for this exact request.
export const currentReviewTabSql = `COALESCE(
  ai_pc.revoked_at IS NULL AND
  (to_jsonb(ai_pc)->'lab_controls'->'reviewPresence'->>'checkedAt')::timestamptz>now()-interval '90 seconds'
  AND (to_jsonb(ai_pc)->'lab_controls'->'reviewPresence'->'ready') ? ai_job.id::text,FALSE)`;
export const aiCurrentRunReasonSql = `CASE
  WHEN ai_state.status IN ('needs_human','prepared') AND ai_attempt.status IS NULL
    AND ai_job.status='prepared' AND ai_job.result @> '{"manualReview":true}'::jsonb AND NOT (${currentReviewTabSql})
    THEN 'review_draft_unverified'
  ELSE (${aiRunReasonSql}) END`;

// Queue display only. Discovery can precede a routing event. Such a case
// has no worker, requester or reset ID and must never enter dispatch SQL.
const discoveryIssue = `LATERAL (
    SELECT h.application_id,h.requested_by,h.reason,h.created_at FROM browser_worker_queue_handoffs h
    WHERE h.application_id=a.id
    UNION ALL
    (SELECT a.id,NULL::uuid,'portal_discovery_needed',x.observed_at
     FROM portal_discovery_case_occurrences x JOIN portal_discovery_cases d ON d.id=x.case_id
     WHERE x.application_id=a.id AND x.queue_job_id IS NULL AND d.status IN ('open','assigned')
       AND ai_attempt.application_id IS NULL AND ai_job.id IS NULL
       AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'
       AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
       AND NOT EXISTS (SELECT FROM browser_worker_queue_handoffs h WHERE h.application_id=a.id)
     ORDER BY x.observed_at DESC,d.id DESC LIMIT 1)
  )`;

// This lookup runs for every ticket the queue considers. Read the policy column
// directly: converting the whole job row also unpacks its stored worker report.
export const aiApplyStateJoins = (checkAnswers = false, displayDiscovery = false) => `
  LEFT JOIN LATERAL (
    SELECT id,candidate_id,job_id,application_id,queue_lane,status,result,attempt,worker_id,requested_by,idempotency_key,created_at,started_at,completed_at,lease_expires_at,pickup_after,
      browser_policy
    FROM browser_worker_queue_jobs q WHERE application_id=a.id AND queue_lane='ai_apply'
    ORDER BY created_at DESC,id DESC LIMIT 1
  ) ai_job ON true
  LEFT JOIN browser_worker_queue_workers ai_pc ON ai_pc.id=ai_job.worker_id
  LEFT JOIN browser_worker_submission_attempts ai_attempt ON ai_attempt.application_id=a.id
  LEFT JOIN ${displayDiscovery ? discoveryIssue : 'browser_worker_queue_handoffs'} ai_issue ON ai_issue.application_id=a.id
    AND ai_attempt.request_id IS NULL
    AND (ai_issue.reason<>'review_handoff_pending' OR ${aiApplyEnrollmentSql("a")})
    AND (ai_job.id IS NULL OR (ai_issue.created_at>ai_job.created_at AND NOT (
      (ai_job.status='queued' AND COALESCE(ai_job.pickup_after,ai_job.created_at)>now()-interval '15 minutes')
      OR (ai_job.status IN ('leased','prepared') AND ai_job.lease_expires_at>now())
      OR ai_job.status='parked')))
  CROSS JOIN LATERAL (SELECT CASE WHEN ai_issue.reason='staff_reset_waiting_worker' AND NOT (${aiApplyEnrollmentSql("a")}) THEN 'pilot_paused'
    WHEN ai_issue.reason='staff_reset_waiting_worker' THEN 'queued'
    WHEN ai_issue.application_id IS NOT NULL THEN 'routing_blocked'
    ELSE ${aiRunStatusSql(checkAnswers)} END AS status) ai_state`;

export const aiApplyOwnsTicket = `(ai_state.status IN ('scheduled','queued','leased','prepared','submitting','checking_answers')
  AND COALESCE(a.application_stage,a.ae_stage)='ready_for_application' AND a.applied_at IS NULL AND a.ae_applied_at IS NULL) IS TRUE`;

// A current routing handoff has no assigned worker, even if an older run had one.
export const aiApplyHasAssignedActivity = "(ai_state.status <> 'routing_blocked' AND ai_job.worker_id IS NOT NULL)";
// A review can be waiting for a PC or blocked before a run ID exists.
// Keep this display scope separate from both manual ownership and bulk resets.
export const aiApplyHistoryVisible = "ai_state.status IS NOT NULL";
// Same rule as isAppliedTicket, which gives a row its Applied badge.
export const aiApplyApplied = `(ai_state.status='submitted' OR a.applied_at IS NOT NULL OR a.ae_applied_at IS NOT NULL
  OR COALESCE(a.application_stage,a.ae_stage)='applied') IS TRUE`;
export const aiApplyRoutingPending = `(ai_issue.reason='review_handoff_pending'
  AND ai_issue.created_at > now()-interval '2 minutes'
  AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'
  AND a.applied_at IS NULL AND a.ae_applied_at IS NULL) IS TRUE`;
export const aiApplyInProgress = `(${aiApplyOwnsTicket} OR ${aiApplyRoutingPending})`;

export function aiApplyManualTakeoverSql(application: "a" | "changed") {
  // A staff PDF repair also reserves the ticket until an individual reset.
  return `COALESCE((SELECT ownership.reason FROM browser_worker_queue_routing_events ownership
    WHERE ownership.application_id=${application}.id AND ownership.reason IN ('manual_takeover','approved_pdf_restored_hold','staff_reset')
    ORDER BY ownership.created_at DESC,ownership.id DESC LIMIT 1),'') IN ('manual_takeover','approved_pdf_restored_hold')`;
}

// A second review can supersede an answer stop in the UI. Ordinary dispatch
// correctly refuses to retry that run. Only an explicit, versioned staff reset
// may replace the pending review, never a new review or a background poll.
export const canResetAnswerHandoffSql = `(ai_issue.reason='review_handoff_pending'
  AND ai_state.status='routing_blocked' AND ai_attempt.application_id IS NULL
  AND ((ai_job.status='needs_human' AND ai_job.result->>'reason'='missing_required_answers')
    -- The worker could not read the approved answers, so no form was filled.
    OR (ai_job.status='failed' AND ai_job.result->>'reason'='approved_answers_load_failed'))
  AND ai_job.browser_policy->>'kind'='ats_preparation'
  AND ai_job.candidate_id=a.candidate_id AND ai_job.job_id=a.job_id
  AND ai_job.completed_at<ai_issue.created_at AND ai_job.completed_at<=now()-interval '2 minutes'
  AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'
  AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
  AND NOT (${aiApplyManualTakeoverSql("a")})) IS TRUE`;

export const aiApplyNeedsAttention = `((ai_state.status IN ('submission_unknown','receipt_sync_pending') OR
  ((ai_state.status IN ('needs_human','routing_blocked','failed') OR
    (ai_state.status='prepared' AND ai_job.result @> '{"manualReview":true}'::jsonb AND NOT (${currentReviewTabSql})))
    AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
   AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'))
   AND ai_issue.reason IS DISTINCT FROM 'manual_takeover' AND NOT (${aiApplyRoutingPending}))`;

export const aiHandoffEventId = `SELECT r.id FROM browser_worker_queue_routing_events r
  WHERE r.application_id=ai_issue.application_id AND r.reason=ai_issue.reason AND r.requested_by=ai_issue.requested_by
    AND (r.created_at=ai_issue.created_at OR r.idempotency_key='backlog:'||ai_issue.application_id::text||':'||extract(epoch FROM ai_issue.created_at)::text)
  ORDER BY r.created_at DESC,r.id DESC LIMIT 1`;

export const aiApplyDetailsJoins = `
  LEFT JOIN profiles ai_requester ON ai_requester.user_id=COALESCE(ai_issue.requested_by,ai_job.requested_by)`;

export const visibleQuestionsSql = `CASE WHEN ai_state.status='checking_answers' THEN '[]'::jsonb
  ELSE COALESCE(ai_job.result->'missingQuestions','[]'::jsonb) END`;

const aiApplyCompletedAt = `CASE WHEN ai_state.status='submitting' THEN NULL ELSE COALESCE(ai_attempt.confirmed_at,ai_attempt.observed_at,
    CASE WHEN ai_attempt.status='submission_unknown' THEN ai_attempt.expires_at END,ai_job.completed_at) END`;

export const aiApplyLatestActivityAt = `CASE WHEN ai_issue.application_id IS NOT NULL THEN ai_issue.created_at
  ELSE COALESCE(${aiApplyCompletedAt}, ai_attempt.started_at, ai_job.started_at, ai_job.created_at) END`;

export const staffReceiptSql = "ai_attempt.receipt->>'kind'='staff_verified_worker_submission'";
export const emailReceiptSql = "ai_attempt.receipt->>'kind'='linkedin_email_confirmation'";
export const receiptProviderTimeSql = `CASE WHEN ${emailReceiptSql} THEN ai_attempt.receipt->>'confirmedByProviderAt' END`;
export const nativeLinkedInAttemptSql = "(to_jsonb(ai_job)->'browser_policy'->>'kind'='linkedin_easy_apply' AND ai_attempt.request_id=ai_job.id) IS TRUE";
export const receiptPostingUrlSql = `CASE WHEN ai_attempt.receipt->>'confirmationKind'='linkedin_posting_applied' THEN ai_attempt.receipt->>'jobUrl' END`;
export const receiptReferenceSql = `CASE WHEN ${staffReceiptSql} OR ${emailReceiptSql} OR ai_attempt.receipt->>'confirmationKind'='linkedin_posting_applied'
  THEN NULL ELSE ai_attempt.external_reference END`;

// Use the same proof for queue priority, the staff badge and restricted follow-up claims.
export const answerResumeJoinSql = (job: "ai_job" | "q") => `answered.id=CASE
    WHEN ${job}.idempotency_key ~ '^ai:resume:[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
      THEN split_part(${job}.idempotency_key,':',3)::uuid END
    AND ${job}.queue_lane='ai_apply' AND answered.queue_lane='ai_apply'
    AND answered.application_id=${job}.application_id AND answered.candidate_id=${job}.candidate_id AND answered.job_id=${job}.job_id
    AND answered.status='needs_human' AND answered.result->>'reason' IN ('missing_required_answers','missing_verified_contact')`;

export const aiApplyDetails = `CASE WHEN ai_issue.reason='staff_reset_waiting_worker' THEN jsonb_build_object(
  'status',ai_state.status,'requestId',NULL,'routingEventId',(${aiHandoffEventId}),'attempt',0,
  'workerId',NULL,'workerLabel','First available eligible PC','workerLastSeenAt',NULL,
  'requestedBy',ai_issue.requested_by,'requestedByName',ai_requester.display_name,'createdAt',ai_issue.created_at,'lastActivityAt',ai_issue.created_at,
  'startedAt',NULL,'completedAt',NULL,'reason',CASE WHEN ai_state.status='pilot_paused' THEN 'pilot_enrollment_paused' ELSE ai_issue.reason END,'missingQuestions','[]'::jsonb)
  WHEN ai_state.status='routing_blocked' THEN jsonb_build_object(
  'status',ai_state.status,'requestId',NULL,'routingEventId',(${aiHandoffEventId}),'attempt',0,'workerId',NULL,'workerLabel',NULL,'workerLastSeenAt',NULL,
  'canResetAnswerHandoff',${canResetAnswerHandoffSql},
  'requestedBy',ai_issue.requested_by,'requestedByName',ai_requester.display_name,'createdAt',ai_issue.created_at,'lastActivityAt',ai_issue.created_at,
  'startedAt',NULL,'completedAt',NULL,'reason',ai_issue.reason,'missingQuestions','[]'::jsonb)
  WHEN ai_state.status IS NOT NULL THEN jsonb_build_object(
  'status',ai_state.status, 'requestId',ai_job.id,'attempt',COALESCE(ai_job.attempt,0),
  'answerPriority',CASE WHEN ai_state.status IN ('scheduled','queued') AND ai_job.idempotency_key LIKE 'ai:resume:%'
    THEN EXISTS (SELECT FROM browser_worker_queue_jobs answered WHERE ${answerResumeJoinSql("ai_job")}) ELSE false END,
  'workerId',ai_job.worker_id,'workerLabel',ai_pc.label,'workerLastSeenAt',ai_pc.last_seen_at,
  'requestedBy',COALESCE(ai_issue.requested_by,ai_job.requested_by),'requestedByName',ai_requester.display_name,
  'createdAt',COALESCE(ai_issue.created_at,ai_job.created_at),'startedAt',ai_job.started_at,
  'lastActivityAt',${aiApplyLatestActivityAt},
  'nextPickupAt',CASE WHEN ai_state.status='scheduled' THEN ai_job.pickup_after END,
  'receiptReference',${receiptReferenceSql},'receiptEvidenceType',to_jsonb(ai_attempt)->>'evidence_type',
  'receiptPostingUrl',${receiptPostingUrlSql},
  'receiptConfirmedAt',ai_attempt.confirmed_at,'submissionStartedAt',ai_attempt.started_at,
  'attemptId',ai_attempt.id,'submissionExpiresAt',ai_attempt.expires_at,
  'nativeLinkedInAttempt',${nativeLinkedInAttemptSql},
  'emailVerifiedReceipt',${emailReceiptSql},'receiptProviderSentAt',${receiptProviderTimeSql},
  'workerConfirmationImage',(jsonb_typeof(ai_attempt.receipt->'confirmationImage')='string'
      AND ai_attempt.confirmed_at IS NOT NULL AND ai_attempt.request_id=ai_job.id) IS TRUE,
  'staffVerifiedReceipt',${staffReceiptSql},
  'receiptProofId',CASE WHEN ${staffReceiptSql} THEN ai_attempt.receipt->>'proofId' END,
  'receiptVerifiedByName',CASE WHEN ${staffReceiptSql} THEN coalesce((SELECT p.display_name FROM profiles p
      WHERE p.user_id=(ai_attempt.receipt->>'verifiedBy')::uuid),ai_attempt.receipt->>'verifiedBy') END,
  'completedAt',${aiApplyCompletedAt},
  'reason',${aiCurrentRunReasonSql},
  'informationReason',ai_job.result->>'informationReason',
  'missingQuestions',${visibleQuestionsSql}) END`;

// A person saying "applied" needs no proof, so a finished but unconfirmed submission does not stop them.
// It still does while the worker may be submitting right now.
function unconfirmedAttemptSql(application: "a" | "applications", recordingManualReview: boolean) {
  return `EXISTS (SELECT 1 FROM browser_worker_submission_attempts t
    WHERE t.application_id=${application}.id AND ${recordingManualReview
      ? "t.status='submission_unknown' AND t.expires_at>now()"
      : "t.status IN ('submission_unknown','receipt_sync_pending')"})`;
}

/** A worker may already have sent this one. Keep it out of lists of tickets to apply to. */
export function unconfirmedSubmissionSql(application: "a" | "applications") {
  return `(${unconfirmedAttemptSql(application, false)} OR EXISTS (SELECT 1 FROM browser_worker_queue_jobs u
    WHERE u.application_id=${application}.id AND u.queue_lane='ai_apply' AND u.status='submission_unknown'))`;
}

export function manualApplyBlockedFor(application: "a" | "applications", recordingManualReview = false) {
  return `${unconfirmedAttemptSql(application, recordingManualReview)}
    OR EXISTS (SELECT 1 FROM browser_worker_queue_jobs r WHERE r.application_id=${application}.id AND r.queue_lane='ai_apply'
      AND (r.status IN (${recordingManualReview ? "" : "'submission_unknown',"}'parked') ${
        // A person who already applied by hand may record it while a run is only waiting.
        // No worker holds it, and workers never claim an applied ticket.
        recordingManualReview ? "" : `OR (r.status='queued' AND ${aiApplyQueueEnrollmentSql("r")} AND COALESCE(r.pickup_after,r.created_at)>now()-interval '15 minutes')`} OR
        (r.status='leased' AND r.lease_expires_at>now()) OR
        (r.status='prepared' AND r.lease_expires_at>now()
          ${recordingManualReview ? `AND NOT COALESCE(r.result @> '{"status":"prepared","reason":"final_review_ready","manualReview":true}'::jsonb, FALSE)` : ""})))`;
}
/** Stops a move to or from the Muse queues only while a worker holds the ticket or a submission is unconfirmed.
 * Stopped and waiting runs stay idle there, because workers only claim Ready for AE Application tickets. */
export function museMoveBlockedSql(application: "a" | "applications", recordingManualReview = false) {
  return `${unconfirmedAttemptSql(application, recordingManualReview)}
    OR EXISTS (SELECT 1 FROM browser_worker_queue_jobs r WHERE r.application_id=${application}.id AND r.queue_lane='ai_apply'
      AND (${recordingManualReview ? "" : "r.status='submission_unknown' OR "}(r.status IN ('leased','prepared') AND r.lease_expires_at>now())))`;
}

export const manualApplyBlocked = (recordingManualReview = false) => manualApplyBlockedFor("applications", recordingManualReview);
