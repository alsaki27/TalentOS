import { queryOne } from "@/server/db/neon";

/** True when, in the last 14 days, a Freefall recovery ran on this ticket and the form stopped in the same place again.
 * With a reason, only a failed recovery of that stop counts. */
export async function freefallRecoveryFailed(applicationId: string, reason: string | null = null): Promise<boolean> {
  const row = await queryOne<{ failed: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM ai_apply_agent_runs
       WHERE application_id=$1::uuid AND automation_id='ai_apply_freefall' AND provider='deterministic'
         AND summary->>'result'='same_stop' AND ($2::text IS NULL OR summary->>'reason'=$2)
         AND created_at>=now()-interval '14 days') AS failed`, [applicationId, reason]);
  return row?.failed === true;
}
