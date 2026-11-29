import { BROWSER_QUEUE_JOB_URL_SQL } from "@/lib/browserWorkerQueuePosting";
import { queryOne } from "@/server/db/neon";
import { aiApplyEnrollmentSql } from "./aiApplyEnrollment";
import { LINKEDIN_ORIGIN, linkedInBrowserEnabled } from "./browserWorkerEmployerPolicy";
import { browserQueueSnapshotSql as snapshot, pcCompletingAiSubmissionSql, workerHash } from "./browserWorkerQueueService";
import { dispatchReviewedAiTicket } from "./aiApplyRoutingService";

// An idle worker may discover a ticket reviewed before the AI queue or the PC
// existed. Persist the original staff reviewer, then reuse normal review routing.
// A preparation failure or an uncertain delivery requires staff intervention.
export async function discoverReviewedLinkedInTicket(request: Request, input: unknown): Promise<boolean> {
  if (!linkedInBrowserEnabled() || aiApplyEnrollmentSql("a") === "FALSE") return false;
  const body = input as { profiles?: { candidateId: string }[]; browserSubmissionOrigins?: string[] };
  // The claims service has already validated this body and authenticated the PC.
  if (!body?.browserSubmissionOrigins?.includes(LINKEDIN_ORIGIN) || !body.profiles?.length) return false;
  const recoverable = "('candidate_profile_not_registered','linkedin_submit_worker_unavailable','linkedin_browser_submission_unavailable','multiple_candidate_workers','approved_pdf_unavailable','review_incomplete','ticket_not_ready','candidate_not_applying','candidate_inactive','posting_closed','unsupported_platform','posting_company_unverified')";
  const candidateIds = body.profiles.map(p => p.candidateId);
  const discovered = await queryOne<{application_id: string}>(`
    WITH worker AS MATERIALIZED (
      SELECT w.id, w.advertised_candidate_ids FROM browser_worker_queue_workers w
      WHERE w.credential_hash=$1 AND w.revoked_at IS NULL AND $3=ANY(w.browser_submission_origins)
        AND (w.next_claim_at IS NULL OR w.next_claim_at<=now())
        AND NOT ${pcCompletingAiSubmissionSql}
        AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_jobs busy
          WHERE busy.worker_id=w.id AND (busy.status='leased' OR (busy.status='queued'
            AND busy.candidate_id=ANY($2::uuid[]) AND (busy.pickup_after IS NULL OR busy.pickup_after<=now())
            AND (busy.browser_policy IS NULL OR (busy.browser_policy->>'origin')=ANY(w.browser_submission_origins)))))
      FOR NO KEY UPDATE OF w SKIP LOCKED
    ), picked AS MATERIALIZED (
      SELECT a.id, reviewer.user_id, h.reason='review_handoff_pending' AS pending FROM worker w JOIN applications a
        ON a.candidate_id=ANY(w.advertised_candidate_ids) AND a.candidate_id=ANY($2::uuid[])
      ${snapshot.sourceJoins}
      LEFT JOIN browser_worker_queue_handoffs h ON h.application_id=a.id
      JOIN profiles reviewer ON reviewer.is_active AND reviewer.user_id=CASE WHEN h.reason='review_handoff_pending'
        THEN h.requested_by ELSE coalesce(a.ae_reviewed_by_user_id,a.reviewed_by_user_id,h.requested_by) END
      WHERE ${aiApplyEnrollmentSql("a")} AND ${snapshot.ready} AND ${BROWSER_QUEUE_JOB_URL_SQL} IS NOT NULL
        AND coalesce(a.source_type,'')<>'custom_interview'
        AND (a.review_status='approved' OR a.ae_reviewed_at IS NOT NULL)
        AND (h.application_id IS NULL OR h.reason='review_handoff_pending' OR h.reason IN ${recoverable})
        AND NOT EXISTS (SELECT 1 FROM browser_worker_submission_attempts s WHERE s.application_id=a.id)
        AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_jobs q WHERE q.application_id=a.id AND
          (q.status IN ('queued','leased','submission_unknown') OR (q.queue_lane='ai_apply' AND
            NOT (q.status='failed' AND q.attempt=0 AND q.started_at IS NULL AND
              coalesce(q.result->>'reason','')='worker_pickup_timed_out'))))
        AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_workers other WHERE other.id<>w.id AND other.revoked_at IS NULL
          AND a.candidate_id=ANY(other.advertised_candidate_ids) AND $3=ANY(other.browser_submission_origins))
      ORDER BY (h.reason IS NOT DISTINCT FROM 'review_handoff_pending') DESC,a.ae_reviewed_at NULLS LAST,a.id
      LIMIT 1
    ), locked AS MATERIALIZED (
      SELECT picked.* FROM picked JOIN applications a ON a.id=picked.id
      FOR UPDATE OF a SKIP LOCKED
    ), created AS (
      INSERT INTO browser_worker_queue_handoffs AS h(application_id,requested_by)
      SELECT id,user_id FROM locked WHERE pending IS DISTINCT FROM true
      ON CONFLICT(application_id) DO UPDATE SET reason='review_handoff_pending',
        requested_by=EXCLUDED.requested_by,created_at=clock_timestamp()
        WHERE h.reason IN ${recoverable}
      RETURNING application_id
    ) SELECT application_id FROM created UNION ALL SELECT id FROM locked WHERE pending IS TRUE`,
    [workerHash(request),candidateIds,LINKEDIN_ORIGIN]);
  if (!discovered) return false;
  await dispatchReviewedAiTicket(discovered.application_id);
  return true;
}
