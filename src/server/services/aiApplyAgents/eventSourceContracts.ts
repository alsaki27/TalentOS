import { isSensitiveFactRequestQuestion } from "@/lib/ai/ai-apply-agents/factRequestWriter";

export interface SafeReviewField { label: string; displayedValue: string; }

export function workerFinalReviewPayload(result: { status: string; reason: string; manualReview?: boolean;
  reviewSnapshot?: SafeReviewField[] }): Record<string, unknown> {
  const finalReviewReady = result.status === "prepared" && result.reason === "final_review_ready" && result.manualReview === true;
  return { resultStatus: result.status, reasonCode: result.reason, manualReview: result.manualReview === true,
    finalReviewReady, reviewFieldCount: finalReviewReady ? result.reviewSnapshot?.length ?? 0 : 0 };
}

export function isVerifiedConfirmation(input: { category: string; confidence: number; matchedApplicationId: string | null;
  sameCandidateApplication: boolean }): boolean {
  return input.category === "application_confirmation" && Number.isFinite(input.confidence) && input.confidence >= 0.9 &&
    Boolean(input.matchedApplicationId) && input.sameCandidateApplication;
}

export function isCandidateQuestionRequest(input: { status: string; reason: string; questions: unknown; index: number }): boolean {
  return input.status === "needs_human" && ["missing_required_answers", "missing_verified_contact"].includes(input.reason) &&
    Array.isArray(input.questions) && input.questions.length > 0 && input.questions.length <= 20 &&
    Number.isSafeInteger(input.index) && input.index >= 0 && input.index < input.questions.length &&
    typeof input.questions[input.index] === "string" && Boolean((input.questions[input.index] as string).trim()) &&
    !isSensitiveCandidateQuestion(input.questions[input.index] as string);
}

export function isSensitiveCandidateQuestion(question: string): boolean {
  return isSensitiveFactRequestQuestion(question);
}

export function isBoundCandidateReply(input: { direction: string; candidateIdMatches: boolean; threadMatches: boolean;
  senderMatchesApprovedCandidate: boolean }): boolean {
  return input.direction === "inbound" && input.candidateIdMatches && input.threadMatches && input.senderMatchesApprovedCandidate;
}
