import { queryOne } from "@/server/db/neon";
import { isAiApplyPaused } from "./automationControls";
import { portalAccessEnabled } from "./portalPermission";

const modes=["shadow","inspect","recover"] as const;
export type VisualMode=typeof modes[number];
export function lowestMode(...values:unknown[]):VisualMode|undefined {
  if (!values.length) return;
  const ranks=values.map(v=>modes.findIndex(mode=>v===mode));
  return modes[Math.min(...ranks)];
}

export function visualCeiling() {
  if (!portalAccessEnabled() || process.env.AI_APPLY_PORTAL_PLAYBOOKS_ENABLED!=="true" ||
      process.env.AI_APPLY_VISUAL_RECOVERY_V1!=="true" || process.env.AI_APPLY_VISUAL_MODEL!=="synthetic-v1") return;
  return lowestMode(process.env.AI_APPLY_VISUAL_MODE);
}

// The probe uses headers so a new worker can safely contact an older strict
// server. A positive reply negotiates the protocol only, never permission.
export function visualHandshake(request:Request) {
  return request.headers.get("x-talentos-visual-recovery")==="1" && visualCeiling() ?
    {"x-talentos-visual-recovery":"1"} : undefined;
}

export type VisualGrant={
  schema:1; id:string; requestId:string; attempt:number; profileVersion:string; playbookId:string;
  playbookVersion:number; routeVersion:number; version:number; mode:VisualMode; model:"synthetic-v1";
  handler:"workday_menu_v1"|"greenhouse_school_v1"; roundLimit:number; ticketLimit:number;
  callMs:number; totalMs:number; expiresAt:string;
};

// Shared by claim and every subsequent read. The ordinary bound lease checks
// still run separately. Never consult a newer policy for an existing attempt.
// Bound the planner's join search to the selected grant and approved
// playbook. OFFSET 0 keeps each correlated check separate. FOR SHARE on
// both subqueries locks every underlying row during a round.
export const visualLocksSql="FOR SHARE OF w,p,g,b,r,v";
export const visualScopeSql=`
  FROM browser_worker_queue_jobs q
  JOIN browser_worker_queue_workers w ON w.id=q.worker_id AND w.revoked_at IS NULL
    AND w.application_route_support AND w.portal_playbook_support AND w.max_ai_apply_concurrent_jobs=1
    AND q.candidate_id=ANY(w.advertised_candidate_ids)
  JOIN LATERAL (
    SELECT g.id,g.adapter,g.expires_at,g.destination,g.route_id,g.job_id,g.route_version
    FROM ai_apply_portal_grants g
    WHERE g.id=q.portal_access_id AND g.application_id=q.application_id
      AND g.job_id=q.job_id AND g.candidate_id=q.candidate_id AND g.route_id=q.application_route_id
      AND g.route_version=q.application_route_version AND g.destination=q.job_url AND g.source_authorized
      AND g.revoked_at IS NULL AND g.candidate_authorized AND 'capture'=ANY(g.operations)
      AND g.adapter=q.browser_policy->>'portal' AND g.expires_at>clock_timestamp()
    OFFSET 0
  ) g ON true
  JOIN ai_apply_visual_policies p ON p.access_id=g.id AND p.worker_id=w.id AND p.playbook_id=q.portal_playbook_id
    AND p.revoked_at IS NULL AND p.approved_at<=clock_timestamp() AND p.expires_at>clock_timestamp()
    AND p.model_revision='synthetic-v1'
    AND ((g.adapter='workday' AND p.handler='workday_menu_v1') OR
         (g.adapter='greenhouse' AND p.handler='greenhouse_school_v1'))
  JOIN LATERAL (
    SELECT b.id,b.capture_id,b.profile_id,b.version,b.step_form_fingerprints
    FROM portal_profiles t
    JOIN portal_playbook_versions b ON b.id=p.playbook_id AND b.status='approved' AND b.profile_id=t.id
      AND b.version=q.portal_playbook_version AND (g.adapter||'_apply_v1')=ANY(b.behaviors)
      AND b.approved_by<>b.created_by
    JOIN portal_step_fingerprint_captures c ON c.id=b.capture_id AND c.origin=t.origin
      AND c.route_prefix=t.route_prefix AND c.status='approved' AND c.source='synthetic_sandbox'
      AND c.reviewed_by<>c.submitted_by AND c.step_form_fingerprints=b.step_form_fingerprints
    WHERE t.id=q.portal_profile_id AND t.profile_key=q.portal_profile_key
      AND t.active_playbook_version=q.portal_playbook_version AND t.status='approved'
      AND t.origin='https://'||split_part(g.destination,'/',3)
    OFFSET 0
  ) b ON true
  JOIN job_application_routes r ON r.id=g.route_id AND r.job_id=q.job_id AND r.route_version=g.route_version
    AND r.destination_status='verified' AND r.destination_url=g.destination AND r.posting_key=q.application_route_posting_key
    AND r.route_kind IN ('direct_site','external')`;
export const visualLiveSql=`q.status='leased' AND q.queue_lane='ai_apply' AND q.portal_playbook_required
  AND q.browser_policy->>'kind'='ats_preparation' AND q.lease_expires_at>clock_timestamp()
  AND to_regclass('ai_apply_visual_limits') IS NOT NULL
  AND NOT visual_stopped(p.id,b.profile_id,g.adapter,p.handler,p.model_revision)
  AND ai_apply_route_issue(q.application_id,q.id) IS NULL
  AND NOT EXISTS (SELECT FROM browser_worker_queue_jobs other WHERE other.worker_id=q.worker_id
    AND other.id<>q.id AND other.status='leased')`;
export const visualBindingSql=` ON v.request_id=q.id AND v.attempt=q.attempt AND v.policy_id=p.id
  AND v.profile_version=q.profile_version AND v.step_fingerprints=b.step_form_fingerprints
  AND v.lease_hash=q.lease_token_hash AND v.expires_at>clock_timestamp()`;
const fields=`1 AS schema,v.id,v.request_id AS "requestId",v.attempt,v.profile_version AS "profileVersion",
  p.playbook_id AS "playbookId",b.version AS "playbookVersion",g.route_version::integer AS "routeVersion",p.version,
  v.mode,p.model_revision AS model,p.handler,p.round_limit AS "roundLimit",p.ticket_limit AS "ticketLimit",
  p.call_ms AS "callMs",p.total_ms AS "totalMs",v.expires_at AS "expiresAt"`;

export async function issueVisualGrant(request:Request,input:unknown,id:string,lease:string) {
  const offer=input as Record<string,unknown>;
  if (!offer || offer.visualRecoverySupport!==1 || !visualHandshake(request) ||
      offer.maxConcurrentJobs!==1 || offer.portalAccessSupport!==1 || offer.atsPreparationOnly!==true ||
      offer.portalPlaybookSupport!==1 || offer.applicationRouteSupport!==1) return;
  const mode=lowestMode(visualCeiling(),offer.visualRecoveryMode);
  if (!mode) return;
  try {
    if (await isAiApplyPaused()) return;
    return await queryOne<VisualGrant>(`WITH issued AS (
      INSERT INTO ai_apply_visual_grants(request_id,attempt,policy_id,lease_hash,profile_version,step_fingerprints,mode,expires_at)
      SELECT q.id,q.attempt,p.id,q.lease_token_hash,q.profile_version,b.step_form_fingerprints,
        CASE WHEN 'shadow' IN ($3,p.mode) THEN 'shadow' WHEN 'inspect' IN ($3,p.mode) THEN 'inspect' ELSE 'recover' END,
        LEAST(p.expires_at,g.expires_at,q.lease_expires_at)
      ${visualScopeSql} WHERE q.id=$1 AND q.lease_token_hash=$2 AND to_regclass('ai_apply_visual_rounds') IS NOT NULL AND ${visualLiveSql}
      ON CONFLICT DO NOTHING RETURNING *
    ) SELECT ${fields} ${visualScopeSql} JOIN issued v ${visualBindingSql} WHERE q.id=$1`,[id,lease,mode]);
  } catch { return; } // An optional journal can never prevent ordinary preparation.
}

export async function currentVisualGrant(request:Request,requestId:string,id:string) {
  const ceiling=visualCeiling();
  if (!ceiling) return null;
  try {
    const {withQueueLease}=await import("./browserWorkerQueueService");
    const grant=await withQueueLease(request,requestId,async()=>queryOne<VisualGrant>(
      `SELECT ${fields} ${visualScopeSql} JOIN ai_apply_visual_grants v ${visualBindingSql}
        WHERE q.id=$1 AND v.id=$2 AND ${visualLiveSql}`,[requestId,id]),"capture");
    return grant && lowestMode(ceiling,grant.mode)===grant.mode ? grant : null;
  } catch { return null; }
}
