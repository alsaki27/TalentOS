import { queryOne } from "@/server/db/neon";

/** True when the latest Freefall recovery on this ticket within `days` ended on the same stop. A later one that got
 * past it clears the mark. With a reason, only recoveries of that stop count. */
export async function freefallRecoveryFailed(applicationId: string, { reason = null, days }: { reason?: string | null; days: number }): Promise<boolean> {
  const row = await queryOne<{ failed: boolean }>(
    `SELECT summary->>'result'='same_stop' AS failed FROM ai_apply_agent_runs
      WHERE application_id=$1::uuid AND automation_id='ai_apply_freefall' AND provider='deterministic'
        AND summary->>'result' IN ('same_stop','other_stop','cleared') AND ($2::text IS NULL OR summary->>'reason'=$2)
        AND created_at>=now()-make_interval(days=>$3::int)
      ORDER BY created_at DESC,id DESC LIMIT 1`, [applicationId, reason, days]);
  return row?.failed === true;
}
