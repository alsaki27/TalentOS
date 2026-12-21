import { aiApplyStateJoins, aiHandoffEventId, aiRunReasonSql } from "@/server/repositories/aiApplyQueueProjection";
import { pinnedJobUrlSql } from './browserWorkerEmployerPolicy';
import { genericPreparationEnabled, glassdoorEvidenceSql, portalAccessEnabled } from "./portalPermission";
import { applicationRoutePinCurrentSql } from "./jobApplicationRouteProjection";
import { aiApplyEnrollmentSql } from './aiApplyEnrollment';

export function scopedQuestionsEnabled() {
  return process.env.AI_APPLY_QUESTION_GROUPS_V1==="true" && portalAccessEnabled();
}

// A board may be the source even though the worker observed the question
// at a verified employer. Never resolve an old grant against a new route.
export function answerRunUrlSql(q: "q" | "w" = "q") {
  const original=pinnedJobUrlSql(q);
  if (!scopedQuestionsEnabled()) return original;
  return `(CASE WHEN ${q}.portal_access_id IS NULL THEN ${original}
    WHEN ${q}.queue_lane='ai_apply' AND ${q}.status='needs_human'
      AND ${q}.result->>'reason' IN ('missing_required_answers','missing_verified_contact')
      AND ${q}.browser_policy->>'kind'='ats_preparation' AND ${applicationRoutePinCurrentSql(q,"j")}
      AND EXISTS (SELECT FROM ai_apply_portal_grants g JOIN profiles reviewer ON reviewer.user_id=g.approved_by AND reviewer.is_active
        WHERE g.id=${q}.portal_access_id AND g.candidate_id=${q}.candidate_id AND g.application_id=${q}.application_id
          AND g.job_id=${q}.job_id AND g.destination=${q}.job_url AND g.route_id=${q}.application_route_id
          AND g.route_version=${q}.application_route_version AND g.adapter=${q}.browser_policy->>'portal'
          AND ${genericPreparationEnabled() ? "(g.adapter<>'generic' OR ai_apply_generic_permitted(g.id))" : "g.adapter<>'generic'"}
          AND EXISTS (SELECT FROM job_application_routes r WHERE r.id=g.route_id AND ${glassdoorEvidenceSql("r")})
          AND g.source_authorized AND g.candidate_authorized AND 'facts'=ANY(g.operations)
          AND g.revoked_at IS NULL AND g.approved_at<=now() AND g.expires_at>clock_timestamp()
          AND ai_apply_route_issue(g.application_id,${q}.id) IS NULL)
    THEN ${q}.job_url END)`;
}

// Saving a reusable fact and requesting a retry are different actions. Only
// consider approvals recorded through a ticket. Candidate replies retain the
// original email reference, so the final check also verifies its thread.
export const reportedAnswerApprovalSql = (report: "q" | "reported") => `EXISTS (
  SELECT FROM candidate_application_facts f WHERE f.candidate_id=${report}.candidate_id
    AND f.review_state='approved' AND f.reviewed_at>${report}.completed_at
    AND ((f.source_kind='document' AND f.source_ref='staff-entry:'||f.reviewed_by_user_id::text||':worker-request:'||${report}.id::text)
      OR (f.source_kind='candidate_attested' AND f.source_ref LIKE 'candidate-reply:%')))`;

// Cheap prefilter only. The recovery service checks every reported answer and
// revalidates the evidence before creating a request for the original PC.
export const possibleAnsweredStopSql = () => `q.queue_lane='ai_apply' AND ${aiApplyEnrollmentSql("q")}
  AND q.status='needs_human' AND q.result->>'reason' IN ('missing_required_answers','missing_verified_contact')
  AND ${reportedAnswerApprovalSql("q")}
  AND NOT EXISTS (SELECT FROM browser_worker_queue_jobs newer WHERE newer.application_id=q.application_id AND (newer.created_at,newer.id)>(q.created_at,q.id))
  AND NOT EXISTS (SELECT FROM browser_worker_queue_handoffs h WHERE h.application_id=q.application_id)
  AND NOT EXISTS (SELECT FROM browser_worker_submission_attempts t WHERE t.application_id=q.application_id)`;

// The same effective activity shown in the queue. Later routing decisions, reservations and
// completed applications invalidate a staff action on the earlier run.
export const currentAiBlockSql = () => `SELECT a.id AS application_id,a.candidate_id,a.job_id,
  CASE WHEN ai_issue.application_id IS NOT NULL THEN (${aiHandoffEventId}) ELSE ai_job.id END AS run_id,
  COALESCE(ai_issue.reason,${aiRunReasonSql}) AS reason,ai_state.status,
  CASE WHEN ai_issue.application_id IS NULL THEN ai_job.worker_id END AS worker_id,
  COALESCE(ai_issue.requested_by,ai_job.requested_by) AS requester
  FROM applications a ${aiApplyStateJoins()}
  WHERE ai_state.status IN ('needs_human','failed','routing_blocked') AND ai_attempt.request_id IS NULL
    AND ${aiApplyEnrollmentSql('a')} AND (ai_issue.application_id IS NOT NULL OR EXISTS (
      SELECT FROM browser_worker_queue_jobs q JOIN jobs j ON j.id=a.job_id
      WHERE q.id=ai_job.id AND q.candidate_id=a.candidate_id AND q.job_id=a.job_id AND q.job_url=${answerRunUrlSql()}))
    AND a.applied_at IS NULL AND a.ae_applied_at IS NULL AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'`;

// Fact revisions have mutable approval and revocation fields. Cover those fields, the
// candidate profile and expiry crossing between resolution and the queue transaction.
export const answerEvidenceSql = (candidate: string) => `(SELECT md5(to_jsonb(person)::text || COALESCE((
  SELECT string_agg(md5(to_jsonb(f)::text) || ':' || (f.expires_at IS NULL OR f.expires_at>statement_timestamp())::text, ',' ORDER BY f.id,f.revision)
  FROM candidate_application_facts f WHERE f.candidate_id=person.id),'')) FROM candidates person WHERE person.id=${candidate})`;

// A pool reset becomes current before any new worker request exists. Supersede
// older reports on both reset paths without changing their immutable history.
export const noLaterStaffResetSql = (report: "q" | "r" | "w") => `NOT EXISTS (
  SELECT FROM browser_worker_queue_routing_events reset
  WHERE reset.application_id=a.id AND reset.reason IN ('staff_reset_waiting_worker','staff_reset')
    AND reset.created_at>${report}.completed_at)`;

// A prepared result remains immutable. Only its expired browser lease can be
// replaced, and only while the exact reviewed request is still current.
export const browserGrantRetrySql = (run: "q" | "old", reason: string) => `
  ${run}.queue_lane='ai_apply' AND ${run}.status='prepared' AND ${run}.lease_expires_at<=now()
  AND ${run}.result @> '{"reason":"final_review_ready","submissionReady":true,"browserReview":true}'::jsonb
  AND ${reason} IN ('submission_authorization_expired','submission_grant_facts_changed','submission_grant_lease_expired')
  AND NOT EXISTS (SELECT FROM browser_worker_queue_jobs newer WHERE newer.application_id=${run}.application_id
    AND (newer.created_at,newer.id)>(${run}.created_at,${run}.id))
  AND NOT EXISTS (SELECT FROM browser_worker_submission_attempts t WHERE t.application_id=${run}.application_id)
  AND NOT EXISTS (SELECT FROM browser_worker_queue_routing_events e WHERE e.application_id=${run}.application_id
    AND e.reason IN ('manual_takeover','staff_reset_waiting_worker','staff_reset') AND e.created_at>${run}.completed_at)
  AND (SELECT count(*) FROM browser_worker_queue_jobs retry WHERE retry.application_id=${run}.application_id
    AND retry.queue_lane='ai_apply' AND starts_with(retry.idempotency_key,'ai:grant-retry:')
    AND retry.created_at>now()-interval '24 hours')<2`;

export type AiApplyRecovery = { runId: string; reason: string; answerEvidence?: string; grantProfileVersion?: string };
