import { queryOne } from "@/server/db/neon";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The candidate's profile email for employer accounts: `account_email` first, then `email`, for ACTIVE
 * candidates only. Returns null when there is no valid address. Shared by account recovery and by
 * ticketless AE credential capture so both use the same address.
 */
export async function findApprovedLoginEmail(candidateId: string): Promise<string | null> {
  const row = await queryOne<{ email: string | null; account_email: string | null }>(
    `SELECT c.email,c.account_email FROM candidates c WHERE c.id=$1::uuid AND c.status='active'`, [candidateId]);
  const known = [row?.account_email, row?.email].filter((value): value is string => typeof value === "string")
    .map(value => value.trim().toLowerCase()).filter(value => EMAIL.test(value));
  return known[0] ?? null;
}
