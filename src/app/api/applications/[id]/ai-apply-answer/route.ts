import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { assertQueueOperatorOrigin, queueResponse } from "@/app/api/browser-worker/v3/_http";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { approveAiTicketAnswer, getAiTicketQuestions } from "@/server/services/aiApplyTicketAnswers";

export const dynamic = "force-dynamic";
type Params = { params: { id: string } };

function checkTicket(id: string) {
  if (!isAiApplyQueueEnabled()) throw new BrowserWorkerQueueError(404, "AI Auto Apply Queue is disabled.");
  if (!isApplicationFactUuid(id)) throw new BrowserWorkerQueueError(400, "Invalid application ID.");
}

export function GET(_request: Request, { params }: Params) {
  return queueResponse(async () => {
    const { response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    checkTicket(params.id);
    return NextResponse.json(await getAiTicketQuestions(params.id));
  });
}

export function POST(request: Request, { params }: Params) {
  return queueResponse(async () => {
    const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    assertQueueOperatorOrigin(request);
    checkTicket(params.id);
    return NextResponse.json(await approveAiTicketAnswer(params.id, context.user.id, await readPrepareJson(request)));
  });
}
