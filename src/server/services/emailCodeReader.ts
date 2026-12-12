import { extractEmailVerificationCodeCandidates } from "@/server/services/accountRecoveryEmailContent";

export type EmailCodeReadResult = { status: "ready"; code: string } | { status: "waiting" } | { status: "needs_human" };

/** Deterministic reader: a single labeled email code is usable; ambiguity goes to an AE. */
export function readEmployerEmailVerificationCode(text: string, html: string): EmailCodeReadResult {
  const candidates = extractEmailVerificationCodeCandidates(text, html);
  if (candidates.length === 1) return { status: "ready", code: candidates[0] };
  return candidates.length ? { status: "needs_human" } : { status: "waiting" };
}
