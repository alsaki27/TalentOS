import { execute, query, queryOne } from "@/server/db/neon";
import { knownVersion, PROMPT_LINES } from "@/lib/ai/ai-apply-agents/promptVersions";

export const SHADOW_RUNS_NEEDED = 100;
const ROLLBACK_DECISIONS = 30, ROLLBACK_DROP = 0.10, KEEPS_ACCEPTED = 0.9;

export interface PromptChoice { live: string | null; challenger: string | null; previous: string | null; liveSince: string | null }

/** Null when the columns are missing, so an unapplied migration leaves every agent on the code's version. */
export async function getPromptChoice(id: string): Promise<PromptChoice | null> {
  try {
    return await queryOne<PromptChoice>(
      `SELECT live_prompt_version AS live, challenger_prompt_version AS challenger,
              previous_prompt_version AS previous, live_prompt_since AS "liveSince"
         FROM ai_apply_agent_settings WHERE automation_id=$1`, [id]);
  } catch {
    return null;
  }
}

const lineOf = (id: string) => {
  const line = PROMPT_LINES[id];
  if (!line) throw new Error("This agent has only one prompt version.");
  return line;
};
const liveOf = (id: string, choice: PromptChoice | null) => knownVersion(id, choice?.live) ? choice.live! : lineOf(id).code;

export async function setChallenger(id: string, version: string | null, by: string): Promise<void> {
  const choice = await getPromptChoice(id);
  if (version !== null && (!knownVersion(id, version) || version === liveOf(id, choice))) {
    throw new Error("Choose a version of this agent other than the live one.");
  }
  lineOf(id);
  await execute(`UPDATE ai_apply_agent_settings SET challenger_prompt_version=$2, updated_by=$3, updated_at=now()
                  WHERE automation_id=$1`, [id, version, by]);
}

export interface PromotionGate {
  challenger: string | null; replayPassed: boolean; shadowRuns: number; decided: number;
  liveAgreed: number; challengerAgreed: number; keptAccepted: number; liveRejected: number; challengerRejected: number;
  /** Why the version cannot be promoted yet. Empty when it can. */
  missing: string[];
}

export async function promotionGate(id: string): Promise<PromotionGate> {
  const choice = await getPromptChoice(id);
  const challenger = knownVersion(id, choice?.challenger) ? choice.challenger! : null;
  const replayPassed = !!lineOf(id).others.find(o => o.version === challenger)?.replayPassed
    || challenger === lineOf(id).code;
  // Each shadow run is paired with the live run that saw the same input. The
  // challenger is taken to agree with a person when it gave the live answer
  // they accepted, or a different one from an answer they rejected or edited.
  // A different answer is not known to be right, so it must also keep nearly all
  // of the answers people accepted.
  const row = challenger ? await queryOne<Omit<PromotionGate, "challenger" | "replayPassed" | "missing">>(
    `WITH pairs AS (
       SELECT c.outcome AS challenger_outcome, l.outcome AS live_outcome, (c.summary->>'same')='true' AS same,
              (SELECT bool_or(s.status IN ('accepted','auto_applied')) FROM ai_apply_agent_suggestions s
                WHERE s.run_id=l.id AND s.status IN ('accepted','auto_applied','edited','rejected')) AS accepted
         FROM ai_apply_agent_runs c
         JOIN ai_apply_agent_runs l ON l.id=(c.summary->>'challengerOf')::uuid
        WHERE c.automation_id=$1 AND c.prompt_version=$2 AND c.summary ? 'challengerOf' AND c.outcome<>'route_error'
     )
     SELECT count(*)::int AS "shadowRuns",
            count(*) FILTER (WHERE accepted IS NOT NULL)::int AS decided,
            count(*) FILTER (WHERE accepted)::int AS "liveAgreed",
            count(*) FILTER (WHERE (accepted AND same) OR (NOT accepted AND NOT same))::int AS "challengerAgreed",
            count(*) FILTER (WHERE accepted AND same)::int AS "keptAccepted",
            count(*) FILTER (WHERE live_outcome='guard_rejected')::int AS "liveRejected",
            count(*) FILTER (WHERE challenger_outcome='guard_rejected')::int AS "challengerRejected"
       FROM pairs`, [id, challenger]) : null;
  const counts = row ?? { shadowRuns: 0, decided: 0, liveAgreed: 0, challengerAgreed: 0, keptAccepted: 0, liveRejected: 0, challengerRejected: 0 };
  const missing: string[] = [];
  if (!challenger) missing.push("No challenger is set.");
  else {
    if (!replayPassed) missing.push("The replay has not passed for this version.");
    if (counts.shadowRuns < SHADOW_RUNS_NEEDED) missing.push(`${counts.shadowRuns} of ${SHADOW_RUNS_NEEDED} shadow runs.`);
    if (!counts.decided) missing.push("No decision by a person to compare with yet.");
    else if (counts.challengerAgreed < counts.liveAgreed) missing.push("It agreed with people less often than the live version.");
    else if (counts.keptAccepted < counts.liveAgreed * KEEPS_ACCEPTED) missing.push("It changed too many answers that people accepted.");
    if (counts.challengerRejected > counts.liveRejected) missing.push("The guards rejected it more often than the live version.");
  }
  return { challenger, replayPassed, ...counts, missing };
}

export async function promotePrompt(id: string, by: string): Promise<void> {
  const gate = await promotionGate(id);
  if (gate.missing.length) throw new Error(gate.missing.join(" "));
  const live = liveOf(id, await getPromptChoice(id));
  const result = await execute(
    `UPDATE ai_apply_agent_settings SET previous_prompt_version=$3, live_prompt_version=$2,
            challenger_prompt_version=NULL, live_prompt_since=now(), updated_by=$4, updated_at=now()
      WHERE automation_id=$1 AND challenger_prompt_version=$2`, [id, gate.challenger, live, by]);
  if (result.rowCount !== 1) throw new Error("The challenger changed. Reload and try again.");
}

/** Back to the version that was live before. One step only: the restored version has no predecessor. */
export async function rollBackPrompt(id: string, by: string | null): Promise<string> {
  const previous = (await getPromptChoice(id))?.previous;
  if (!knownVersion(id, previous)) throw new Error("There is no earlier version to restore.");
  const result = await execute(
    `UPDATE ai_apply_agent_settings SET live_prompt_version=$2, previous_prompt_version=NULL,
            live_prompt_since=now(), updated_by=$3, updated_at=now()
      WHERE automation_id=$1 AND previous_prompt_version=$2`, [id, previous, by]);
  if (result.rowCount !== 1) throw new Error("The settings changed. Reload and try again.");
  return previous;
}

/**
 * Daily. Restores the previous version when the live one was accepted more than
 * ten points less often over three days than the previous one over its last 14.
 */
export async function autoRollBackPrompts(): Promise<{ checked: number; rolledBack: string[] }> {
  const rolledBack: string[] = [];
  let checked = 0;
  for (const id of Object.keys(PROMPT_LINES)) {
    const choice = await getPromptChoice(id);
    if (!knownVersion(id, choice?.previous) || !choice.liveSince) continue;
    checked++;
    const rows = await query<{ version: string; accepted: number; decided: number }>(
      `SELECT r.prompt_version AS version,
              count(*) FILTER (WHERE s.status IN ('accepted','auto_applied'))::int AS accepted, count(*)::int AS decided
         FROM ai_apply_agent_suggestions s JOIN ai_apply_agent_runs r ON r.id=s.run_id
        WHERE r.automation_id=$1 AND s.status IN ('accepted','auto_applied','edited','rejected')
          AND ((r.prompt_version=$2 AND r.created_at >= greatest($4::timestamptz, now() - interval '3 days'))
            OR (r.prompt_version=$3 AND r.created_at < $4::timestamptz AND r.created_at >= $4::timestamptz - interval '14 days'))
        GROUP BY 1`, [id, liveOf(id, choice), choice.previous, choice.liveSince]);
    const live = rows.find(r => r.version === liveOf(id, choice)), before = rows.find(r => r.version === choice.previous);
    if (!live || !before || live.decided < ROLLBACK_DECISIONS || before.decided < ROLLBACK_DECISIONS) continue;
    if (before.accepted / before.decided - live.accepted / live.decided > ROLLBACK_DROP) {
      await rollBackPrompt(id, null);
      rolledBack.push(id);
    }
  }
  return { checked, rolledBack };
}

export async function listPromptVersions() {
  return Promise.all(Object.entries(PROMPT_LINES).map(async ([automationId, line]) => {
    const choice = await getPromptChoice(automationId);
    return {
      automationId, available: choice !== null,
      live: liveOf(automationId, choice), previous: choice?.previous ?? null,
      versions: [line.code, ...line.others.map(o => o.version)],
      gate: await promotionGate(automationId),
    };
  }));
}
export type PromptVersionState = Awaited<ReturnType<typeof listPromptVersions>>[number];
