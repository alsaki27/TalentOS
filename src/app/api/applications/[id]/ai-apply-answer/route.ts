import { NextResponse } from "next/server";
import { matchedDuration } from "@/lib/ai/ai-apply-agents/experienceDuration";
import { APPLICATION_WORKER_ROLES, DESTRUCTIVE_MANAGER_ROLES, hasRole, requireCurrentUser, type UserProfile } from "@/lib/auth";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { formatApplicationFactValue, isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { exactReportedOption } from "@/lib/applicationQuestionChoices";
import { assertQueueOperatorOrigin, queueResponse } from "@/app/api/browser-worker/v3/_http";
import { execute, queryOne } from "@/server/db/neon";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { approveAiTicketAnswer, getAiTicketQuestions } from "@/server/services/aiApplyTicketAnswers";
import { getCurrentApprovedAnswerMatcherSource } from "@/server/services/candidateApplicationFactsService";

export const dynamic = "force-dynamic";
type Params = { params: { id: string } };
type MatcherPayloadEntry = { index: number; sourceType: "candidate_fact" | "global_answer"; sourceId: string; confidence: number; conversion?: string };

function readMatcherPayloadEntry(payload: unknown, index: number): MatcherPayloadEntry | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const matches = (payload as Record<string, unknown>).matches;
  if (!Array.isArray(matches) || matches.length > 20) return null;
  const entries: MatcherPayloadEntry[] = [];
  for (const encoded of matches) {
    if (typeof encoded !== "string") continue;
    const [indexText, factId, globalAnswerId, sameMeaning, confidenceText, conversion, extra] = encoded.split("|");
    if (extra !== undefined) continue;
    if (!/^(0|[1-9]\d*)$/.test(indexText ?? "")) continue;
    const matchIndex = Number(indexText);
    const confidence = Number(confidenceText);
    if (!Number.isInteger(matchIndex) || matchIndex < 0 || matchIndex > 19 || sameMeaning !== "1" ||
        !Number.isFinite(confidence) || confidence < 0.92 || Boolean(factId) === Boolean(globalAnswerId)) continue;
    const sourceType = factId ? "candidate_fact" : "global_answer";
    const sourceId = factId || globalAnswerId;
    if (!isApplicationFactUuid(sourceId)) continue;
    entries.push({ index: matchIndex, sourceType, sourceId, confidence, conversion });
  }
  const selected = entries.filter(entry => entry.index === index);
  return selected.length === 1 ? selected[0] : null;
}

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
    return NextResponse.json({ ...await getAiTicketQuestions(params.id, canApplyGlobally ? undefined : context.user.id), canApplyGlobally });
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
    let matchIndex: number | null = null;
    let matchSourceType: "candidate_fact" | "global_answer" | null = null;
    let matchSourceId: string | null = null;
    let matchPayload: unknown = null;
    if (input && typeof input === "object" && !Array.isArray(input) &&
        Object.prototype.hasOwnProperty.call(input, "answerMatchSuggestionId")) {
      const body = input as Record<string, unknown>;
      if (body.applyGlobally === true) throw new BrowserWorkerQueueError(400, "A matched answer can only be saved for this candidate.");
      if (!isApplicationFactUuid(body.answerMatchSuggestionId) || !isApplicationFactUuid(body.answerMatchRunId) ||
          !isApplicationFactUuid(body.runId) || !Number.isInteger(body.answerMatchIndex) ||
          (body.answerMatchIndex as number) < 0 || (body.answerMatchIndex as number) > 19 ||
          !isApplicationFactUuid(body.answerMatchSourceId) ||
          (body.answerMatchSourceType !== "candidate_fact" && body.answerMatchSourceType !== "global_answer")) {
        throw new BrowserWorkerQueueError(400, "The answer match is not bound to valid matcher and worker runs.");
      }
      const currentSuggestion = await queryOne<{ id: string; status: string; payload: unknown }>(
        `SELECT s.id,s.status,s.payload FROM ai_apply_agent_suggestions s
          JOIN applications a ON a.id=s.application_id AND a.candidate_id=s.candidate_id
          WHERE s.id=$1 AND s.application_id=$2
            AND s.run_id=$3::uuid
            AND s.automation_id='ai_apply_answer_matcher'`,
        [body.answerMatchSuggestionId, params.id, body.answerMatchRunId],
      );
      if (!currentSuggestion) throw new BrowserWorkerQueueError(409, "This answer suggestion is no longer available. Refresh the ticket.");
      const existingDecision = await queryOne<{ decided_by: string }>(
        `SELECT decided_by::text AS decided_by FROM ai_apply_answer_match_decisions
          WHERE suggestion_id=$1 AND match_index=$2`,
        [body.answerMatchSuggestionId, body.answerMatchIndex],
      );
      if (existingDecision?.decided_by === context.user.id) {
        return NextResponse.json({ approved: true, idempotent: true });
      }
      if (existingDecision || currentSuggestion.status !== "proposed") {
        throw new BrowserWorkerQueueError(409, "This answer suggestion is no longer available. Refresh the ticket.");
      }
      const workerQuestions = await getAiTicketQuestions(params.id, canApplyGlobally ? undefined : context.user.id);
      if (workerQuestions.runId !== body.runId || !workerQuestions.candidateId ||
          workerQuestions.questions[body.answerMatchIndex as number] !== body.question) {
        throw new BrowserWorkerQueueError(409, "This answer suggestion does not match the current worker question. Refresh the ticket.");
      }
      const payloadEntry = readMatcherPayloadEntry(currentSuggestion.payload, body.answerMatchIndex as number);
      if (!payloadEntry || payloadEntry.sourceId !== body.answerMatchSourceId || payloadEntry.sourceType !== body.answerMatchSourceType) {
        throw new BrowserWorkerQueueError(409, "This answer suggestion does not match its stored proposal. Refresh the ticket.");
      }
      const application = await queryOne<{ job_id: string }>(`SELECT job_id FROM applications WHERE id=$1`, [params.id]);
      if (!application) throw new BrowserWorkerQueueError(404, "Application ticket was not found.");
      const source = await getCurrentApprovedAnswerMatcherSource(workerQuestions.candidateId, application.job_id,
        payloadEntry.sourceType, payloadEntry.sourceId);
      if (!source || source.value === null) throw new BrowserWorkerQueueError(409, "The referenced approved answer is no longer available. Refresh the ticket.");
      const choiceReport = workerQuestions.missingQuestionChoices?.find(item => item.question === body.question);
      let answer = source.value;
      let valueType = source.valueKind;
      const duration = matchedDuration(body.question as string, source, [source]);
      if (duration === null || (duration && payloadEntry.sourceType !== "candidate_fact") ||
          payloadEntry.conversion !== (duration ? `convert:${duration.convertedUnit}:${source.revision}` : undefined)) {
        throw new BrowserWorkerQueueError(409, "The verified duration or its scope changed. Refresh the ticket.");
      }
      if (duration) {
        answer = duration.convertedValue;
        valueType = Number.isInteger(answer) ? "integer" : "decimal";
      }
      if (choiceReport) {
        const exact = exactReportedOption(choiceReport, formatApplicationFactValue(answer));
        if (!exact) throw new BrowserWorkerQueueError(409, "The approved answer no longer matches this portal’s choices. Refresh the ticket.");
        answer = exact;
        valueType = "option";
      }
      if (body.valueType !== valueType || body.answer !== answer) {
        throw new BrowserWorkerQueueError(409, "The submitted answer differs from the approved matcher proposal.");
      }
      matchSuggestionId = body.answerMatchSuggestionId;
      matchRunId = body.answerMatchRunId;
      matchIndex = body.answerMatchIndex as number;
      matchSourceType = payloadEntry.sourceType;
      matchSourceId = payloadEntry.sourceId;
      matchPayload = currentSuggestion.payload;
      answerInput = { question: body.question, valueType, answer, runId: body.runId, applyGlobally: false };
    }
    if (input && typeof input === "object" && !Array.isArray(input) &&
        (input as Record<string, unknown>).applyGlobally === true && !canApplyGlobally) {
      throw new BrowserWorkerQueueError(403, "Only managers and admins can save an answer for global reuse.");
    }
    let result: Awaited<ReturnType<typeof approveAiTicketAnswer>>;
    try {
      result = await approveAiTicketAnswer(params.id, context.user.id, answerInput,
        matchSuggestionId && matchIndex !== null && matchSourceType && matchSourceId
          ? { suggestionId: matchSuggestionId, matchIndex, sourceType: matchSourceType, sourceId: matchSourceId }
          : undefined, undefined, !canApplyGlobally);
    } catch (error) {
      if (matchSuggestionId && matchIndex !== null) {
        const savedDecision = await queryOne<{ decided_by: string }>(
          `SELECT decided_by::text AS decided_by FROM ai_apply_answer_match_decisions
            WHERE suggestion_id=$1 AND match_index=$2`, [matchSuggestionId, matchIndex]);
        if (savedDecision?.decided_by === context.user.id) {
          return NextResponse.json({ approved: true, idempotent: true });
        }
      }
      throw error;
    }
    if (matchSuggestionId && matchIndex !== null && matchRunId) {
      const parsed = matchPayload && typeof matchPayload === "object" && !Array.isArray(matchPayload)
        ? (matchPayload as Record<string, unknown>).matches : null;
      const totalEligible = Array.isArray(parsed) ? parsed.filter(encoded => {
        if (typeof encoded !== "string") return false;
        const [indexText, factId, globalId, sameMeaning, confidenceText] = encoded.split("|");
        return /^(0|[1-9]\d*)$/.test(indexText ?? "") && sameMeaning === "1" && Number(confidenceText) >= 0.92 &&
          Boolean(factId) !== Boolean(globalId) && isApplicationFactUuid(factId || globalId);
      }).length : 0;
      const accepted = await queryOne<{ count: number }>(
        `SELECT count(*)::int AS count FROM ai_apply_answer_match_decisions WHERE suggestion_id=$1`, [matchSuggestionId]);
      if (totalEligible > 0 && Number(accepted?.count ?? 0) >= totalEligible) {
        await execute(
          `UPDATE ai_apply_agent_suggestions SET status='accepted',decided_by=$4,decided_at=now()
            WHERE id=$1 AND application_id=$2 AND run_id=$3::uuid AND automation_id='ai_apply_answer_matcher' AND status='proposed'`,
          [matchSuggestionId, params.id, matchRunId, context.user.id],
        );
      }
    }
    return NextResponse.json(result);
  });
}
