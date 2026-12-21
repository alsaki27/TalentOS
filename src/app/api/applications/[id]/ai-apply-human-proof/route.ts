import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES,requireCurrentUser } from "@/lib/auth";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { assertPortalCoverageSameOrigin,readPortalCoverageJson } from "@/server/services/portalCoverageHttp";
import { PortalCoverageError } from "@/server/services/portalCoverageService";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { humanProofEnabled,reportHumanSubmission } from "@/server/services/aiApplyHumanProof";
import { readProofEvidence,reviewProofEvidence } from "@/server/services/aiApplyProofEvidence";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"no-store, private"};
type Params={params:{id:string}};
const fail=(status:number)=>NextResponse.json({error:"Unable to confirm this proof action. Check the ticket before continuing."},{headers,status});

async function staff(request:Request,ticket:string,write:boolean){
  const {context,response}=await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if(response)return response;
  if(!humanProofEnabled())return fail(404);
  if(!isApplicationFactUuid(ticket)||new URL(request.url).search)return fail(400);
  const actor=context.user.id;
  try{
    if(!write)return NextResponse.json(await readProofEvidence(ticket,actor),{headers});
    assertPortalCoverageSameOrigin(request);
    if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type")??""))return fail(400);
    const body=await readPortalCoverageJson(request);
    if(body?.action==="report_submitted")return NextResponse.json(await reportHumanSubmission(ticket,actor,body),{headers});
    if(body?.action==="verify_receipt")return NextResponse.json(await reviewProofEvidence(ticket,actor,body),{headers});
    return fail(400);
  }catch(error){
    return fail(error instanceof BrowserWorkerQueueError||error instanceof PortalCoverageError?error.status:503);
  }
}
export function GET(request:Request,{params}:Params){return staff(request,params.id,false);}
export function POST(request:Request,{params}:Params){return staff(request,params.id,true);}
