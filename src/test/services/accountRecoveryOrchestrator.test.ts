import { describe, expect, it } from "vitest";
import { transitionAccountOrchestrator } from "@/server/services/accountOrchestrator";
import { readEmployerEmailVerificationCode } from "@/server/services/emailCodeReader";

describe("employer account recovery state machine", () => {
  it("keeps reset pending until verified sign-in, then marks the account active", () => {
    expect(transitionAccountOrchestrator("unknown", "reset_started")).toBe("reset_pending");
    expect(transitionAccountOrchestrator("reset_pending", "verified")).toBe("active");
  });

  it("routes rejection, CAPTCHA, MFA, and expiry to a blocked state", () => {
    expect(transitionAccountOrchestrator("reset_pending", "rejected")).toBe("locked_out");
    expect(transitionAccountOrchestrator("reset_pending", "captcha")).toBe("blocked_human");
    expect(transitionAccountOrchestrator("verification_pending", "mfa")).toBe("blocked_human");
    expect(transitionAccountOrchestrator("verification_pending", "expired")).toBe("blocked_human");
    expect(transitionAccountOrchestrator("active", "expired")).toBeNull();
  });
});

describe("email verification code reader", () => {
  it("returns only one unambiguous labeled email code", () => {
    expect(readEmployerEmailVerificationCode("Verification code: 123456", "")).toEqual({ status: "ready", code: "123456" });
  });
  it("waits on no code and sends multiple codes for human resolution", () => {
    expect(readEmployerEmailVerificationCode("Welcome to your account", "")).toEqual({ status: "waiting" });
    expect(readEmployerEmailVerificationCode("Email code 123456; confirmation code 654321", "")).toEqual({ status: "needs_human" });
  });
});
