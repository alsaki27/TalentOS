const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const ACCOUNT_REVIEW_STATES = [
  "access_verified", "challenge_required", "challenge_cleared",
  "recovery_requested", "recovery_completed", "access_unverified",
] as const;
export type AccountReviewState = typeof ACCOUNT_REVIEW_STATES[number];

export interface AccountTicketReviewInput {
  state: AccountReviewState;
  sourceObservationId: string;
  proofId: string | null;
  idempotencyKey: string;
}

export function parseAccountTicketReview(value: unknown): AccountTicketReviewInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid account review.");
  const body = value as Record<string, unknown>;
  const keys = new Set(["state", "sourceObservationId", "proofId", "idempotencyKey"]);
  if (Object.keys(body).some(key => !keys.has(key))) throw new Error("Unexpected account review field.");
  if (typeof body.state !== "string" || !ACCOUNT_REVIEW_STATES.includes(body.state as AccountReviewState))
    throw new Error("Invalid account review state.");
  if (typeof body.sourceObservationId !== "string" || !UUID.test(body.sourceObservationId) ||
      typeof body.idempotencyKey !== "string" || !UUID.test(body.idempotencyKey))
    throw new Error("Invalid account review identity.");
  const verified = ["access_verified", "challenge_cleared", "recovery_completed"].includes(body.state);
  if (verified !== (typeof body.proofId === "string" && UUID.test(body.proofId)))
    throw new Error("A verified outcome requires a valid same-ticket proof; other states must omit it.");
  return {
    state: body.state as AccountReviewState,
    sourceObservationId: body.sourceObservationId.toLowerCase(),
    proofId: verified ? (body.proofId as string).toLowerCase() : null,
    idempotencyKey: body.idempotencyKey.toLowerCase(),
  };
}
