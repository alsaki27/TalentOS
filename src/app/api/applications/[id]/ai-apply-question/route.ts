import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, DESTRUCTIVE_MANAGER_ROLES, hasRole, requireCurrentUser } from "@/lib/auth";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { assertQueueOperatorOrigin, queueResponse } from "@/app/api/browser-worker/v3/_http";
import { queryOne } from "@/server/db/neon";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { emitCandidateQuestionRequested } from "@/server/services/aiApplyAgents/candidateQuestionRequest";
import { getCurrentWorkerResultQuestionEntries } from "@/server/services/aiApplyAgents/ticketContext";

export const dynamic = "force-dynamic";
type Params = { params: { id: string } };

export function POST(request: Request, { params }: Params) {
  return queueResponse(async () => {
    const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    assertQueueOperatorOrigin(request);
    if (!isAiApplyQueueEnabled()) throw new BrowserWorkerQueueError(404, "AI Auto Apply Queue is disabled.");
    if (!isApplicationFactUuid(params.id)) throw new BrowserWorkerQueueError(400, "Invalid application ID.");
    const body = await readPrepareJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(key => !["requestId", "questionIndex"].includes(key)) ||
        !isApplicationFactUuid((body as Record<string, unknown>).requestId) ||
        !Number.isSafeInteger((body as Record<string, unknown>).questionIndex) ||
        ((body as Record<string, unknown>).questionIndex as number) < 0) {
      throw new BrowserWorkerQueueError(400, "A valid worker request ID and question index are required.");
    }
    const ticket = await queryOne<{ candidateId: string; assignedTo: string | null }>(
      `SELECT candidate_id::text AS "candidateId", assigned_to_user_id::text AS "assignedTo"
         FROM applications WHERE id=$1::uuid LIMIT 1`, [params.id]);
    if (!ticket) throw new BrowserWorkerQueueError(404, "Application ticket was not found.");
    if (!hasRole(context.profile, DESTRUCTIVE_MANAGER_ROLES) && ticket.assignedTo !== context.user.id) {
      throw new BrowserWorkerQueueError(403, "Only the assigned application engineer or a manager can request candidate questions.");
    }
    const requestId = (body as { requestId: string }).requestId;
    const questions = await getCurrentWorkerResultQuestionEntries({ requestId, applicationId: params.id, candidateId: ticket.candidateId });
    const questionIndex = (body as { questionIndex: number }).questionIndex;
    const question = questions.find(entry => entry.rawIndex === questionIndex)?.question;
    if (!question) throw new BrowserWorkerQueueError(409, "The selected question is not part of this worker result.");
    const requested = await emitCandidateQuestionRequested({ applicationId: params.id, candidateId: ticket.candidateId,
      requestId, actorId: context.user.id, questionIndex });
    if (!requested) throw new BrowserWorkerQueueError(409, "This ticket has no current missing-answer request, or AI Apply event recording is unavailable.");
    return NextResponse.json({ requested: true, requestId, questionIndex, question });
  });
}
