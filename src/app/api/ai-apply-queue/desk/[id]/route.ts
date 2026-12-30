import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { deskConfirm, DeskError, deskStaffPreview } from "@/server/services/applyDesk";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { assertQueueOperatorOrigin, queueResponse } from "@/app/api/browser-worker/v3/_http";

export const dynamic = "force-dynamic";

function staff(action:(actor:string)=>Promise<unknown>) {
  return queueResponse(async()=>{
    const {context,response}=await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if(response) return response;
    try { return Response.json(await action(context.user.id)); }
    catch(error) {
      if(error instanceof DeskError) return Response.json({error:error.message},{status:error.status});
      throw error;
    }
  });
}

export function GET(_request:Request,{params}:{params:{id:string}}) {
  return staff(actor=>deskStaffPreview(actor,params.id));
}

export function POST(request:Request,{params}:{params:{id:string}}) {
  return staff(async actor=>{
    assertQueueOperatorOrigin(request);
    const data=await readPrepareJson(request,1);
    if(!data || typeof data!=="object" || Object.keys(data).sort().join(",")!=="confirm,revision" ||
       !("confirm" in data) || data.confirm!==true || !("revision" in data) || typeof data.revision!=="string")
      throw new DeskError("Confirm this exact preparation handoff.",400);
    return deskConfirm(actor,params.id,data.revision);
  });
}
