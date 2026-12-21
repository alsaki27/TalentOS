import { NextResponse } from "next/server";
import { caseReleaseEnabled } from "@/server/services/portalPermission";
import { releaseVisualCase } from "@/server/services/aiApplyRoutingService";
import { assertPortalCoverageSameOrigin, readPortalCoverageJson } from "@/server/services/portalCoverageHttp";
import { PortalCoverageError } from "@/server/services/portalCoverageService";
import { requireCurrentUser } from "@/lib/auth";
import { SUBMISSION_UUID } from "@/lib/submissionRecords";
import { previewVisualCase } from "@/server/services/visualCasePreview";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"no-store, private"};

export async function GET(request:Request,{params}:{params:{id:string}}){
  const {context,response}=await requireCurrentUser(["admin","manager"]);
  if(response)return response;
  const search=new URL(request.url).searchParams;
  const after=search.get("after");
  if(!SUBMISSION_UUID.test(params.id) || [...search.keys()].some(k=>k!=="after") ||
    (after!==null && (search.getAll("after").length!==1 || !SUBMISSION_UUID.test(after)))){
    return NextResponse.json({error:"Invalid portal case or cursor."},{status:400,headers});
  }
  try{
    const preview=await previewVisualCase(params.id,context.user.id,after??undefined);
    return NextResponse.json({...preview,...(caseReleaseEnabled() && {releaseEnabled:true})},{headers});
  }catch(error){
    return NextResponse.json({error:"This retry preview is unavailable."},
      {status:error instanceof BrowserWorkerQueueError?error.status:503,headers});
  }
}

export async function POST(request:Request,{params}:{params:{id:string}}){
  const {context,response}=await requireCurrentUser(["admin","manager"]);
  if(response)return response;
  try{
    assertPortalCoverageSameOrigin(request);
    if(!caseReleaseEnabled())return NextResponse.json({error:"Portal releases are disabled."},{status:404,headers});
    const body=await readPortalCoverageJson(request);
    if(!SUBMISSION_UUID.test(params.id) || new URL(request.url).search || !body || typeof body!=="object" ||
      Array.isArray(body) || Object.keys(body).length!==2 || typeof body.applicationId!=="string" ||
      !SUBMISSION_UUID.test(body.applicationId) || typeof body.revision!=="string" || !/^[a-f0-9]{64}$/.test(body.revision)){
      return NextResponse.json({error:"Choose one ticket from the current preview."},{status:400,headers});
    }
    const row=await releaseVisualCase(params.id,body.applicationId,context.user.id,body.revision);
    return NextResponse.json(row,{status:201,headers});
  }catch(error){
    const status=error instanceof PortalCoverageError || error instanceof BrowserWorkerQueueError ? error.status : 503;
    return NextResponse.json({error:"Unable to confirm this retry. Check the current ticket and preview."},{status,headers});
  }
}
