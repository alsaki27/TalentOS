import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { PortalCoverageError } from "@/server/services/portalCoverageService";
import { assertPortalCoverageSameOrigin,readPortalCoverageJson } from "@/server/services/portalCoverageHttp";
import { prepareEmbeddedObservedCapture } from "@/server/services/portalEmbeddedCaptureService";

export const dynamic="force-dynamic";

export async function POST(request:Request,{params}:{params:{id:string}}) {
  const {context,response}=await requireCurrentUser(["admin"]);
  if(response)return response;
  try {
    assertPortalCoverageSameOrigin(request);
    const result=await prepareEmbeddedObservedCapture(params.id,context.user.id,await readPortalCoverageJson(request));
    return NextResponse.json(result,{status:result.capture.duplicate?200:201});
  }catch(error){
    return NextResponse.json({error:error instanceof PortalCoverageError?error.message:"Could not prepare the observed form capture"},
      {status:error instanceof PortalCoverageError?error.status:409});
  }
}
