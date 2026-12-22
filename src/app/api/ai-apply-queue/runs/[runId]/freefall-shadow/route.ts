import { NextResponse } from "next/server";
import { MASTER_DATA_MANAGER_ROLES, requireCurrentUser } from "@/lib/auth";
import { queueResponse } from "@/app/api/browser-worker/v3/_http";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { readFreefallShadowAudit } from "@/server/services/freefallShadowService";

export const dynamic="force-dynamic";

export function GET(request:Request,{params}:{params:{runId:string}}) {
  return queueResponse(async()=>{
    const {context,response}=await requireCurrentUser(MASTER_DATA_MANAGER_ROLES);
    if(response)return response;
    if(!context)throw new BrowserWorkerQueueError(403,"Staff access is required");
    if(new URL(request.url).search)throw new BrowserWorkerQueueError(400,"Unexpected Freefall Shadow audit filters");
    return NextResponse.json(await readFreefallShadowAudit(params.runId));
  });
}
