import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { query } from "@/server/db/neon";
import { PortalCoverageError, normalizeRoutePrefix, validatePortalTenantScope } from "@/server/services/portalCoverageService";
import { employerBrowserOrigin } from "@/server/services/browserWorkerEmployerPolicy";
import { assertPortalCoverageSameOrigin, readPortalCoverageJson } from "@/server/services/portalCoverageHttp";

export const dynamic="force-dynamic";
const HASH=/^[a-f0-9]{64}$/;

export async function POST(request:Request){
  const {context,response}=await requireCurrentUser(["admin"]);if(response)return response;
  try{
    assertPortalCoverageSameOrigin(request);
    const body=await readPortalCoverageJson(request);
    if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).some(key=>!["version","captureId","source","origin","routePrefix","workerVersion","stepFingerprints"].includes(key))||
      body.version!==1||typeof body.captureId!=="string"||!/^[A-Za-z0-9._:-]{8,120}$/.test(body.captureId)||
      !["synthetic_sandbox","attended_capture"].includes(body.source)||typeof body.origin!=="string"||employerBrowserOrigin(body.origin)!==body.origin||
      typeof body.workerVersion!=="string"||!/^[A-Za-z0-9._:-]{1,80}$/.test(body.workerVersion)||
      !Array.isArray(body.stepFingerprints)||body.stepFingerprints.length<1||body.stepFingerprints.length>20||body.stepFingerprints.some((fp:unknown)=>typeof fp!=="string"||!HASH.test(fp)))
      throw new PortalCoverageError(400,"Invalid local portal qualification export");
    const routePrefix=normalizeRoutePrefix(body.routePrefix);
    if(!validatePortalTenantScope(body.origin,routePrefix))throw new PortalCoverageError(400,"Capture needs an explicit employer/tenant path scope");
    const hasRoute=await query(`SELECT 1 FROM portal_profiles WHERE origin=$1 AND route_prefix=$2`,[body.origin,routePrefix]);
    if(!hasRoute.length)throw new PortalCoverageError(409,"Create the exact origin and route profile before importing its capture");
    const rows=await query(`INSERT INTO portal_step_fingerprint_captures(capture_key,source,origin,route_prefix,worker_version,step_form_fingerprints,submitted_by)
      VALUES ($1,$2,$3,$4,$5,$6::text[],$7::uuid) RETURNING id,status`,[body.captureId,body.source,body.origin,routePrefix,body.workerVersion,body.stepFingerprints,context.user.id]);
    return NextResponse.json({capture:rows[0]}, {status:201});
  }catch(error){const status=error instanceof PortalCoverageError?error.status:409;
    return NextResponse.json({error:error instanceof PortalCoverageError?error.message:"Could not import portal capture"},{status});}
}
