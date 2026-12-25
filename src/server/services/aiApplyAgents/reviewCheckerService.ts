import {
  buildReviewCheckerSystemPrompt,
  buildReviewCheckerUserText,
  guardReviewChecker,
  parseReviewCheckerOutput,
  REVIEW_CHECKER_RESPONSE_SCHEMA,
  type ReviewCheckerInput,
  type ReviewCheckerOutput,
} from "@/lib/ai/ai-apply-agents/reviewChecker";
import { runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";

export function runAiApplyReviewChecker(input: ReviewCheckerInput, context: {
  applicationId?: string | null;
  candidateId?: string | null;
  userId?: string;
} = {}) {
  return runAiApplyAgent<ReviewCheckerInput, ReviewCheckerOutput>({
    automationId: "ai_apply_review_checker",
    promptVersion: "review-checker-v4",
    input,
    candidateId: context.candidateId,
    system: buildReviewCheckerSystemPrompt(),
    buildUserText: buildReviewCheckerUserText,
    responseSchema: REVIEW_CHECKER_RESPONSE_SCHEMA,
    parse: parseReviewCheckerOutput,
    guard: guardReviewChecker,
    summarize: (output) => ({
      checkCount: output.checks.length,
      flaggedCount: output.checks.filter((check) => check.status !== "ok").length,
      overall: output.overall,
    }),
    confidence: () => null,
    suggestionKind: "review_checklist",
    suggestionPayload: (output) => ({
      checks: output.checks.map(({ itemKey, displayedLabel, status, note }) => ({ itemKey, displayedLabel, status, note })),
      overall: output.overall,
    }),
    autoAllowed: false,
    // Long checklists repeat one opaque ID and displayed label per fact.
    maxTokens: Math.min(6400, Math.max(1400, (input.approvedPacket.approvedFacts.length + 3) * 85)),
    timeoutMs: 30000,
    context: { applicationId: context.applicationId ?? undefined, userId: context.userId },
  });
}
