import { NextResponse } from "next/server";
import { queueResponse } from "@/app/api/browser-worker/v3/_http";
import { BrowserWorkerQueueError,recordBrowserWorkerCredentialOutcome } from "@/server/services/browserWorkerQueueService";
export const dynamic="force-dynamic";
export async function POST(request:Request,{params}:{params:{id:string}}){
 return queueResponse(async()=>{
  let body:unknown;try{const raw=await request.text();if(new TextEncoder().encode(raw).byteLength>2048)throw 0;body=JSON.parse(raw);}catch{throw new BrowserWorkerQueueError(400,"Invalid credential outcome");}
  const result=await recordBrowserWorkerCredentialOutcome(request,params.id,body);
  return NextResponse.json(result,{headers:{"Cache-Control":"no-store"}});
 });
}
