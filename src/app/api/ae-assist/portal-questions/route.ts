import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, DESTRUCTIVE_MANAGER_ROLES, hasRole, requireCurrentUser } from "@/lib/auth";
import { assertQueueOperatorOrigin, queueResponse } from "@/app/api/browser-worker/v3/_http";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { portalQuestionDesk, approvePreviousPortalQuestion } from "@/server/services/portalQuestionHistory";

export const dynamic = "force-dynamic";

async function handle(request?: Request) {
  const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  const viewer = { actor:context.user.id, manager:hasRole(context.profile,DESTRUCTIVE_MANAGER_ROLES) };
  return queueResponse(async () => {
    if (!request) return NextResponse.json(await portalQuestionDesk(viewer));
    assertQueueOperatorOrigin(request);
    return NextResponse.json(await approvePreviousPortalQuestion(viewer,await readPrepareJson(request)));
  });
}

export const GET = () => handle();
export const POST = (request: Request) => handle(request);
