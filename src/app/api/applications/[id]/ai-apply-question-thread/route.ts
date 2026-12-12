import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, DESTRUCTIVE_MANAGER_ROLES, hasRole, requireCurrentUser } from "@/lib/auth";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { assertQueueOperatorOrigin, queueResponse } from "@/app/api/browser-worker/v3/_http";
import { execute, queryOne } from "@/server/db/neon";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { getCurrentWorkerResultQuestionEntries } from "@/server/services/aiApplyAgents/ticketContext";

export const dynamic = "force-dynamic";
type Params = { params: { id: string } };

/** Bind a question only after the AE's outbound message exists in synced Gmail. */
export function POST(request: Request, { params }: Params) {
  return queueResponse(async () => {
    const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    assertQueueOperatorOrigin(request);
    if (!isAiApplyQueueEnabled()) throw new BrowserWorkerQueueError(404, "AI Auto Apply Queue is disabled.");
    if (!isApplicationFactUuid(params.id)) throw new BrowserWorkerQueueError(400, "Invalid application ID.");
    const body = await readPrepareJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(key => !["requestId", "questionIndex", "gmailMessageId"].includes(key)) ||
        !isApplicationFactUuid((body as Record<string, unknown>).requestId) ||
        !Number.isSafeInteger((body as Record<string, unknown>).questionIndex) ||
        ((body as Record<string, unknown>).questionIndex as number) < 0 ||
        typeof (body as Record<string, unknown>).gmailMessageId !== "string" ||
        !(body as Record<string, unknown>).gmailMessageId || ((body as Record<string, unknown>).gmailMessageId as string).length > 300) {
      throw new BrowserWorkerQueueError(400, "A request, question index, and synced outbound Gmail message ID are required.");
    }
    const ticket = await queryOne<{ candidateId: string; assignedTo: string | null }>(
      `SELECT candidate_id::text AS "candidateId", assigned_to_user_id::text AS "assignedTo"
         FROM applications WHERE id=$1::uuid LIMIT 1`, [params.id]);
    if (!ticket) throw new BrowserWorkerQueueError(404, "Application ticket was not found.");
    if (!hasRole(context.profile, DESTRUCTIVE_MANAGER_ROLES) && ticket.assignedTo !== context.user.id) {
      throw new BrowserWorkerQueueError(403, "Only the assigned application engineer or a manager can bind a candidate reply thread.");
    }
    const requestId = (body as { requestId: string }).requestId;
    const questions = await getCurrentWorkerResultQuestionEntries({ requestId, applicationId: params.id, candidateId: ticket.candidateId });
    const questionIndex = (body as { questionIndex: number }).questionIndex;
    const question = questions.find(entry => entry.rawIndex === questionIndex)?.question;
    if (!question) throw new BrowserWorkerQueueError(409, "The question is not part of this worker result.");
    const binding = await queryOne<{ threadId: string }>(
      `SELECT e.gmail_thread_id AS "threadId"
         FROM email_communications e
         JOIN candidates c ON c.id=e.candidate_id
        WHERE e.gmail_message_id=$1 AND e.direction='outbound' AND e.candidate_id=$2::uuid
          AND lower(c.email)=ANY(SELECT lower(recipient.address) FROM unnest(e.to_emails) AS recipient(address))
          AND position($3 in COALESCE(e.body_text,''))>0
        LIMIT 1`, [(body as { gmailMessageId: string }).gmailMessageId, ticket.candidateId, question]);
    if (!binding?.threadId) throw new BrowserWorkerQueueError(409, "The Gmail message is not a synced outbound message to this candidate containing the requested question.");
    const inserted = await execute(
      `INSERT INTO ai_apply_candidate_question_threads
         (application_id,candidate_id,request_id,gmail_thread_id,question_index,created_by)
       VALUES ($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::uuid)
       ON CONFLICT (candidate_id,application_id,request_id,gmail_thread_id,question_index) DO NOTHING`,
      [params.id, ticket.candidateId, requestId, binding.threadId, questionIndex, context.user.id]);
    return NextResponse.json({ bound: true, duplicate: inserted.rowCount === 0 });
  });
}
