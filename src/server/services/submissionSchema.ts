import { queryOne } from "@/server/db/neon";

// Migration 185 adds record dismissal. Until it is applied, the review screen keeps working
// (nothing is treated as removed) and removing an entry is refused instead of failing.
let ready = false, checkedAt = 0;
const RECHECK_MS = 15_000;

export class DismissalMigrationMissing extends Error {
  constructor() { super("Submission record removal needs database migration 185."); }
}

export async function dismissalColumnsReady(): Promise<boolean> {
  if (ready) return true;
  if (Date.now() - checkedAt < RECHECK_MS) return false;
  const found = await queryOne<{ ok: boolean }>(
    `SELECT true AS ok FROM pg_attribute WHERE attrelid = to_regclass('candidate_submission_records')
       AND attname IN ('dismissed_at','dismissed_by') AND NOT attisdropped HAVING count(*) = 2`);
  checkedAt = Date.now();
  ready = !!found;
  return ready;
}

export function resetDismissalCheckForTests() { ready = false; checkedAt = 0; }
