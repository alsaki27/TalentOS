// Would the learned rule have done at least as well as the model? Walks recorded
// recoveries in time order and asks the rule using only the rows before each one.
//   DATABASE_URL=... npx tsx scripts/replay-freefall-history.ts
// Exits with 1 when the rule would have done worse. Reads only.
import { replayLearnedRule, type RecoveryRow } from "../src/lib/ai/ai-apply-agents/freefallReplay";

async function main() {
  const { query } = await import("../src/server/db/neon");
  const rows = await query<RecoveryRow & { at: string }>(
    `SELECT created_at::text AS at, summary->>'portal' AS portal, summary->>'reason' AS reason, summary->>'phase' AS phase,
            summary->>'control' AS control, summary->>'board' AS board, summary->>'remedy' AS remedy,
            summary->>'source' AS source, summary->>'result' AS result
       FROM ai_apply_agent_runs
      WHERE automation_id='ai_apply_freefall' AND provider='deterministic'
        AND summary->>'result' IN ('cleared','same_stop','other_stop','unavailable')
      ORDER BY created_at, id`);
  const result = replayLearnedRule(rows.map(row => ({ ...row, at: Date.parse(row.at) })));
  console.log(JSON.stringify(result));
  if (result.compared && result.rule < result.agent) process.exitCode = 1;
}

main().catch(error => { console.error(error instanceof Error ? error.message : "Replay failed."); process.exitCode = 2; });
