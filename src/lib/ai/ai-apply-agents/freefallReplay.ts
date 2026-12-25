import { learnedRemedy, STUCK_REMEDIES, type StuckRemedy } from "./stuckStep";

export interface RecoveryRow {
  at: number | string; portal: string; reason: string; phase: string; control: string; board: string | null;
  remedy: string; source: string; result: string;
}
/** `rule` and `agent` are the share cleared, over the rows where the learned rule would have answered. */
export interface LearnedReplay { rows: number; answered: number; compared: number; rule: number; agent: number }

const MONTH = 30 * 24 * 60 * 60 * 1000;
const share = (rows: RecoveryRow[]) => rows.length ? rows.filter(row => row.result === "cleared").length / rows.length : 0;

export function replayLearnedRule(rows: Array<RecoveryRow & { at: number }>): LearnedReplay {
  const past = new Map<string, Array<RecoveryRow & { at: number }>>();
  const same: RecoveryRow[] = [], agent: RecoveryRow[] = [];
  let answered = 0;
  for (const row of rows) {
    const key = [row.portal, row.reason, row.phase, row.control].join("|");
    const earlier = (past.get(key) ?? []).filter(item => item.at > row.at - MONTH);
    const results = (items: RecoveryRow[]) => STUCK_REMEDIES.map(remedy => {
      const mine = items.filter(item => item.remedy === remedy);
      return { remedy, cleared: mine.filter(item => item.result === "cleared").length, decided: mine.length };
    }).filter(item => item.decided);
    // The choices offered at the time are not recorded; any recovery seen for this stop may be picked.
    const choices = [...new Set(earlier.map(item => item.remedy))] as StuckRemedy[];
    const picked = learnedRemedy(results(earlier), results(earlier.filter(item => !!row.board && item.board === row.board)), choices);
    if (picked) {
      answered++;
      // A different pick was never tried here, so nothing is known about how it would have gone.
      if (picked === row.remedy) same.push(row);
      if (row.source === "agent") agent.push(row);
    }
    past.set(key, [...earlier, row]);
  }
  return { rows: rows.length, answered, compared: agent.length ? same.length : 0, rule: share(same), agent: share(agent) };
}
