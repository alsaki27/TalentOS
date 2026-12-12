import type { RunAiApplyAgentResult } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";
import { runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";
import {
  buildFactReplySystemPrompt,
  buildFactReplyUserText,
  containsSensitiveFactReplyContent,
  FACT_REPLY_RESPONSE_SCHEMA,
  guardFactReply,
  parseFactReply,
  stripQuotedReplyHistory,
  type FactReplyInput,
  type FactReplyOutput,
} from "@/lib/ai/ai-apply-agents/factReplyParser";

export async function runFactReplyParser(input: FactReplyInput, context: {
  candidateId?: string | null;
  applicationId?: string | null;
  userId?: string;
  requestId?: string | null;
  emailCommunicationId?: string | null;
  questionIndices?: number[];
} = {}): Promise<RunAiApplyAgentResult<FactReplyOutput>> {
  if (!input.threadMatchedBySystem) return { mode: "off", output: null, outcome: "skipped", rejected: "unmatched_thread" };
  if (!input.candidateMatchedBySystem) return { mode: "off", output: null, outcome: "skipped", rejected: "candidate_mismatch" };
  if (containsSensitiveFactReplyContent(input)) return { mode: "off", output: null, outcome: "skipped", rejected: "sensitive_content" };
  const safeInput: FactReplyInput = {
    threadMatchedBySystem: true,
    candidateMatchedBySystem: true,
    replyText: stripQuotedReplyHistory(input.replyText),
    questions: input.questions.slice(0, 20).map((question) => ({
      questionKey: question.questionKey.slice(0, 120),
      valueKind: question.valueKind,
      displayQuestion: question.displayQuestion.slice(0, 400),
      ...(question.options ? { options: question.options.slice(0, 20).map((option) => option.slice(0, 240)) } : {}),
    })),
  };
  return runAiApplyAgent<FactReplyInput, FactReplyOutput>({
    automationId: "ai_apply_fact_reply_parser",
    promptVersion: "fact-reply-v1",
    input: safeInput,
    candidateId: context.candidateId,
    context: { applicationId: context.applicationId ?? undefined, userId: context.userId },
    system: buildFactReplySystemPrompt(),
    buildUserText: buildFactReplyUserText,
    responseSchema: FACT_REPLY_RESPONSE_SCHEMA,
    parse: parseFactReply,
    guard: guardFactReply,
    summarize: (output) => ({ answerCount: output.answers.length, unansweredCount: output.unanswered.length,
      optionAnswerCount: output.answers.filter((answer) => answer.valueKind === "option").length }),
    confidence: (output) => output.answers.length ? Math.min(...output.answers.map((answer) => answer.confidence)) : 0,
    suggestionKind: "candidate_email_answer",
    suggestionPayload: (output) => ({
      label: "From candidate email",
      answers: output.answers.map((answer) => ({ ...answer })),
      unanswered: output.unanswered,
      sourceRequestId: context.requestId ?? null,
      sourceEmailCommunicationId: context.emailCommunicationId ?? null,
      questionIndices: [...new Set(context.questionIndices ?? [])].filter(index => Number.isSafeInteger(index) && index >= 0).slice(0, 20),
    }),
    suggestionSource: { requestId: context.requestId, emailCommunicationId: context.emailCommunicationId,
      questionIndex: context.questionIndices?.length === 1 ? context.questionIndices[0] : null },
    evidence: (output) => ({ quotes: output.answers.map(({ questionKey, quote }) => ({ questionKey, quote })) }),
    // Actual fact approval must be wired through approveAiTicketAnswer after the
    // A4 thread binding is integrated. This core module never auto-approves.
    autoAllowed: false,
    maxTokens: 1200,
    timeoutMs: 30000,
  });
}
