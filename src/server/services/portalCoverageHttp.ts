import { assertStaffOperatorOrigin } from "@/app/api/browser-worker/v2/_http";
import { BrowserWorkerPrepareError } from "./browserWorkerPrepareService";
import { PortalCoverageError } from "./portalCoverageService";

export function assertPortalCoverageSameOrigin(request:Request){
  try{assertStaffOperatorOrigin(request);}catch(error){
    if(error instanceof BrowserWorkerPrepareError)throw new PortalCoverageError(error.status,error.message);
    throw new PortalCoverageError(403,"Same-origin operator request required");
  }
}

export async function readPortalCoverageJson(request:Request){
  const max=16*1024;
  const header=Number(request.headers.get("content-length"));
  if(Number.isFinite(header)&&header>max)throw new PortalCoverageError(413,"Request body is too large");
  if(!request.body)throw new PortalCoverageError(400,"Invalid JSON request");
  const reader=request.body.getReader(),decoder=new TextDecoder();let text="",size=0;
  try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;
      if(size>max){await reader.cancel().catch(()=>{});throw new PortalCoverageError(413,"Request body is too large");}
      text+=decoder.decode(part.value,{stream:true});}text+=decoder.decode();}
  catch(error){if(error instanceof PortalCoverageError)throw error;throw new PortalCoverageError(400,"Invalid JSON request");}
  finally{reader.releaseLock();}
  try{return JSON.parse(text);}catch{throw new PortalCoverageError(400,"Invalid JSON request");}
}
