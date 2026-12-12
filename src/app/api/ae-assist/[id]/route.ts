import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { assertQueueOperatorOrigin, queueResponse } from "../../browser-worker/v3/_http";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { aeHandoffAction } from "@/server/services/browserHandoffService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => {
    const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    assertQueueOperatorOrigin(request);
    const manager = context.profile.role === "admin" || context.profile.role === "manager";
    return NextResponse.json(await aeHandoffAction(params.id, context.user.id, manager,
      await readPrepareJson(request, 64)));
  });
}
