import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { queryOne, sql } from "@/server/db/neon";
import { BrowserWorkerQueueError } from "./browserWorkerQueueService";
import { humanProofEnabled } from "./aiApplyHumanProof";
import { portalAccessEnabled } from "./portalPermission";

export type EvidenceView={
  state:"review"|"proof_pending"|"staff_verified";requestId:string;attempt:number;
  proofs:{id:string;stamp:string;uploadedAt:string}[];
};
const invalid=()=>new BrowserWorkerQueueError(400,"Invalid receipt check.");
const conflict=()=>new BrowserWorkerQueueError(409,"Proof unavailable. Keep the hold and check the ticket.");
const id=(v:unknown)=>typeof v==="string"&&isApplicationFactUuid(v);
function check(ticket:string,actor:string){
  if(!humanProofEnabled())throw new BrowserWorkerQueueError(404,"Staff proof reporting is off.");
  if(!id(ticket)||!id(actor))throw invalid();
}

// Never fetch an upload or inspect the browser here. Bind the existing ticket
// proof to the reporting owner, exact attempt and current approved route.
// A changed or missing proof cannot inherit an earlier staff confirmation.
function evidence(locked:boolean){
  return `WITH current_review AS MATERIALIZED (
    SELECT q.id,q.attempt,q.application_id,q.candidate_id,q.job_id,q.portal_access_id,q.job_url,
      q.application_route_id,q.application_route_version,q.application_route_posting_key,
      p.id AS packet,p.review_proof_id,p.proof_stamp,p.created_at,p.revision,p.owner_id,p.opening_key,
      (staff.role IN ('admin','manager') AND staff.user_id<>p.owner_id) AS independent
    FROM applications a JOIN browser_worker_queue_jobs q ON q.application_id=a.id
      AND q.candidate_id=a.candidate_id AND q.job_id=a.job_id
    JOIN profiles staff ON staff.user_id=$2 AND staff.is_active AND staff.role IN ('admin','manager','application_engineer')
    LEFT JOIN ai_apply_manual_packets p ON p.application_id=a.id AND p.state<>'released'
    WHERE a.id=$1 AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
      AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'
      AND q.id=(SELECT id FROM browser_worker_queue_jobs WHERE application_id=a.id ORDER BY created_at DESC,id DESC LIMIT 1)
      AND q.queue_lane='ai_apply' AND q.status='prepared' AND q.completed_at IS NOT NULL
      AND q.browser_policy->>'kind'='ats_preparation'
      AND q.result @> '{"status":"prepared","reason":"final_review_ready","manualReview":true}'::jsonb
      AND NOT EXISTS(SELECT FROM browser_worker_submission_attempts WHERE application_id=a.id)
      AND ((p.id IS NULL AND (a.assigned_to_user_id=$2 OR (a.assigned_to_user_id IS NULL AND staff.role IN ('admin','manager'))))
        OR (p.state='proof_pending' AND p.owner_id=a.assigned_to_user_id AND (p.owner_id=$2 OR staff.role IN ('admin','manager'))
          AND p.candidate_id=a.candidate_id AND p.job_id=a.job_id AND p.destination=q.job_url
          AND p.review_request_id=q.id AND p.review_attempt=q.attempt))
      ${locked?"FOR SHARE OF q,staff":""}
  ), eligible AS MATERIALIZED (
    SELECT v.*,f.id AS proof,f.uploaded_at,j.company,g.requisition,
      encode(sha256(convert_to(jsonb_build_array(v.revision,v.id,v.attempt,v.candidate_id,v.job_id,
        g.id,g.route_version,g.opening_key,f.id,f.file_type,f.file_url,extract(epoch FROM f.uploaded_at),f.uploaded_by)::text,'UTF8')),'hex') AS stamp
    FROM current_review v JOIN application_proofs f ON f.application_id=v.application_id AND f.uploaded_by=v.owner_id
      AND f.uploaded_at>=v.created_at AND f.uploaded_at<=statement_timestamp()
      AND f.file_type IN ('image/png','image/jpeg','image/webp') AND length(trim(f.file_url))>0
    JOIN jobs j ON j.id=v.job_id
    JOIN ai_apply_portal_grants g ON g.id=v.portal_access_id AND g.application_id=v.application_id
      AND g.candidate_id=v.candidate_id AND g.job_id=v.job_id AND g.opening_key=v.opening_key
      AND g.route_id=v.application_route_id AND g.route_version=v.application_route_version
      AND g.candidate_authorized AND g.source_authorized AND 'proof'=ANY(g.operations)
      AND g.destination=v.job_url AND g.revoked_at IS NULL AND g.approved_at<=v.created_at AND g.expires_at>clock_timestamp()
    JOIN job_application_routes r ON r.id=g.route_id AND r.job_id=g.job_id AND r.route_version=g.route_version
      AND r.posting_key=v.application_route_posting_key AND r.destination_status='verified' AND r.destination_url=g.destination
    WHERE $3::boolean AND v.packet IS NOT NULL AND ai_apply_route_issue(v.application_id,v.id) IS NULL
      AND (v.review_proof_id IS NULL OR v.review_proof_id=f.id)
      ${locked?"FOR SHARE OF f,j,g,r":""}
  )`;
}

export async function readProofEvidence(ticket:string,actor:string){
  check(ticket,actor);
  const row=await queryOne<EvidenceView>(evidence(false)+`
    SELECT v.id AS "requestId",v.attempt,
      CASE WHEN v.packet IS NULL THEN 'review'
        WHEN EXISTS(SELECT FROM eligible WHERE proof=v.review_proof_id AND stamp=v.proof_stamp) THEN 'staff_verified'
        ELSE 'proof_pending' END AS state,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',proof,'uploadedAt',uploaded_at,'stamp',stamp) ORDER BY uploaded_at DESC,proof)
        FROM (SELECT * FROM eligible WHERE independent AND review_proof_id IS NULL ORDER BY uploaded_at DESC,proof LIMIT 10) e),'[]') AS proofs
    FROM current_review v`,[ticket,actor,portalAccessEnabled()]);
  if(!row)throw conflict();
  return row;
}

export async function reviewProofEvidence(ticket:string,actor:string,body:unknown){
  check(ticket,actor);
  if(!body||typeof body!=="object"||Array.isArray(body)||
    Object.keys(body).sort().join(",")!=="action,attempt,candidateAndAttemptConfirmed,candidateId,employer,jobId,proofId,requestId,requisition,stamp")
    throw invalid();
  const {action,requestId,attempt,candidateId,jobId,proofId,stamp,employer,requisition,candidateAndAttemptConfirmed}=body as Record<string,unknown>;
  if(action!=="verify_receipt"||candidateAndAttemptConfirmed!==true||![requestId,candidateId,jobId,proofId].every(id)||
    !Number.isInteger(attempt)||Number(attempt)<1||Number(attempt)>2147483647||
    typeof stamp!=="string"||!/^[a-f0-9]{64}$/.test(stamp)||
    ![employer,requisition].every(v=>typeof v==="string"&&v.trim()&&v.length<=200&&!/[\p{Cc}\p{Cf}]/u.test(v)))throw invalid();
  const db=sql();
  const rows=await db.transaction([
    db.query("SELECT id FROM applications WHERE id=$1 FOR UPDATE",[ticket]),
    db.query("SELECT id FROM ai_apply_manual_packets WHERE application_id=$1 AND state='proof_pending' FOR UPDATE",[ticket]),
    db.query(evidence(true)+`, matched AS (
      SELECT * FROM eligible WHERE independent AND id=$4 AND attempt=$5 AND candidate_id=$6 AND job_id=$7
        AND proof=$8 AND stamp=$9 AND lower(btrim(company))=lower(btrim($10)) AND requisition=btrim($11)
    ), recorded AS (
      UPDATE ai_apply_manual_packets p SET review_proof_id=m.proof,proof_stamp=m.stamp,
        proof_verified_at=clock_timestamp(),proof_verified_by=$2
      FROM matched m WHERE p.id=m.packet AND p.review_proof_id IS NULL RETURNING p.id
    )
    SELECT id FROM recorded UNION ALL SELECT p.id FROM matched m JOIN ai_apply_manual_packets p ON p.id=m.packet
      WHERE p.review_proof_id=m.proof AND p.proof_stamp=m.stamp AND p.proof_verified_by=$2`,
      [ticket,actor,portalAccessEnabled(),requestId,attempt,candidateId,jobId,proofId,stamp,employer,requisition])
  ]);
  if(rows[2].length!==1)throw conflict();
  // Stage updates remain with the existing authorized staff workflow.
  return {state:"staff_verified" as const};
}
