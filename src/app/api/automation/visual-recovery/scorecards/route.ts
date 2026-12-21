import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { assertQueueOperatorOrigin, queueResponse } from "@/app/api/browser-worker/v3/_http";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { reviewVisualRound, visualCoverageGaps, visualScorecards } from "@/server/services/visualScorecards";

export const dynamic="force-dynamic";

function staffReport(action:(actor:string)=>Promise<Response>) {
  return queueResponse(async()=>{
    const {response,context}=await requireCurrentUser(["admin","manager"]);
    if(response)return response;
    if(!context)throw new BrowserWorkerQueueError(403,"Staff access is required.");
    if(process.env.AI_APPLY_VISUAL_REPORTS_V1!=="true")
      throw new BrowserWorkerQueueError(404,"Visual reports are off.");
    return action(context.profile.user_id);
  });
}
export function GET(request:Request){
  return staffReport(async()=>{
    const days=Number(new URL(request.url).searchParams.get("days")??14);
    if(!Number.isInteger(days)||days<1||days>31)throw new BrowserWorkerQueueError(400,"Choose 1 to 31 days.");
    const cards=await visualScorecards(days);
    return NextResponse.json({days,cards,unobservedStops:await visualCoverageGaps(days)});
  });
}
export function POST(request:Request){
  return staffReport(async actor=>{
    assertQueueOperatorOrigin(request);
    if(!await reviewVisualRound(actor,await request.json().catch(()=>null)))
      throw new BrowserWorkerQueueError(409,"This review needs an independent manager and a completed, unreviewed round.");
    return NextResponse.json({recorded:true});
  });
}
