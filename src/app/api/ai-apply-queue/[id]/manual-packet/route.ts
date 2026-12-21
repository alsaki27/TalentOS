import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, DESTRUCTIVE_MANAGER_ROLES, hasRole, requireCurrentUser } from "@/lib/auth";
import { assertQueueOperatorOrigin, queueResponse } from "@/app/api/browser-worker/v3/_http";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { changeManualPacket, packetActions, readManualPacket, type PacketAction } from "@/server/services/aiApplyManualPacket";

export const dynamic="force-dynamic";
type Params = {params:{id:string}};

export function GET(_request:Request,{params}:Params) {
  return queueResponse(async()=>{
    const {context,response}=await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    return NextResponse.json(await readManualPacket(params.id,{
      id:context.user.id,manager:hasRole(context.profile,DESTRUCTIVE_MANAGER_ROLES),
    }));
  });
}

export function POST(request:Request,{params}:Params) {
  return queueResponse(async()=>{
    const {context,response}=await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    assertQueueOperatorOrigin(request);
    const body=await readPrepareJson(request) as {action?:unknown;revision?:unknown}|null;
    if (!body || Object.keys(body).length!==2 || typeof body.revision!=="string" ||
        !packetActions.includes(body.action as PacketAction)) {
      throw new BrowserWorkerQueueError(400,"A handoff action and the current revision are required.");
    }
    return NextResponse.json(await changeManualPacket(params.id,{
      id:context.user.id,manager:hasRole(context.profile,DESTRUCTIVE_MANAGER_ROLES),
    },body.action as PacketAction,body.revision));
  });
}
