import { query, queryOne } from "@/server/db/neon";
import { portalKey } from "@/lib/employerAccountObservation";
import type { AccountTicketReviewInput } from "@/lib/employerAccountTicketReview";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";

type TicketSource = {
  candidate_id: string; job_url: string; source_candidate_id: string;
  portal_key: string; portal_origin: string; source_event_type: string;
};
type ReviewRow = {
  id: string; application_id: string; candidate_id: string; portal_key: string;
  portal_origin: string; review_state: string; source_observation_id: string;
  proof_id: string | null; reviewed_by: string; reviewed_at: string; idempotency_key: string;
};

/** Observations establish provenance only. The staff review and a same-ticket image establish an attested outcome. */
export async function recordEmployerAccountTicketReview(
  applicationId: string, actorId: string, input: AccountTicketReviewInput,
): Promise<ReviewRow> {
  const source = await queryOne<TicketSource>(
    `SELECT a.candidate_id,q.job_url,e.candidate_id AS source_candidate_id,
            e.portal_key,e.portal_origin,e.event_type AS source_event_type
       FROM applications a
       JOIN LATERAL (
         SELECT job_url FROM browser_worker_queue_jobs
          WHERE application_id=a.id AND queue_lane='ai_apply'
          ORDER BY created_at DESC,id DESC LIMIT 1
       ) q ON true
       JOIN candidate_employer_account_events e ON e.id=$2::uuid
      WHERE a.id=$1::uuid`, [applicationId, input.sourceObservationId]);
  if (!source || source.candidate_id !== source.source_candidate_id)
    throw new BrowserWorkerQueueError(409, "This account observation does not belong to the ticket candidate.");
  let jobUrl: URL;
  try { jobUrl = new URL(source.job_url); }
  catch { throw new BrowserWorkerQueueError(409, "The ticket has no valid employer portal URL."); }
  if (jobUrl.protocol !== "https:" || jobUrl.username || jobUrl.password ||
      jobUrl.origin !== source.portal_origin || portalKey(jobUrl) !== source.portal_key ||
      source.portal_key.endsWith("/unmapped"))
    throw new BrowserWorkerQueueError(409, "The observation does not match the pinned employer portal.");
  if (input.state === "challenge_required" && source.source_event_type !== "challenge_page")
    throw new BrowserWorkerQueueError(409, "A challenge review requires a challenge observation.");
  if (input.state === "recovery_requested" && !["reset_page", "reset_submitted"].includes(source.source_event_type))
    throw new BrowserWorkerQueueError(409, "A recovery review requires a reset observation.");

  const row = await queryOne<ReviewRow>(
    `INSERT INTO candidate_employer_account_ticket_reviews
       (application_id,candidate_id,portal_key,portal_origin,review_state,
        source_observation_id,proof_id,reviewed_by,idempotency_key)
     SELECT a.id,a.candidate_id,e.portal_key,e.portal_origin,$4,
            e.id,$5::uuid,$6::uuid,$7::uuid
       FROM applications a
       JOIN LATERAL (
         SELECT job_url FROM browser_worker_queue_jobs
          WHERE application_id=a.id AND queue_lane='ai_apply'
          ORDER BY created_at DESC,id DESC LIMIT 1
       ) q ON true
       JOIN candidate_employer_account_events e
         ON e.id=$2::uuid AND e.candidate_id=a.candidate_id
       JOIN profiles p ON p.user_id=$6::uuid AND p.is_active
      WHERE a.id=$1::uuid AND q.job_url=$3
        AND e.portal_key=$8 AND e.portal_origin=$9
        AND ($5::uuid IS NULL OR EXISTS (
          SELECT 1 FROM application_proofs proof
           WHERE proof.id=$5::uuid AND proof.application_id=a.id
             AND proof.file_type IN ('image/png','image/jpeg','image/webp')
             AND proof.uploaded_at >= now()-interval '1 day'
        ))
     ON CONFLICT (application_id,idempotency_key) DO NOTHING
     RETURNING *`,
    [applicationId,input.sourceObservationId,source.job_url,input.state,input.proofId,actorId,
      input.idempotencyKey,source.portal_key,source.portal_origin]);
  if (row) return row;
  const existing = await queryOne<ReviewRow>(
    `SELECT * FROM candidate_employer_account_ticket_reviews
      WHERE application_id=$1::uuid AND idempotency_key=$2::uuid`,
    [applicationId,input.idempotencyKey]);
  if (existing && existing.review_state === input.state &&
      existing.source_observation_id === input.sourceObservationId &&
      existing.proof_id === input.proofId && existing.reviewed_by === actorId) return existing;
  throw new BrowserWorkerQueueError(409, "Account review changed or its proof is missing, stale, or invalid.");
}

export async function listEmployerAccountTicketReviews(applicationId: string) {
  return query<ReviewRow>(
    `SELECT r.* FROM candidate_employer_account_ticket_reviews r
       JOIN applications a ON a.id=r.application_id AND a.candidate_id=r.candidate_id
      WHERE r.application_id=$1::uuid
      ORDER BY r.reviewed_at DESC,r.id DESC LIMIT 100`, [applicationId]);
}
