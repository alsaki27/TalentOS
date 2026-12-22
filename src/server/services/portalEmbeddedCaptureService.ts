import { queryOne } from "@/server/db/neon";
import { EMBEDDED_GREENHOUSE_BEHAVIOR, embeddedGreenhousePostingAllowed } from "@/lib/greenhouseEmbeddedPolicy";
import { PortalCoverageError } from "./portalCoverageService";

type ObservedForm = {
  origin:string;route_prefix:string;fingerprint:string;worker_version:string;job_url:string;
};

// The compound fingerprint was produced by the normal leased worker after it
// verified the parent posting, the unique provider frame and its form structure.
// Keep that original fingerprint. Rebuilding a generic form would lose its binding.
const observedFormSql = `SELECT c.origin,c.route_prefix,c.observed_form_fingerprint AS fingerprint,
    c.evidence->>'workerVersion' AS worker_version,q.job_url
  FROM portal_discovery_cases c
  JOIN LATERAL (SELECT queue_job_id FROM portal_discovery_case_occurrences
    WHERE case_id=c.id AND queue_job_id IS NOT NULL ORDER BY observed_at DESC,id DESC LIMIT 1) o ON true
  JOIN browser_worker_queue_jobs q ON q.id=o.queue_job_id
  JOIN browser_worker_queue_workers w ON w.id=q.worker_id AND w.revoked_at IS NULL
  WHERE c.id=$1::uuid AND c.case_type='novel_route' AND c.status IN ('open','assigned')
    AND c.manual_disposition IS NULL AND c.evidence->>'reasonCode'='portal_novel_route'
    AND c.evidence->>'adapterId'='${EMBEDDED_GREENHOUSE_BEHAVIOR}'
    AND q.status='needs_human' AND q.result->>'reason'='portal_discovery_only' AND q.completed_at IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM browser_worker_queue_jobs newer WHERE newer.application_id=q.application_id
      AND newer.queue_lane='ai_apply' AND newer.created_at>q.created_at)
    AND EXISTS(SELECT 1 FROM portal_profiles p WHERE p.origin=c.origin AND p.route_prefix=c.route_prefix
      AND p.status<>'retired')`;

/** Staff-attested capture remains pending until the existing capture review. */
export async function prepareEmbeddedObservedCapture(caseId:string,actorId:string,body:unknown) {
  if(process.env.AI_APPLY_PORTAL_PLAYBOOKS_ENABLED!=="true")throw new PortalCoverageError(409,"Managed portal playbooks are disabled");
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(caseId)||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(actorId)||
    !body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length!==1||
    (body as {reviewed?:unknown}).reviewed!==true)throw new PortalCoverageError(400,"Confirm inspection of this exact observed employer form");
  caseId=caseId.toLowerCase();
  const observed=await queryOne<ObservedForm>(observedFormSql,[caseId]);
  if(!observed||typeof observed.fingerprint!=="string"||!/^[a-f0-9]{64}$/.test(observed.fingerprint)||
    typeof observed.worker_version!=="string"||!/^[a-z0-9_.:-]{1,80}$/.test(observed.worker_version)||!embeddedGreenhousePostingAllowed(observed.job_url))
    throw new PortalCoverageError(409,"A stopped embedded form observation and an enrolled exact route are required");
  const posting=new URL(observed.job_url);
  if(posting.origin!==observed.origin||posting.pathname.replace(/\/$/,"")!==observed.route_prefix)
    throw new PortalCoverageError(409,"The observed form does not match the enrolled employer posting");
  const captureKey=`attended-embedded-${caseId}`;
  const result=await queryOne<{id:string;status:string;duplicate:boolean}>(`WITH eligible AS MATERIALIZED (
      ${observedFormSql}
    ), inserted AS (
      INSERT INTO portal_step_fingerprint_captures(capture_key,source,origin,route_prefix,worker_version,step_form_fingerprints,submitted_by)
      SELECT $2,'attended_capture',e.origin,e.route_prefix,e.worker_version,ARRAY[e.fingerprint]::text[],$3::uuid
        FROM eligible e WHERE e.origin=$4 AND e.route_prefix=$5 AND e.fingerprint=$6 AND e.worker_version=$7 AND e.job_url=$8
      ON CONFLICT(capture_key) DO NOTHING RETURNING id,status
    ), selected AS (
      SELECT id,status,false AS duplicate FROM inserted
      UNION ALL
      SELECT c.id,c.status,true AS duplicate FROM portal_step_fingerprint_captures c
        WHERE c.capture_key=$2 AND c.source='attended_capture' AND c.origin=$4 AND c.route_prefix=$5
          AND c.step_form_fingerprints=ARRAY[$6]::text[] AND c.worker_version=$7
          AND EXISTS(SELECT 1 FROM eligible e WHERE e.origin=$4 AND e.route_prefix=$5 AND e.fingerprint=$6
            AND e.worker_version=$7 AND e.job_url=$8) AND NOT EXISTS(SELECT 1 FROM inserted)
    ) SELECT * FROM selected`,[caseId,captureKey,actorId,observed.origin,observed.route_prefix,
      observed.fingerprint,observed.worker_version,observed.job_url]);
  if(!result)throw new PortalCoverageError(409,"The observed form changed while preparing its capture. Refresh the case.");
  return {capture:result};
}
