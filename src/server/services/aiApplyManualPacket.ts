import { TEMPORARY_RESUME_PDF_PROVIDER } from "@/server/storage/approvedResumePdfStorage";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { APPLICATION_PROFILE_NOTES_SECTION, isApplicationFactUuid, resolveApplicationFacts } from "@/lib/candidateApplicationFacts";
import { glassdoorEvidenceSql } from "./portalPermission";
import { portalDestination } from "./portalAccessPolicy";
import { aiApplyManualTakeoverSql } from "@/server/repositories/aiApplyQueueProjection";
import { queryOne, sql } from "@/server/db/neon";
import { BrowserWorkerQueueError, browserQueueSnapshotSql as snapshot } from "./browserWorkerQueueService";
import { exactPublicHttpsUrl, jobApplicationRoutesEnabled } from "./jobApplicationRouteService";
import { listCandidateApplicationFacts, loadApplicationFactProfile } from "./candidateApplicationFactsService";

export type PacketActor = {id:string; manager:boolean};
export const packetActions = ["take_over","candidate_action","proof_pending","release"] as const;
export type PacketAction = typeof packetActions[number];
type PacketState = "available" | "manual" | "candidate_action" | "proof_pending";
type Row = {
  ticket:string; candidate:string; job:string; owner:string|null; source:string|null; destination:string|null;
  resume_version:string; state:PacketState; revision:string; permitted:boolean; editable:boolean;
  problem:string|null; missing:unknown; route_kind:string|null;
};

export const manualPacketsEnabled = () => process.env.AI_APPLY_MANUAL_PACKETS === "true" &&
  isAiApplyQueueEnabled() && jobApplicationRoutesEnabled();

const conflict = () => new BrowserWorkerQueueError(409,"The ticket or handoff changed. Refresh before continuing.");

function check(ticket:string, staff:PacketActor) {
  if (!manualPacketsEnabled()) throw new BrowserWorkerQueueError(404,"Manual assistance is disabled.");
  if (!isApplicationFactUuid(ticket) || !isApplicationFactUuid(staff.id)) {
    throw new BrowserWorkerQueueError(400,"Invalid application or operator.");
  }
}

// Shared by display and the locked mutation. Neither path fetches a portal,
// reads a browser session, downloads the PDF or infers a submission.
const contextSql = `SELECT a.id AS ticket,a.candidate_id AS candidate,a.job_id AS job,
    a.assigned_to_user_id,g.opening_key,p.id AS packet_id,p.revision AS packet_revision,
    coalesce(p.state,'available') AS state,owner.display_name AS owner,v.id AS resume_version,
    coalesce(nullif(btrim(j.source_url),''),nullif(btrim(j.apply_url),'')) AS source,
    r.route_kind,CASE WHEN r.destination_status='verified' AND r.route_kind IN ('direct_site','external')
      AND ${glassdoorEvidenceSql("r")} AND r.source_url=coalesce(nullif(btrim(j.source_url),''),nullif(btrim(j.apply_url),''))
      AND (r.evidence_source,r.observation_method) IN (('staff_review','staff_review'),('background_verifier','verified_final_main_frame_url'))
      AND NOT EXISTS (SELECT FROM job_application_route_cases rc WHERE rc.route_id=r.id AND rc.status IN ('open','assigned'))
      AND ai_apply_route_issue(a.id) IS NULL THEN r.destination_url END AS destination,
    last_job.result->'missingQuestions' AS missing,
    ($3::boolean OR a.assigned_to_user_id=$2) IS TRUE AS permitted,
    ((a.assigned_to_user_id=$2 OR ($3::boolean AND a.assigned_to_user_id IS NULL))
      AND (p.id IS NULL OR (p.owner_id=$2 AND p.candidate_id=a.candidate_id AND p.job_id=a.job_id
        AND p.state<>'proof_pending'))) IS TRUE AS editable,
    CASE WHEN EXISTS (SELECT FROM applications prior WHERE prior.candidate_id=a.candidate_id
        AND (prior.job_id=a.job_id OR EXISTS (SELECT FROM job_application_routes pr WHERE pr.job_id=prior.job_id
          AND pr.destination_status='verified' AND pr.destination_url=r.destination_url))
        AND (prior.applied_at IS NOT NULL OR prior.ae_applied_at IS NOT NULL OR EXISTS
          (SELECT FROM browser_worker_submission_attempts t WHERE t.application_id=prior.id)))
        THEN 'reconcile_submission'
      WHEN EXISTS (SELECT FROM browser_worker_queue_jobs q WHERE q.candidate_id=a.candidate_id
        AND (q.application_id=a.id OR q.job_id=a.job_id OR q.job_url=r.destination_url)
        AND q.status IN ('queued','leased','parked','prepared','submission_unknown','submitted')) THEN 'worker_or_review'
      WHEN p.id IS NULL AND (ai_apply_packet_held(a.id) OR ${aiApplyManualTakeoverSql("a")}) THEN 'another_handoff'
      WHEN ai_apply_route_issue(a.id)='application_route_duplicate' THEN 'reconcile_submission'
      WHEN ai_apply_route_issue(a.id) IS NOT NULL THEN 'check_posting'
      WHEN r.route_kind='closed' THEN 'posting_closed'
      WHEN p.id IS NOT NULL AND (p.candidate_id<>a.candidate_id OR p.job_id<>a.job_id OR
        p.owner_id IS DISTINCT FROM a.assigned_to_user_id) THEN 'another_handoff'
    END AS problem,
    encode(sha256(convert_to(jsonb_build_array(a.id,a.assigned_to_user_id,a.candidate_id,a.job_id,v.id,x.id,
      x.content_sha256,j.company,j.title,j.source_url,j.apply_url,j.location,r.id,r.route_version,r.destination_status,
      r.destination_url,g.id,last_job.id,last_job.status,p.revision,latest.id)::text,'UTF8')),'hex') AS revision
  FROM applications a ${snapshot.sourceJoins}
  JOIN profiles operator_profile ON operator_profile.user_id=$2 AND operator_profile.is_active
  LEFT JOIN profiles owner ON owner.user_id=a.assigned_to_user_id AND owner.is_active
  LEFT JOIN ai_apply_manual_packets p ON p.application_id=a.id AND p.state<>'released'
  LEFT JOIN ai_apply_portal_grants g ON g.application_id=a.id AND g.revoked_at IS NULL
  LEFT JOIN job_application_routes r ON r.job_id=j.id AND r.posting_key=job_application_posting_key(
    coalesce(nullif(btrim(j.source_url),''),nullif(btrim(j.apply_url),'')))
  LEFT JOIN LATERAL (SELECT id,status,result FROM browser_worker_queue_jobs q WHERE q.application_id=a.id
    AND q.candidate_id=a.candidate_id AND q.job_id=a.job_id ORDER BY created_at DESC,id DESC LIMIT 1) last_job ON true
  LEFT JOIN LATERAL (SELECT id FROM browser_worker_queue_routing_events e WHERE e.application_id=a.id
    ORDER BY created_at DESC,id DESC LIMIT 1) latest ON true
  WHERE a.id=$1 AND ${snapshot.ready} AND a.source_type IS DISTINCT FROM 'custom_interview'
    AND (a.review_status='approved' OR a.ae_reviewed_at IS NOT NULL)
    AND ((x.storage_provider='sharepoint' AND nullif(btrim(x.storage_url),'') IS NOT NULL)
      OR (x.storage_provider IN ('r2','${TEMPORARY_RESUME_PDF_PROVIDER}') AND nullif(btrim(x.file_path),'') IS NOT NULL))`;

function safePosting(raw:string|null) {
  if (!raw || !exactPublicHttpsUrl(raw)) return null;
  const url=new URL(raw);
  // Show only a recognized posting ID. Other query values and fragments stay private.
  if (/^([a-z]{2,3}\.)?indeed\.(com|co\.uk|ca|co\.in|com\.au)$/.test(url.hostname) &&
      /^\/(?:m\/)?viewjob\/?$/.test(url.pathname)) {
    const ids=url.searchParams.getAll("jk");
    if(ids.length===1 && /^[a-f0-9]{16}$/i.test(ids[0])) return url.origin+url.pathname+"?jk="+ids[0];
  }
  if (/^([a-z]{2,3}\.)?glassdoor\.(com|co\.uk|ca|co\.in|com\.au)$/.test(url.hostname) &&
      /^\/job-listing\/[^/]+\/?$/.test(url.pathname)) {
    const ids=url.searchParams.getAll("jl");
    if(ids.length===1 && /^[0-9]{1,20}$/.test(ids[0])) return url.origin+url.pathname+"?jl="+ids[0];
  }
  return url.origin+url.pathname;
}

const secret = /password|passcode|token|security code|sign.in code|one.time|captcha|\b(?:ssn|mfa|otp|sms)\b|social security|bank account|credit card|verification code/i;
export async function readManualPacket(ticket:string, staff:PacketActor) {
  check(ticket,staff);
  const read = () => queryOne<Row>(contextSql,[ticket,staff.id,staff.manager]);
  const row = await read();
  if (!row?.permitted) throw new BrowserWorkerQueueError(403,"Only assigned staff or a manager may view an eligible packet.");
  if (row.problem==="another_handoff" || row.problem==="posting_closed" || row.problem==="reconcile_submission") throw conflict();
  const profile = await loadApplicationFactProfile(row.candidate);
  if (!profile) throw conflict();
  const facts = await listCandidateApplicationFacts(row.candidate);
  const relevant = facts.filter(f => f.section!==APPLICATION_PROFILE_NOTES_SECTION && (f.jobId===null || f.jobId===row.job) && !secret.test(f.question));
  const missing = Array.isArray(row.missing) ? row.missing.filter((q):q is string=>
    typeof q==="string" && q.length<=400 && !secret.test(q)).slice(0,50) : [];
  const current = resolveApplicationFacts(relevant,row.candidate,row.job,profile,
    [...new Set([...missing,...relevant.map(f=>f.question)])]);
  const answers = Object.entries(current.answers).flatMap(([question,value])=>{
    const proof=current.evidence[question];
    return proof && !secret.test(value) ? [{question,value,expiresAt:proof.expiresAt ?? null}] : [];
  });
  const after=await read();
  if (!after?.permitted || after.revision!==row.revision || after.problem!==row.problem) throw conflict();
  return {state:row.state,revision:row.revision,owner:row.owner,canChange:row.editable && !row.problem,
    problem:row.problem,source:safePosting(row.source),destination:portalDestination(row.destination)==="employer"?safePosting(row.destination):null,routeKind:row.route_kind,
    resumeVersion:row.resume_version,answers,unresolved:current.blocked};
}

export async function changeManualPacket(ticket:string, staff:PacketActor, action:PacketAction, revision:string) {
  check(ticket,staff);
  if (!packetActions.includes(action) || !/^[0-9a-f]{64}$/.test(revision)) {
    throw new BrowserWorkerQueueError(400,"Invalid handoff action or revision.");
  }
  const connection=sql();
  const results=await connection.transaction<{state:string}[]>([
    connection.query("SELECT id FROM applications WHERE id=$1 FOR UPDATE",[ticket]),
    connection.query("SELECT c.id FROM candidates c JOIN applications a ON a.candidate_id=c.id WHERE a.id=$1 FOR UPDATE OF c",[ticket]),
    connection.query(`WITH snapshot AS MATERIALIZED (${contextSql}), eligible AS (
      SELECT * FROM snapshot s WHERE s.permitted AND s.editable AND s.revision=$4 AND s.problem IS NULL
    ), started AS (
      INSERT INTO ai_apply_manual_packets(application_id,candidate_id,job_id,opening_key,destination,owner_id,state)
        SELECT ticket,candidate,job,opening_key,destination,$2,'manual' FROM eligible
        WHERE state='available' AND $5='take_over' ON CONFLICT DO NOTHING
      RETURNING *
    ), changed AS (
      UPDATE ai_apply_manual_packets p SET state=CASE WHEN $5='release' THEN 'released' ELSE $5 END,
        updated_at=clock_timestamp(),revision=gen_random_uuid()
        FROM eligible s WHERE p.id=s.packet_id AND p.owner_id=$2 AND p.revision=s.packet_revision
          AND ((p.state='manual' AND $5 IN ('candidate_action','proof_pending','release'))
            OR (p.state='candidate_action' AND $5 IN ('proof_pending','release')))
      RETURNING p.*
    ), result AS (
      SELECT * FROM started UNION ALL SELECT * FROM changed
    ), assigned AS (
      UPDATE applications a SET assigned_to_user_id=$2,assigned_to=staff.display_name
        FROM started s,profiles staff WHERE a.id=s.application_id AND staff.user_id=$2 AND staff.is_active
    ), held AS (
      INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason,created_at)
        SELECT application_id,$2,'manual_takeover',statement_timestamp() FROM result WHERE state<>'released'
        ON CONFLICT(application_id) DO UPDATE SET requested_by=EXCLUDED.requested_by,reason=EXCLUDED.reason,created_at=EXCLUDED.created_at
    ), cleared AS (
      DELETE FROM browser_worker_queue_handoffs h USING changed c WHERE h.application_id=c.application_id
        AND c.state='released' AND h.reason='manual_takeover' AND h.requested_by=$2
    ), logged AS (
      INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason,created_at)
      SELECT application_id,$2,'packet:'||state||':'||revision,CASE WHEN state='released' THEN 'staff_reset' ELSE 'manual_takeover' END,
        statement_timestamp() FROM result
    ) SELECT state FROM result`,[ticket,staff.id,staff.manager,revision,action]),
  ]);
  const changed=results[2]?.[0];
  if (!changed) throw conflict();
  return changed;
}
