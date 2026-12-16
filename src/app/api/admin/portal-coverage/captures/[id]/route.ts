import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { queryOne } from "@/server/db/neon";
import { PortalCoverageError } from "@/server/services/portalCoverageService";
import { assertPortalCoverageSameOrigin, readPortalCoverageJson } from "@/server/services/portalCoverageHttp";

export const dynamic="force-dynamic";
export async function PATCH(request:Request,{params}:{params:{id:string}}){
  const {context,response}=await requireCurrentUser(["admin"]);if(response)return response;
  try{
    assertPortalCoverageSameOrigin(request);
    if(!/^[a-f0-9-]{36}$/i.test(params.id))throw new PortalCoverageError(400,"Invalid capture ID");
    const body=await readPortalCoverageJson(request);
    if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).some(key=>!["decision","reviewNote"].includes(key))||
      !["approved","rejected"].includes(body.decision)||
      (body.reviewNote!==undefined&&(typeof body.reviewNote!=="string"||body.reviewNote.trim().length>500)))throw new PortalCoverageError(400,"Invalid capture review");
    const row=await queryOne(`UPDATE portal_step_fingerprint_captures SET status=$2,reviewed_by=$3::uuid,reviewed_at=now(),review_note=$4
      WHERE id=$1::uuid AND status='pending' RETURNING id,status`,[params.id,body.decision,context.user.id,typeof body.reviewNote==="string"?body.reviewNote.trim():null]);
    if(!row)throw new PortalCoverageError(409,"Capture is already reviewed or missing");
    return NextResponse.json({capture:row});
  }catch(error){const status=error instanceof PortalCoverageError?error.status:409;
    return NextResponse.json({error:error instanceof PortalCoverageError?error.message:"Could not review portal capture"},{status});}
}
