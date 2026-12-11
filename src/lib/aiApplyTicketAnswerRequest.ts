import type { ApplicationFactValueKind, ApplicationFactValue } from "@/lib/candidateApplicationFacts";

export type AiApplyTicketAnswerRequest = {
  question: string;
  valueType: ApplicationFactValueKind;
  answer: ApplicationFactValue;
  runId?: string;
  applyGlobally: boolean;
};

export function aiApplyTicketAnswerRequest(input: AiApplyTicketAnswerRequest, observedOptions: boolean) {
  if (observedOptions) {
    if (!input.runId) throw new Error("Current run is required for a portal option answer.");
    return { question: input.question, valueType: "option" as const, answer: input.answer,
      runId: input.runId, applyGlobally: input.applyGlobally };
  }
  const { runId: _runId, ...candidateAnswer } = input;
  return candidateAnswer;
}
