import { NextRequest, NextResponse } from "next/server";
import { authenticateExtension, checkRequiredHeaders, extensionError, EXTENSION_SCOPES, withExtensionCors } from "@/lib/extensionAuth";
import { query, queryOne } from "@/server/db/neon";
import { checkRateLimit } from "@/lib/rateLimit";
import { captureAeEmployerCredential, CredentialAssistError } from "@/server/services/employerCredentialAssistService";

export const dynamic="force-dynamic";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const GET=withExtensionCors(async(request:NextRequest)=>{
  const header=checkRequiredHeaders(request); if(header)return header;
  const auth=await authenticateExtension(request,EXTENSION_SCOPES.credentialsWrite); if(auth instanceof NextResponse)return auth;
  const candidateId=auth.key.candidate_id;
  if(!candidateId)return extensionError("candidate_binding_required","Credential Assist keys must be bound to one candidate.",403);
  if(!auth.key.owner_user_id)return extensionError("key_owner_required","Credential Assist requires an AE-owned API key.",403);
  const owner=await queryOne<{user_id:string}>("SELECT user_id FROM profiles WHERE user_id=$1::uuid AND is_active=true",[auth.key.owner_user_id]);
  if(!owner)return extensionError("key_owner_inactive","The credential key owner is inactive.",403);
  try {
    const tickets=await query<{applicationId:string;label:string;createdAt:string}>(
      `SELECT a.id AS "applicationId",
          concat(COALESCE('A'||a.app_number||' · ',''),j.title) AS label,
          q.created_at AS "createdAt"
       FROM applications a JOIN jobs j ON j.id=a.job_id
       JOIN candidates c ON c.id=a.candidate_id AND c.status='active'
       JOIN LATERAL (SELECT id,status,queue_lane,created_at FROM browser_worker_queue_jobs
         WHERE application_id=a.id ORDER BY created_at DESC,id DESC LIMIT 1) q ON true
       WHERE a.candidate_id=$1::uuid AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
         AND COALESCE(a.application_stage,a.ae_stage)='ready_for_application'
         AND q.queue_lane='ai_apply' AND q.status IN ('queued','leased','needs_human')
       ORDER BY q.created_at DESC,a.id LIMIT 50`,[candidateId]);
    return NextResponse.json({candidateId,tickets},{headers:{"Cache-Control":"no-store"}});
  } catch {
    return extensionError("ticket_lookup_failed","Could not list active tickets for this candidate.",503);
  }
});
export const POST=withExtensionCors(async(request:NextRequest)=>{
  const header=checkRequiredHeaders(request); if(header)return header;
  const auth=await authenticateExtension(request,EXTENSION_SCOPES.credentialsWrite); if(auth instanceof NextResponse)return auth;
  if(!checkRateLimit("credential-capture:"+auth.key.id,{maxRequests:10,windowMs:60_000}).allowed)
    return extensionError("rate_limited","Credential capture limit reached. Try again shortly.",429);
  if(!auth.key.owner_user_id)return extensionError("key_owner_required","Credential Assist requires an AE-owned API key.",403);
  const owner=await queryOne<{user_id:string}>("SELECT user_id FROM profiles WHERE user_id=$1::uuid AND is_active=true",[auth.key.owner_user_id]);
  if(!owner)return extensionError("key_owner_inactive","The credential key owner is inactive.",403);
  const idem=request.headers.get("idempotency-key")??"";
  if(!uuid.test(idem))return extensionError("idempotency_required","Send a UUID idempotency key.",400);
  const length=Number(request.headers.get("content-length")??0);
  if(length>8192)return extensionError("payload_too_large","Credential request exceeds 8 KB.",413);
  let body:Record<string,unknown>;
  try { const raw=await request.text(); if(new TextEncoder().encode(raw).byteLength>8192) return extensionError("payload_too_large","Credential request exceeds 8 KB.",413); body=JSON.parse(raw); }
  catch{return extensionError("validation_error","Invalid credential request.",400);}
  const allowed=new Set(["applicationId","candidateId","portalOrigin","loginEmail","password","source"]);
  if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).some(key=>!allowed.has(key))||
    (body.applicationId!==undefined&&!uuid.test(String(body.applicationId)))||!uuid.test(String(body.candidateId))||
    typeof body.portalOrigin!=="string"||typeof body.loginEmail!=="string"||typeof body.password!=="string"||typeof body.source!=="string")
    return extensionError("validation_error","Credential request fields are invalid.",400);
  if(auth.key.candidate_id&&auth.key.candidate_id!==String(body.candidateId).toLowerCase())
    return extensionError("candidate_scope_mismatch","This extension key is bound to another candidate.",403);
  // Without a ticket the key itself is the only proof the AE may act for this candidate: it must be bound.
  if(body.applicationId===undefined&&!auth.key.candidate_id)
    return extensionError("candidate_binding_required","Ticketless credentials require a key bound to this candidate.",403);
  try {
    const allowed=await queryOne<{capture_count:number}>(
      `INSERT INTO candidate_employer_credential_capture_rate_limits(actor_user_id,window_started_at,capture_count)
       VALUES($1::uuid,date_trunc('minute',clock_timestamp()),1)
       ON CONFLICT(actor_user_id) DO UPDATE SET
         window_started_at=EXCLUDED.window_started_at,
         capture_count=CASE WHEN candidate_employer_credential_capture_rate_limits.window_started_at=EXCLUDED.window_started_at
           THEN candidate_employer_credential_capture_rate_limits.capture_count+1 ELSE 1 END
       WHERE candidate_employer_credential_capture_rate_limits.window_started_at<>EXCLUDED.window_started_at
         OR candidate_employer_credential_capture_rate_limits.capture_count<10
       RETURNING capture_count`,[owner.user_id]);
    if(!allowed)return extensionError("rate_limited","Credential capture limit reached. Try again shortly.",429);
  } catch {
    return extensionError("rate_limit_unavailable","Could not verify the shared credential capture limit. Try again shortly.",503);
  }
  try{
    const result=await captureAeEmployerCredential({...(body.applicationId===undefined?{}:{applicationId:String(body.applicationId)}),candidateId:String(body.candidateId),
      portalOrigin:body.portalOrigin,loginEmail:body.loginEmail,password:body.password,source:body.source,
      idempotencyKey:idem,actorUserId:owner.user_id});
    return NextResponse.json({accepted:true,...result},{headers:{"Cache-Control":"no-store"}});
  }catch(error){
    if(error instanceof CredentialAssistError)return extensionError(error.code,error.message,error.status);
    return extensionError("internal_error","Credential capture failed. Retry with the same idempotency key.",500);
  }
});
export const OPTIONS=withExtensionCors(async()=>new NextResponse(null,{status:204}));
