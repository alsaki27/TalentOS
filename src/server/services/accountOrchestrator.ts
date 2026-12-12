export type AccountOrchestratorState = "unknown" | "signup_pending" | "verification_pending" | "active" | "reset_pending" | "locked_out" | "blocked_human";
export type AccountOrchestratorEvent = "signup_started" | "verification_started" | "reset_started" | "verified" | "rejected" | "captcha" | "mfa" | "expired";

const allowed: Record<AccountOrchestratorEvent, Partial<Record<AccountOrchestratorState, AccountOrchestratorState>>> = {
  signup_started: { unknown: "signup_pending", blocked_human: "signup_pending" },
  verification_started: { signup_pending: "verification_pending", verification_pending: "verification_pending" },
  reset_started: { unknown: "reset_pending", active: "reset_pending", reset_pending: "reset_pending" },
  verified: { signup_pending: "active", verification_pending: "active", reset_pending: "active" },
  rejected: { reset_pending: "locked_out", verification_pending: "blocked_human", signup_pending: "blocked_human" },
  captcha: { unknown: "blocked_human", signup_pending: "blocked_human", verification_pending: "blocked_human", reset_pending: "blocked_human", active: "blocked_human" },
  mfa: { unknown: "blocked_human", signup_pending: "blocked_human", verification_pending: "blocked_human", reset_pending: "blocked_human", active: "blocked_human" },
  expired: { signup_pending: "blocked_human", verification_pending: "blocked_human", reset_pending: "blocked_human" },
};

/** Pure allowlisted state machine; an absent transition is never inferred as success. */
export function transitionAccountOrchestrator(state: AccountOrchestratorState, event: AccountOrchestratorEvent): AccountOrchestratorState | null {
  return allowed[event][state] ?? null;
}
