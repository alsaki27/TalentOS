import { NextResponse } from "next/server";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { reportFreefallShadow } from "@/server/services/freefallShadowService";
import { queueResponse } from "../../../_http";

export const runtime="nodejs";
export const dynamic="force-dynamic";

export function POST(request:Request,{params}:{params:{id:string}}) {
  return queueResponse(async()=>{
    if(new URL(request.url).search || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type")??""))
      throw new BrowserWorkerQueueError(400,"Invalid Freefall Shadow envelope");
    return NextResponse.json(await reportFreefallShadow(request,params.id,await readPrepareJson(request,1)));
  });
}
