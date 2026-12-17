import { queryOne } from "@/server/db/neon";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Return the active candidate's approved portal-login email, if one is available. */
export async function approvedLoginEmail(candidateId: string): Promise<string | null> {
  const row = await queryOne<{ email: string | null; account_email: string | null }>(
    `SELECT c.email,c.account_email FROM candidates c WHERE c.id=$1::uuid AND c.status='active'`, [candidateId]);
  const known = [row?.account_email, row?.email].filter((value): value is string => typeof value === "string")
    .map(value => value.trim().toLowerCase()).filter(value => EMAIL.test(value));
  return known[0] ?? null;
}
