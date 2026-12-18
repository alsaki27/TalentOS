import { queryOne } from "@/server/db/neon";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Return the active candidate's approved portal-login email, if one is available. */
export async function approvedLoginEmail(candidateId: string): Promise<string | null> {
  const row = await queryOne<{ email: string | null; account_email: string | null }>(
    `SELECT c.email,c.account_email FROM candidates c WHERE c.id=$1::uuid AND c.status='active'`, [candidateId]);
  const known = [row?.account_email, row?.email].filter((value): value is string => typeof value === "string")
    .map(value => value.trim()).filter(value => EMAIL.test(value));
  return known[0] ?? null;
}

/** Recovery and ticketless records use canonical lowercase. Worker facts preserve profile casing. */
export async function findApprovedLoginEmail(candidateId: string): Promise<string | null> {
  return (await approvedLoginEmail(candidateId))?.toLowerCase() ?? null;
}
