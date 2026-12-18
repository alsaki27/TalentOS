import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, DESTRUCTIVE_MANAGER_ROLES, hasRole, requireCurrentUser } from "@/lib/auth";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { assertQueueOperatorOrigin, queueResponse } from "@/app/api/browser-worker/v3/_http";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { bindCandidateQuestionReply } from "@/server/services/aiApplyAgents/candidateQuestionLoop";

export const dynamic = "force-dynamic";
type Params = { params: { id: string } };

/** The AE chooses the exact inbound candidate email and worker question to bind. */
export function POST(request: Request, { params }: Params) {
  return queueResponse(async () => {
    const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    assertQueueOperatorOrigin(request);
    if (!isAiApplyQueueEnabled()) throw new BrowserWorkerQueueError(404, "AI Auto Apply Queue is disabled.");
    const body = await readPrepareJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(key => !["requestId","questionIndex","emailCommunicationId"].includes(key)) ||
        typeof (body as Record<string, unknown>).requestId !== "string" ||
        !Number.isSafeInteger((body as Record<string, unknown>).questionIndex) ||
        typeof (body as Record<string, unknown>).emailCommunicationId !== "string") {
      throw new BrowserWorkerQueueError(400, "Select a worker request, question index, and inbound candidate email.");
    }
    const result = await bindCandidateQuestionReply({ applicationId: params.id,
      requestId: (body as { requestId: string }).requestId,
      questionIndex: (body as { questionIndex: number }).questionIndex,
      emailCommunicationId: (body as { emailCommunicationId: string }).emailCommunicationId,
      viewerId: context!.user.id, canManage: hasRole(context!.profile, DESTRUCTIVE_MANAGER_ROLES),
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  });
}
