import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, DESTRUCTIVE_MANAGER_ROLES, hasRole, requireCurrentUser, type UserProfile } from "@/lib/auth";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { assertQueueOperatorOrigin, queueResponse } from "@/app/api/browser-worker/v3/_http";
import { execute, queryOne } from "@/server/db/neon";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { approveAiTicketAnswer, getAiTicketQuestions } from "@/server/services/aiApplyTicketAnswers";

export const dynamic = "force-dynamic";
type Params = { params: { id: string } };

function checkTicket(id: string) {
  if (!isAiApplyQueueEnabled()) throw new BrowserWorkerQueueError(404, "AI Auto Apply Queue is disabled.");
  if (!isApplicationFactUuid(id)) throw new BrowserWorkerQueueError(400, "Invalid application ID.");
}

async function assertAnswerAccess(id: string, userId: string, profile: UserProfile) {
  const ticket = await queryOne<{ assigned_to_user_id: string | null }>(
    `SELECT assigned_to_user_id FROM applications WHERE id=$1`, [id]);
  if (!ticket) throw new BrowserWorkerQueueError(404, "Application ticket was not found.");
  const canApplyGlobally = hasRole(profile, DESTRUCTIVE_MANAGER_ROLES);
  if (!canApplyGlobally && ticket.assigned_to_user_id !== userId) {
    throw new BrowserWorkerQueueError(403, "Only the assigned application engineer or a manager can answer this ticket.");
  }
  return canApplyGlobally;
}

export function GET(_request: Request, { params }: Params) {
  return queueResponse(async () => {
    const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    checkTicket(params.id);
    const canApplyGlobally = await assertAnswerAccess(params.id, context.user.id, context.profile);
    return NextResponse.json({ ...await getAiTicketQuestions(params.id), canApplyGlobally });
  });
}

export function POST(request: Request, { params }: Params) {
  return queueResponse(async () => {
    const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    assertQueueOperatorOrigin(request);
    checkTicket(params.id);
    const canApplyGlobally = await assertAnswerAccess(params.id, context.user.id, context.profile);
    const input = await readPrepareJson(request);
    let answerInput = input;
    let matchSuggestionId: string | null = null;
    let matchRunId: string | null = null;
    if (input && typeof input === "object" && !Array.isArray(input) &&
        Object.prototype.hasOwnProperty.call(input, "answerMatchSuggestionId")) {
      const body = input as Record<string, unknown>;
      if (body.applyGlobally === true) throw new BrowserWorkerQueueError(400, "A matched answer can only be saved for this candidate.");
      if (!isApplicationFactUuid(body.answerMatchSuggestionId) || !isApplicationFactUuid(body.answerMatchRunId) ||
          !isApplicationFactUuid(body.runId)) {
        throw new BrowserWorkerQueueError(400, "The answer match is not bound to valid matcher and worker runs.");
      }
      const currentSuggestion = await queryOne<{ id: string; run_id: string; status: string; decided_by: string | null }>(
        `SELECT s.id,s.run_id::text AS run_id,s.status,s.decided_by FROM ai_apply_agent_suggestions s
          JOIN applications a ON a.id=s.application_id AND a.candidate_id=s.candidate_id
          WHERE s.id=$1 AND s.application_id=$2
            AND s.run_id=$3::uuid
            AND s.automation_id='ai_apply_answer_matcher'`,
        [body.answerMatchSuggestionId, params.id, body.answerMatchRunId],
      );
      if (!currentSuggestion) throw new BrowserWorkerQueueError(409, "This answer suggestion is no longer available. Refresh the ticket.");
      if (currentSuggestion.status === "accepted" && currentSuggestion.decided_by === context.user.id) {
        return NextResponse.json({ approved: true, idempotent: true });
      }
      if (currentSuggestion.status !== "proposed") {
        throw new BrowserWorkerQueueError(409, "This answer suggestion is no longer available. Refresh the ticket.");
      }
      matchSuggestionId = body.answerMatchSuggestionId;
      matchRunId = body.answerMatchRunId;
      const { answerMatchSuggestionId: _suggestionId, answerMatchRunId: _matcherRunId, ...stripped } = body;
      answerInput = stripped;
    }
    if (input && typeof input === "object" && !Array.isArray(input) &&
        (input as Record<string, unknown>).applyGlobally === true && !canApplyGlobally) {
      throw new BrowserWorkerQueueError(403, "Only managers and admins can save an answer for global reuse.");
    }
    const result = await approveAiTicketAnswer(params.id, context.user.id, answerInput);
    if (matchSuggestionId && result.approved === true && answerInput && typeof answerInput === "object" &&
        typeof (answerInput as Record<string, unknown>).runId === "string" && matchRunId) {
      const changed = await execute(
        `UPDATE ai_apply_agent_suggestions SET status='accepted',decided_by=$4,decided_at=now()
          WHERE id=$1 AND application_id=$2 AND run_id=$3::uuid
            AND automation_id='ai_apply_answer_matcher' AND status='proposed'`,
        [matchSuggestionId, params.id, matchRunId, context.user.id],
      );
      if (changed.rowCount !== 1) {
        const saved = await queryOne<{ status: string; decided_by: string | null }>(
          `SELECT status,decided_by FROM ai_apply_agent_suggestions
            WHERE id=$1 AND application_id=$2 AND run_id=$3::uuid
              AND automation_id='ai_apply_answer_matcher'`,
          [matchSuggestionId, params.id, matchRunId],
        );
        if (saved?.status !== "accepted" || saved.decided_by !== context.user.id) {
          throw new BrowserWorkerQueueError(409, "The answer was saved but the suggestion decision needs a refresh. Contact a manager if it remains pending.");
        }
      }
    }
    return NextResponse.json(result);
  });
}
