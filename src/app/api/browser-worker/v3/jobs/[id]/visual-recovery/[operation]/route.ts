import { NextResponse } from "next/server";
import { queueResponse } from "../../../../_http";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { handleVisualRound } from "@/server/services/visualRounds";

export const runtime="nodejs";
export const dynamic="force-dynamic";

// No free text fields, URL parameters or provider messages are accepted.
export function POST(request:Request,{params}:{params:{id:string;operation:string}}) {
  return queueResponse(async()=>{
    if(new URL(request.url).search || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type")??""))
      throw new BrowserWorkerQueueError(400,"Invalid recovery envelope");
    const input=await readPrepareJson(request);
    const result=await handleVisualRound(request,params.id,params.operation,input);
    return NextResponse.json(result);
  });
}
