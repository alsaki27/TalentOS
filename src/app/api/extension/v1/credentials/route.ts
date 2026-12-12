import { NextRequest, NextResponse } from "next/server";
import { authenticateExtension, checkRequiredHeaders, extensionError, EXTENSION_SCOPES, withExtensionCors } from "@/lib/extensionAuth";
import { queryOne } from "@/server/db/neon";
import { checkRateLimit } from "@/lib/rateLimit";
import { captureAeEmployerCredential, CredentialAssistError } from "@/server/services/employerCredentialAssistService";

export const dynamic="force-dynamic";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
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
    !uuid.test(String(body.applicationId))||!uuid.test(String(body.candidateId))||
    typeof body.portalOrigin!=="string"||typeof body.loginEmail!=="string"||typeof body.password!=="string"||typeof body.source!=="string")
    return extensionError("validation_error","Credential request fields are invalid.",400);
  if(auth.key.candidate_id&&auth.key.candidate_id!==String(body.candidateId).toLowerCase())
    return extensionError("candidate_scope_mismatch","This extension key is bound to another candidate.",403);
  try{
    const result=await captureAeEmployerCredential({applicationId:String(body.applicationId),candidateId:String(body.candidateId),
      portalOrigin:body.portalOrigin,loginEmail:body.loginEmail,password:body.password,source:body.source,
      idempotencyKey:idem,actorUserId:owner.user_id});
    return NextResponse.json({accepted:true,...result},{headers:{"Cache-Control":"no-store"}});
  }catch(error){
    if(error instanceof CredentialAssistError)return extensionError(error.code,error.message,error.status);
    return extensionError("internal_error","Credential capture failed. Retry with the same idempotency key.",500);
  }
});
export const OPTIONS=withExtensionCors(async()=>new NextResponse(null,{status:204}));
