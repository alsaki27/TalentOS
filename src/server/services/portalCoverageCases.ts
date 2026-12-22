import { createHash } from "node:crypto";
import { queryOne } from "@/server/db/neon";
import { sanitizeUnmanagedRouteScope } from "./portalRouteScope";

const hash=(value:string)=>createHash("sha256").update(value).digest("hex");
const validHash=(value:string|null|undefined):value is string=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
const reasons=new Set(["portal_profile_not_approved","portal_playbook_not_approved","portal_playbook_version_missing",
  "portal_playbook_fingerprint_missing","portal_playbook_behavior_unsupported","portal_playbook_version_mismatch","portal_profile_ambiguous",
  "portal_playbook_account_policy_unsupported",
  "portal_shared_scope_unverified",
  "portal_playbook_required","portal_novel_route","portal_route_fingerprint_changed","portal_control_fingerprint_changed","portal_form_fingerprint_changed"]);

/** Internal server path for claim-time holds and lease-validated worker stops. */
export async function recordPortalCaseForQueueJob(input:{queueJobId:string;type:"novel_route"|"profile_drift";reasonCode:string;
  profileId?:string|null;profileKey?:string|null;routePrefix?:string;
  leaseBinding?:{workerCredentialHash:string;leaseTokenHash:string};
  observedRouteFingerprint?:string;observedControlFingerprint?:string|null;observedFormFingerprint?:string|null;
  evidence?:Record<string,string>}){
  if(process.env.AI_APPLY_PORTAL_PLAYBOOKS_ENABLED!=="true")return null;
  if(!/^[a-f0-9-]{36}$/i.test(input.queueJobId)||!reasons.has(input.reasonCode)||
      (input.observedRouteFingerprint!==undefined&&!validHash(input.observedRouteFingerprint))||
      (input.observedControlFingerprint!=null&&!validHash(input.observedControlFingerprint))||
      (input.observedFormFingerprint!=null&&!validHash(input.observedFormFingerprint))) throw new Error("Invalid portal case evidence");
  if(input.leaseBinding&&(!validHash(input.leaseBinding.workerCredentialHash)||!validHash(input.leaseBinding.leaseTokenHash)))return null;
  const evidence={...input.evidence,reasonCode:input.reasonCode};
  if(Object.entries(evidence).some(([key,value])=>!["reasonCode","adapterId","routeKind","controlKind","workerVersion"].includes(key)||
      typeof value!=="string"||!/^[a-z0-9_.:-]{1,80}$/.test(value)))throw new Error("Invalid portal case evidence");
  const row=await queryOne<{id:string;application_id:string;job_url:string;portal_profile_id:string|null;portal_profile_key:string|null;route_prefix:string|null}>(
    `SELECT q.id,q.application_id,q.job_url,q.portal_profile_id,q.portal_profile_key,p.route_prefix
       FROM browser_worker_queue_jobs q LEFT JOIN portal_profiles p ON p.id=q.portal_profile_id
       LEFT JOIN browser_worker_queue_workers w ON w.id=q.worker_id
      WHERE q.id=$1::uuid AND ($2::text IS NULL OR (w.credential_hash=$2 AND w.revoked_at IS NULL
        AND q.status='leased' AND q.lease_token_hash=$3 AND q.lease_expires_at>now()))`,
    [input.queueJobId,input.leaseBinding?.workerCredentialHash??null,input.leaseBinding?.leaseTokenHash??null]);
  if(!row)return null;
  let url:URL;try{url=new URL(row.job_url);}catch{return null;}
  if(url.protocol!=="https:"||url.username||url.password||url.port)return null;
  const routePrefix=input.routePrefix??row.route_prefix??sanitizeUnmanagedRouteScope(url.pathname);
  if(input.profileId){
    if(!/^[a-f0-9-]{36}$/i.test(input.profileId)||(row.portal_profile_id&&input.profileId!==row.portal_profile_id))return null;
    const enrolled=await queryOne<{ok:boolean}>(`SELECT (id=$1::uuid AND profile_key=$2 AND origin=$3 AND route_prefix=$4
        AND left($5,length(route_prefix))=route_prefix AND (route_prefix='/' OR length($5)=length(route_prefix) OR substr($5,length(route_prefix)+1,1)='/')) AS ok
      FROM portal_profiles WHERE id=$1::uuid`,[input.profileId,input.profileKey,url.origin,routePrefix,url.pathname]);
    if(!enrolled?.ok)return null;
  }else if(row.portal_profile_id&&routePrefix!==row.route_prefix){
    return null;
  }
  const profileId=input.profileId??row.portal_profile_id,profileKey=input.profileKey??row.portal_profile_key;
  const route=input.observedRouteFingerprint??hash([url.origin,routePrefix,input.reasonCode].join("\0"));
  const control=input.observedControlFingerprint??null,form=input.observedFormFingerprint??null;
  const idem=hash([url.origin,routePrefix,input.type,route,control??"",form??""].join("\0"));
  return queryOne<{id:string;status:string;duplicate:boolean;idempotency_key:string}>(
    `WITH lease AS MATERIALIZED (
      SELECT q.id,q.application_id,q.job_url,q.portal_profile_id,q.portal_profile_key,p.route_prefix
        FROM browser_worker_queue_jobs q LEFT JOIN portal_profiles p ON p.id=q.portal_profile_id
        LEFT JOIN browser_worker_queue_workers w ON w.id=q.worker_id
       WHERE q.id=$7::uuid AND ($12::text IS NULL OR (w.credential_hash=$12 AND w.revoked_at IS NULL
         AND q.status='leased' AND q.lease_token_hash=$13 AND q.lease_expires_at>now()
         AND q.portal_profile_id IS NOT DISTINCT FROM $5::uuid
         AND q.portal_profile_key IS NOT DISTINCT FROM $6::text))
       FOR UPDATE OF q
    ), inserted AS (
      INSERT INTO portal_discovery_cases(idempotency_key,case_type,origin,route_prefix,profile_id,profile_key,first_application_id,first_queue_job_id,
        observed_route_fingerprint,observed_control_fingerprint,observed_form_fingerprint,evidence)
      SELECT $1,$2,$3,$4,$5::uuid,$6,l.application_id,l.id,$8,$9,$10,$15::jsonb
        FROM lease l WHERE l.job_url=$14
      ON CONFLICT(idempotency_key) DO NOTHING RETURNING id,status,origin,route_prefix,case_type,observed_route_fingerprint,observed_control_fingerprint,observed_form_fingerprint
    ), selected AS (
      SELECT id,status,origin,route_prefix,case_type,observed_route_fingerprint,observed_control_fingerprint,observed_form_fingerprint,false AS duplicate FROM inserted
      UNION ALL
      SELECT id,status,origin,route_prefix,case_type,observed_route_fingerprint,observed_control_fingerprint,observed_form_fingerprint,true AS duplicate
        FROM portal_discovery_cases WHERE idempotency_key=$1 AND NOT EXISTS(SELECT 1 FROM inserted) AND EXISTS(SELECT 1 FROM lease WHERE job_url=$14)
    ), refreshed AS (
      UPDATE portal_discovery_cases c SET evidence=c.evidence||$15::jsonb,updated_at=now()
       FROM selected s WHERE c.id=s.id AND s.duplicate AND c.status IN ('open','assigned')
         AND EXISTS(SELECT 1 FROM lease WHERE job_url=$14) RETURNING c.id
    ), occurrence AS (
      INSERT INTO portal_discovery_case_occurrences(case_id,application_id,queue_job_id)
      SELECT selected.id,lease.application_id,lease.id FROM selected CROSS JOIN lease WHERE lease.job_url=$14
      ON CONFLICT(case_id,application_id) DO UPDATE SET queue_job_id=EXCLUDED.queue_job_id,observed_at=now()
        WHERE portal_discovery_case_occurrences.queue_job_id IS DISTINCT FROM EXCLUDED.queue_job_id RETURNING case_id
    ), event AS (
      INSERT INTO portal_discovery_case_events(case_id,event_type,details)
      SELECT id,'created',jsonb_build_object('origin',$3,'routePrefix',$4,'type',$2,'reasonCode',$11::text) FROM selected WHERE NOT duplicate RETURNING case_id
    ) SELECT id,status,duplicate,$1::text AS idempotency_key FROM selected WHERE origin=$3 AND route_prefix=$4 AND case_type=$2
       AND observed_route_fingerprint=$8 AND observed_control_fingerprint IS NOT DISTINCT FROM $9
       AND observed_form_fingerprint IS NOT DISTINCT FROM $10`,
    [idem,input.type,url.origin,routePrefix,profileId,profileKey,row.id,route,control,form,input.reasonCode,
      input.leaseBinding?.workerCredentialHash??null,input.leaseBinding?.leaseTokenHash??null,row.job_url,JSON.stringify(evidence)]);
}
