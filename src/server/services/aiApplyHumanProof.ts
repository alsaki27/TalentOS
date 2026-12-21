import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { sql } from "@/server/db/neon";
import { manualPacketsEnabled } from "./aiApplyManualPacket";
import { BrowserWorkerQueueError } from "./browserWorkerQueueService";

// Role variants can narrow a base login. Check the same manager assignment
// rule used for the application team while holding the active staff row.
export const receiptManager=`(staff.role IN ('admin','manager') AND
  candidate_application_team_eligible('manager',staff.role::text,staff.role_variant))`;

export function humanProofEnabled(){
  return manualPacketsEnabled() && process.env.AI_APPLY_HANDOFF_VIEW_V1==="true" &&
    process.env.AI_APPLY_HUMAN_PROOF_V1==="true";
}

const conflict=()=>new BrowserWorkerQueueError(409,"Check the current Review, assigned operator and submission history.");
const invalid=()=>new BrowserWorkerQueueError(400,"Invalid staff report.");

// A person reports an action they already took. The worker has stopped at
// Review. A late report still needs a hold, even when the tab has expired.
export async function reportHumanSubmission(ticket:string,actor:string,body:unknown){
  if(!humanProofEnabled())throw new BrowserWorkerQueueError(404,"Staff proof reporting is off.");
  if(!body||typeof body!=="object"||Array.isArray(body)||
    Object.keys(body).sort().join(",")!=="action,attempt,candidateId,jobId,requestId")throw invalid();
  const {action,attempt,candidateId,jobId,requestId}=body as Record<string,unknown>;
  if(action!=="report_submitted"||![ticket,actor,candidateId,jobId,requestId].every(
    id=>typeof id==="string"&&isApplicationFactUuid(id))||!Number.isInteger(attempt)||
    Number(attempt)<1||Number(attempt)>2147483647)throw invalid();
  const db=sql();
  const results=await db.transaction([
    db.query("SELECT id FROM applications WHERE id=$1 AND candidate_id=$2 AND job_id=$3 FOR UPDATE",[ticket,candidateId,jobId]),
    db.query("SELECT c.id FROM candidates c JOIN applications a ON a.candidate_id=c.id WHERE a.id=$1 FOR UPDATE OF c",[ticket]),
    db.query(`WITH review AS MATERIALIZED (
      SELECT q.application_id,q.id,q.candidate_id,q.job_id,q.attempt,q.job_url,g.opening_key,
        staff.display_name
      FROM browser_worker_queue_jobs q JOIN applications a ON a.id=q.application_id
        AND a.job_id=q.job_id AND a.candidate_id=q.candidate_id
      JOIN profiles staff ON staff.user_id=$2 AND staff.is_active AND staff.role IN ('admin','manager','application_engineer')
      LEFT JOIN ai_apply_portal_grants g ON g.id=q.portal_access_id AND g.application_id=q.application_id
        AND g.job_id=q.job_id AND g.candidate_id=q.candidate_id AND g.destination=q.job_url
      WHERE q.application_id=$1 AND q.id=$3 AND q.attempt=$4 AND q.candidate_id=$5 AND q.job_id=$6
        AND q.queue_lane='ai_apply' AND q.status='prepared' AND q.completed_at IS NOT NULL
        AND q.browser_policy->>'kind'='ats_preparation'
        AND q.result @> '{"status":"prepared","reason":"final_review_ready","manualReview":true}'::jsonb
        AND (a.assigned_to_user_id=$2 OR (a.assigned_to_user_id IS NULL AND ${receiptManager}))
        AND q.id=(SELECT id FROM browser_worker_queue_jobs WHERE application_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1)
        AND a.applied_at IS NULL AND a.ae_applied_at IS NULL AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'
        AND NOT EXISTS(SELECT FROM browser_worker_submission_attempts WHERE application_id=$1)
      FOR SHARE OF q,staff
    ), held AS (
      INSERT INTO ai_apply_manual_packets(application_id,candidate_id,job_id,opening_key,destination,owner_id,state,
        review_request_id,review_attempt,created_at,updated_at)
      SELECT application_id,candidate_id,job_id,opening_key,job_url,$2,'proof_pending',id,attempt,
        statement_timestamp(),statement_timestamp() FROM review
      ON CONFLICT DO NOTHING RETURNING *
    ), assigned AS (
      UPDATE applications a SET assigned_to_user_id=$2,assigned_to=r.display_name
      FROM review r,held h WHERE a.id=h.application_id AND r.id=h.review_request_id AND a.assigned_to_user_id IS NULL
    ), handoff AS (
      INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason,created_at)
        SELECT application_id,$2,'manual_takeover',created_at FROM held
      ON CONFLICT(application_id) DO UPDATE SET requested_by=excluded.requested_by,reason=excluded.reason,created_at=excluded.created_at
    ), logged AS (
      INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason,created_at)
        SELECT application_id,$2,'human-proof:'||review_request_id::text,'manual_takeover',created_at FROM held
    )
    SELECT state FROM held UNION ALL
    SELECT p.state FROM ai_apply_manual_packets p JOIN review r ON r.id=p.review_request_id AND r.attempt=p.review_attempt
      AND p.application_id=r.application_id AND p.candidate_id=r.candidate_id AND p.job_id=r.job_id
      AND p.destination=r.job_url AND p.owner_id=$2 AND p.state='proof_pending'`,
      [ticket,actor,requestId,attempt,candidateId,jobId])
  ]);
  if(results[2].length!==1)throw conflict();
  return {state:"proof_pending" as const};
}
