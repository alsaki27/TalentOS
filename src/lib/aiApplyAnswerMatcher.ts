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
