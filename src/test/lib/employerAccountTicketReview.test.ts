import { describe, expect, it } from "vitest";
import { parseAccountTicketReview } from "@/lib/employerAccountTicketReview";

const sourceObservationId = "9aab1bc1-414f-4d0c-805f-7f6f7c301771";
const proofId = "0aab1bc1-414f-4d0c-805f-7f6f7c301772";
const idempotencyKey = "1aab1bc1-414f-4d0c-805f-7f6f7c301773";

describe("account ticket review input", () => {
  it("requires a proof for every verified outcome", () => {
    for (const state of ["access_verified", "challenge_cleared", "recovery_completed"]) {
      expect(() => parseAccountTicketReview({ state, sourceObservationId, idempotencyKey })).toThrow(/proof/);
      expect(parseAccountTicketReview({ state, sourceObservationId, proofId, idempotencyKey }).proofId).toBe(proofId);
    }
  });
  it("keeps challenge and recovery observations unverified", () => {
    for (const state of ["challenge_required", "recovery_requested", "access_unverified"]) {
      expect(parseAccountTicketReview({ state, sourceObservationId, idempotencyKey }).proofId).toBeNull();
      expect(() => parseAccountTicketReview({ state, sourceObservationId, proofId, idempotencyKey })).toThrow(/proof/);
    }
  });
  it("rejects credential, OTP, URL, and free-text fields", () => {
    for (const field of ["password", "otp", "resetUrl", "notes", "loginEmail"]) {
      expect(() => parseAccountTicketReview({ state: "access_verified", sourceObservationId, proofId,
        idempotencyKey, [field]: "secret" })).toThrow(/Unexpected/);
    }
  });
});
