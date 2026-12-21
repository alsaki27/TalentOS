import { createHash } from "node:crypto";
import { queryOne } from "@/server/db/neon";
import { isAiApplyPaused } from "./automationControls";
import { inspectionScope, portalInspectionEnabled } from "./portalDiscoveryIntake";
import { evaluatePortalAccess, scopedBoardPath } from "./portalAccessPolicy";
import { glassdoorEvidenceSql } from "./portalPermission";

const order=["request","request","navigate","navigate","discovery","discovery"] as const;
const stops=["denied","unavailable","response_blocked","embedded","window","destination","identity","access","unconfirmed"];
const record=(v:unknown):v is Record<string,unknown>=>!!v && typeof v==="object" && !Array.isArray(v);

function receipt(data:unknown,step:number) {
  if (!record(data) || typeof data.reason!=="string") return null;
  if (Object.keys(data).length===1 && stops.includes(data.reason) && step>=2) return {reason:data.reason};
  if (data.reason!=="observed_form" || Object.keys(data).length!==3 || step!==7 || data.upload!==true ||
      typeof data.fields!=="number" || !Number.isInteger(data.fields) || data.fields<2 || data.fields>180) return null;
  return {reason:data.reason,fields:data.fields,upload:true};
}

type Approval={
  id:string;route_version:string|number;posting:string;posting_key:string;route_kind:string;destination:string;
  employer_name:string;employer:string;tenant:string;region:string;requisition:string;version:number;
  evidence:string;approved_by:string;expires_at:string|Date;idempotency_key:string;
};

// This separate, single-use credential cannot claim, read answers or request files.
// Re-evaluate the live joins when advancing the cursor, including at receipt time.
const source=`ai_apply_inspections g
  JOIN portal_discovery_cases d ON d.id=g.case_id AND d.case_type='novel_route'
    AND d.status IN ('open','assigned') AND d.manual_disposition IS NULL
  JOIN profiles p ON p.user_id=g.approved_by AND p.is_active
  JOIN job_application_routes r ON r.id=g.route_id AND r.route_version=g.route_version
    AND r.source_url=g.posting AND r.destination_url=g.destination AND r.destination_status='verified'
    AND r.route_kind IN ('direct_site','external') AND r.posting_key=job_application_posting_key(g.posting)
    AND (r.evidence_source,r.observation_method) IN (('staff_review','staff_review'),('background_verifier','verified_final_main_frame_url'))
  JOIN jobs j ON j.id=r.job_id AND j.is_active AND j.company=g.employer_name
    AND coalesce(nullif(btrim(j.source_url),''),nullif(btrim(j.apply_url),''))=g.posting
  WHERE g.credential_hash=$1 AND g.step=$2 AND (g.run_id IS NULL OR g.run_id=$3::uuid)
    AND g.result IS NULL AND g.revoked_at IS NULL AND g.source_authorized
    AND g.approved_at<=now() AND g.expires_at>clock_timestamp() AND ${glassdoorEvidenceSql("r")}
    AND EXISTS(SELECT FROM portal_discovery_case_occurrences o JOIN applications a ON a.id=o.application_id
      WHERE o.case_id=d.id AND a.job_id=r.job_id)`;

export async function takeInspectionStep(authorization:string|null,body:unknown) {
  if (!portalInspectionEnabled() || !authorization || !/^Bearer tins_[a-f0-9]{64}$/.test(authorization) ||
      !record(body) || typeof body.run!=="string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(body.run) ||
      typeof body.step!=="number" || !Number.isInteger(body.step) || body.step<1 || body.step>7) return null;
  const {run,step,operation}=body;
  const final=operation==="result";
  const result=final ? receipt(body.result,step) : null;
  if (final ? (!result || Object.keys(body).length!==4)
    : (step>order.length || operation!==order[step-1] || Object.keys(body).length!==3)) return null;
  if (await isAiApplyPaused()) return null;
  const params=[createHash("sha256").update(authorization.slice(7)).digest("hex"),step-1,run];
  const g=await queryOne<Approval>(`SELECT g.id,g.route_version,g.posting,r.posting_key,r.route_kind,g.destination,
    g.employer_name,g.employer,g.tenant,g.region,g.requisition,g.version,g.evidence,g.approved_by,g.expires_at,d.idempotency_key
    FROM ${source}`,params);
  if (!g || inspectionScope(g.destination,g.employer_name)?.key!==g.idempotency_key) return null;
  const board=scopedBoardPath(g.posting,g.posting_key,g.route_kind,true,g.destination);
  if (board && board!=="employer") return null;
  const scope={url:g.destination,tenant:g.tenant,region:g.region,routeVersion:Number(g.route_version),
    employer:g.employer,requisition:g.requisition};
  const state={...scope,employerName:g.employer_name,enabled:true,paused:false,compatible:true,sensitive:false,
    authorizedSource:true,behavior:"inspect",policyVersion:g.version,candidateAuthority:false,
    grant:{...scope,version:g.version,purpose:"inspection",evidence:g.evidence,reviewer:g.approved_by,status:"approved",
      operations:["request","navigate","discovery"],expiresAt:new Date(g.expires_at).getTime()}};
  if (evaluatePortalAccess(state,final?"discovery":operation).decision!=="allow") return null;
  const advanced=await queryOne(`UPDATE ai_apply_inspections i SET run_id=$3::uuid,step=i.step+1,result=$6::jsonb
    WHERE i.id=$4 AND i.step=$2 AND i.revoked_at IS NULL AND i.result IS NULL AND i.expires_at>clock_timestamp()
      AND EXISTS(SELECT FROM ${source} AND g.id=i.id AND d.idempotency_key=$5 FOR SHARE OF d,p,r,j)
    RETURNING id`,[...params,g.id,g.idempotency_key,result?JSON.stringify(result):null]);
  if (!advanced) return null;
  return final ? {recorded:true} : {...state,grant:{...state.grant,evidence:"verified",reviewer:"staff"}};
}
