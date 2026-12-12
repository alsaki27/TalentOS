import { describe, expect, it } from "vitest";
import { isBoundCandidateReply, isCandidateQuestionRequest, isVerifiedConfirmation, workerFinalReviewPayload } from "@/server/services/aiApplyAgents/eventSourceContracts";

describe("trusted AI Apply event source contracts", () => {
  it("queues A8 only for manual final Review and reports field count without values", () => {
    const result = workerFinalReviewPayload({ status: "prepared", reason: "final_review_ready", manualReview: true,
      reviewSnapshot: [{ label: "Location", displayedValue: "Houston" }] });
    expect(result).toMatchObject({ finalReviewReady: true, reviewFieldCount: 1 });
    expect(JSON.stringify(result)).not.toContain("Houston");
    expect(workerFinalReviewPayload({ status: "prepared", reason: "final_review_ready", manualReview: false })).toMatchObject({ finalReviewReady: false });
  });

  it("queues receipt matching only after high-confidence confirmation bound to the same candidate", () => {
    expect(isVerifiedConfirmation({ category: "application_confirmation", confidence: 0.9,
      matchedApplicationId: "app", sameCandidateApplication: true })).toBe(true);
    expect(isVerifiedConfirmation({ category: "application_confirmation", confidence: 0.89,
      matchedApplicationId: "app", sameCandidateApplication: true })).toBe(false);
    expect(isVerifiedConfirmation({ category: "application_confirmation", confidence: 1,
      matchedApplicationId: "app", sameCandidateApplication: false })).toBe(false);
  });

  it("requires a selected missing question from the immutable worker result", () => {
    const base = { status: "needs_human", reason: "missing_required_answers", questions: ["What location?"], index: 0 };
    expect(isCandidateQuestionRequest(base)).toBe(true);
    expect(isCandidateQuestionRequest({ ...base, index: 1 })).toBe(false);
    expect(isCandidateQuestionRequest({ ...base, reason: "captcha_required" })).toBe(false);
  });

  it("requires inbound direction, matching candidate and exact bound Gmail thread", () => {
    expect(isBoundCandidateReply({ direction: "inbound", candidateIdMatches: true, threadMatches: true,
      senderMatchesApprovedCandidate: true })).toBe(true);
    expect(isBoundCandidateReply({ direction: "inbound", candidateIdMatches: true, threadMatches: false,
      senderMatchesApprovedCandidate: true })).toBe(false);
  });
});
