import type { ApplicationFactValue, ApplicationFactValueKind } from "@/lib/candidateApplicationFacts";

export interface AiApplyAnswerMatchSuggestion {
  question: string;
  answer: ApplicationFactValue;
  valueKind: ApplicationFactValueKind;
  sourceQuestion: string;
  sourceType: "candidate_fact" | "global_answer";
  confidence: number;
  /** ai_apply_agent_runs.id for the matcher proposal. */
  runId: string;
  /** Browser-worker queue request id whose questions were matched. */
  workerRunId: string;
  /** Index in the worker run's pending question list. */
  questionIndex: number;
  /** Candidate fact or global answer row referenced by the matcher payload. */
  sourceId: string;
  suggestionId: string;
}

/** Bind a reuse click to both its matcher proposal and current worker request. */
export function aiApplyAnswerMatcherRequest(input: {
  question: string;
  answer: ApplicationFactValue;
  valueKind: ApplicationFactValueKind;
  runId: string;
  workerRunId: string;
  questionIndex: number;
  sourceId: string;
  sourceType: "candidate_fact" | "global_answer";
  suggestionId: string;
}) {
  return {
    question: input.question,
    valueType: input.valueKind,
    answer: input.answer,
    runId: input.workerRunId,
    applyGlobally: false,
    answerMatchSuggestionId: input.suggestionId,
    answerMatchRunId: input.runId,
    answerMatchIndex: input.questionIndex,
    answerMatchSourceId: input.sourceId,
    answerMatchSourceType: input.sourceType,
  };
}

/** Resolve only the current ticket's materialized match for an accepted desk suggestion. */
export function findAiApplyAnswerMatchForSuggestion<T extends {
  application_id: string;
  answerMatches?: AiApplyAnswerMatchSuggestion[];
}>(tickets: readonly T[], applicationId: string, suggestionId: string): AiApplyAnswerMatchSuggestion | null {
  const matches = tickets.flatMap(ticket => (ticket.answerMatches ?? [])
    .filter(match => match.suggestionId === suggestionId)
    .map(match => ({ applicationId: ticket.application_id, match })));
  return matches.length === 1 && matches[0].applicationId === applicationId ? matches[0].match : null;
}
