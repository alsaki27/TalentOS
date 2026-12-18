import { runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";
import {
  buildFactRequestSystemPrompt,
  buildFactRequestUserText,
  FACT_REQUEST_RESPONSE_SCHEMA,
  guardFactRequestDraft,
  isSensitiveFactRequestQuestion,
  parseFactRequestDraft,
  type FactRequestInput,
  type FactRequestOutput,
} from "@/lib/ai/ai-apply-agents/factRequestWriter";

export function runFactRequestWriter(input: FactRequestInput, context: {
  candidateId?: string | null;
  applicationId?: string | null;
  userId?: string;
  requestId?: string | null;
  questionIndex?: number | null;
} = {}) {
  if (!isSafeCandidateName(input.candidateFirstName) || !isSafeAgencyName(input.agencySenderName)) {
    throw new Error("Candidate first name or agency sender name is invalid.");
  }
  if (input.questions.some((question) => isSensitiveFactRequestQuestion(question.displayQuestion))) {
    throw new Error("sensitive_question_not_emailed");
  }
  const safeInput: FactRequestInput = {
    candidateFirstName: input.candidateFirstName.slice(0, 80),
    agencySenderName: input.agencySenderName.slice(0, 100),
    questions: input.questions.slice(0, 10).map((question) => ({
      questionKey: question.questionKey.slice(0, 120),
      displayQuestion: question.displayQuestion.slice(0, 500),
      ...(question.options ? { options: question.options.slice(0, 20).map((option) => option.slice(0, 240)) } : {}),
    })),
  };
  return runAiApplyAgent<FactRequestInput, FactRequestOutput>({
    automationId: "ai_apply_fact_request_writer",
    promptVersion: "fact-request-v1",
    input: safeInput,
    candidateId: context.candidateId,
    context: { applicationId: context.applicationId ?? undefined, userId: context.userId },
    system: buildFactRequestSystemPrompt(),
    buildUserText: buildFactRequestUserText,
    responseSchema: FACT_REQUEST_RESPONSE_SCHEMA,
    parse: parseFactRequestDraft,
    guard: guardFactRequestDraft,
    summarize: (output) => ({ questionCount: output.questions.length }),
    suggestionKind: "candidate_fact_request",
    suggestionPayload: (output) => ({ subject: output.subject, bodyText: output.bodyText, questions: output.questions }),
    suggestionSource: { requestId: context.requestId, questionIndex: context.questionIndex },
    autoAllowed: false,
    maxTokens: 1000,
    timeoutMs: 30000,
  });
}

function isSafeCandidateName(value: unknown): value is string {
  return typeof value === "string" && value.length <= 80 &&
    /^[\p{L}][\p{L}'’-]*(?: [\p{L}][\p{L}'’-]*){0,2}$/u.test(value.trim());
}

function isSafeAgencyName(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 100 &&
    /^[\p{L}\p{N} .,'’&-]+$/u.test(value);
}
