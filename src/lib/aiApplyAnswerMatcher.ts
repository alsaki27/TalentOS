import type { ApplicationFactValue, ApplicationFactValueKind } from "@/lib/candidateApplicationFacts";

export interface AiApplyAnswerMatchSuggestion {
  question: string;
  answer: ApplicationFactValue;
  valueKind: ApplicationFactValueKind;
  sourceQuestion: string;
  sourceType: "candidate_fact" | "global_answer";
  confidence: number;
  runId: string;
  suggestionId: string;
}

/** Bind a one-click reuse action to the current run and keep it candidate-scoped. */
export function aiApplyAnswerMatcherRequest(input: {
  question: string;
  answer: ApplicationFactValue;
  valueKind: ApplicationFactValueKind;
  runId: string;
  suggestionId: string;
}) {
  return {
    question: input.question,
    valueType: input.valueKind,
    answer: input.answer,
    runId: input.runId,
    applyGlobally: false,
    answerMatchSuggestionId: input.suggestionId,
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
