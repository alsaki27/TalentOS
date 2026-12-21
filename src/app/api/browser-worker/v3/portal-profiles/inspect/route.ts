import { NextResponse } from "next/server";
import { takeInspectionStep } from "@/server/services/portalInspection";
import { queueResponse } from "../../_http";

export async function POST(request:Request) {
  return queueResponse(async()=>{
    const deny=()=>NextResponse.json({error:"Inspection unavailable"},{status:403});
    if (request.headers.has("cookie") || request.headers.has("origin") ||
        request.headers.get("content-type")!=="application/json" ||
        Number(request.headers.get("content-length"))>512) return deny();
    const reader=request.body?.getReader();
    if (!reader) return deny();
    const decoder=new TextDecoder();
    let raw="",size=0;
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>512) { await reader.cancel(); return deny(); }
      raw+=decoder.decode(value,{stream:true});
    }
    raw+=decoder.decode();
    let input:unknown;
    try { input=JSON.parse(raw); } catch { return deny(); }
    const result=await takeInspectionStep(request.headers.get("authorization"),input);
    return result ? NextResponse.json(result) : deny();
  });
}
