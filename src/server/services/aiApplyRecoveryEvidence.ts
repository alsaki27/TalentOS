import { aiApplyStateJoins, aiHandoffEventId, aiRunReasonSql } from "@/server/repositories/aiApplyQueueProjection";
import { pinnedJobUrlSql } from './browserWorkerEmployerPolicy';
import { aiApplyEnrollmentSql } from './aiApplyEnrollment';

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
      WHERE q.id=ai_job.id AND q.candidate_id=a.candidate_id AND q.job_id=a.job_id AND q.job_url=${pinnedJobUrlSql()}))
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

export type AiApplyRecovery = { runId: string; reason: string; answerEvidence?: string };
