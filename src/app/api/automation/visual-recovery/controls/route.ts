import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { SUBMISSION_UUID } from "@/lib/submissionRecords";
import { assertPortalCoverageSameOrigin, readPortalCoverageJson } from "@/server/services/portalCoverageHttp";
import { PortalCoverageError } from "@/server/services/portalCoverageService";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { manageVisual } from "@/server/services/visualControls";
import { visualControlStatus } from "@/server/services/visualControlStatus";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"no-store, private"};
const fail=(status:number)=>NextResponse.json({error:"Recovery control unavailable. Refresh before retrying."},{status,headers});

async function staff(action:(actor:string)=>Promise<unknown>){
  const {context,response}=await requireCurrentUser(["admin","manager"]);
  if(response)return response;
  if(process.env.AI_APPLY_VISUAL_CONTROLS_V1!=="true")return fail(404);
  try{
    return NextResponse.json(await action(context.user.id),{headers});
  }catch(error){
    return fail(error instanceof BrowserWorkerQueueError||error instanceof PortalCoverageError?error.status:503);
  }
}
export function GET(request:Request){
  return staff(async()=>{
    const query=new URL(request.url).searchParams;
    const after=query.get("after");
    if([...query.keys()].some(k=>k!=="after")||query.getAll("after").length>1||
       (after!==null&&!SUBMISSION_UUID.test(after)))throw new BrowserWorkerQueueError(400,"Invalid cursor");
    return visualControlStatus(after??undefined);
  });
}
export function POST(request:Request){
  return staff(async actor=>{
    assertPortalCoverageSameOrigin(request);
    if(new URL(request.url).search||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type")??""))
      throw new BrowserWorkerQueueError(400,"Invalid control request");
    return manageVisual(actor,await readPortalCoverageJson(request));
  });
}
