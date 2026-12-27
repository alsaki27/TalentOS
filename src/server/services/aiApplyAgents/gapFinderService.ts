import { query } from "@/server/db/neon";
import { runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";
import {
  buildGapFinderUserText, GAP_FINDER_SYSTEM, gapFinderSchema, guardGapFinder, parseGapFinder,
  type GapInput, type GapOutput,
} from "@/lib/ai/ai-apply-agents/gapFinder";
import { getAiApplyAgentSetting } from "./aiApplyAgentSettings";
import { recordAiApplyAgentSuggestion } from "./aiApplySuggestions";

export const GAP_FINDER_ID = "ai_apply_gap_finder";
const promptVersion = "gap-finder-v1";
const MAX_GROUPS = 10;
/** Classes that ask an engineer for nothing. */
const NO_BRIEF = new Set(["recovered", "not_actionable"]);

interface Group {
  portal: string; reason: string; phase: string; control: string; line: number; file: string | null;
  tickets: number; candidates: number; boards: number; workers: string[];
}

/** Stops that need an answer, a sign-in or a person, not a code change. They are also the most common, so they would fill the list. */
const FOR_PEOPLE = ["missing_required_answers", "missing_verified_contact", "invalid_approved_answer", "approved_answers_changed",
  "captcha_required", "employer_sign_in_required", "references_required", "resume_unavailable", "final_review_ready", "cancelled"];

/** Older workers name no file: their line is in ats-preparation.cjs. */
export const gapKey = (group: Pick<Group, "portal" | "reason" | "phase" | "control" | "line"> & { file?: string | null }) =>
  [group.portal, group.reason, group.phase, group.control, group.file ? `${group.file}:${group.line}` : group.line].join("|");

/** The brief is written by code, so nothing the model says reaches an engineer as fact. */
export function gapBrief(input: GapInput, kind: string, file?: string | null): string {
  const tried = input.recoveries.length
    ? input.recoveries.map(row => `${row.remedy} cleared ${row.cleared} of ${row.cleared + row.failed}`).join("; ") : "none";
  return [
    `${kind.replace(/_/g, " ")}: ${input.reason} on ${input.portal}, ${input.control} control, while ${input.phase.replace(/_/g, " ")}.`,
    file ? `Worker source ${file}.cjs line ${input.sourceLine}.` : `Worker source line ${input.sourceLine}.`,
    `${input.tickets7d} tickets and ${input.candidates7d} candidates on ${input.boards7d} employer board${input.boards7d === 1 ? "" : "s"} in 7 days.`,
    `Recoveries tried: ${tried}.`,
  ].join(" ");
}

/** Stops of the last seven days with three or more tickets and no brief already open. */
async function openGroups(limit: number, mode: string): Promise<Array<{ group: Group; input: GapInput }>> {
  // The build that reported last is the installed one. A build label has no order of its own.
  const [last] = await query<{ worker: string }>(
    `SELECT summary->>'worker' AS worker FROM ai_apply_agent_runs
      WHERE prompt_version='freefall-observe-v1' AND created_at >= now()-interval '7 days' ORDER BY created_at DESC LIMIT 1`);
  const groups = await query<Group>(
    `WITH stops AS (
       SELECT r.application_id, r.candidate_id, COALESCE(r.summary->>'site', r.summary->>'portal') AS portal,
              r.summary->>'reason' AS reason, r.summary->>'file' AS file,
              r.summary->>'phase' AS phase, r.summary->>'control' AS control, (r.summary->>'line')::int AS line,
              r.summary->>'worker' AS worker,
              lower(regexp_replace(COALESCE(NULLIF(j.apply_url,''),j.source_url,''), '^(https?://[^/?#]+(/[^/?#]+)?).*$', '\\1')) AS board
         FROM ai_apply_agent_runs r
         JOIN applications a ON a.id=r.application_id
         JOIN jobs j ON j.id=a.job_id
        WHERE r.prompt_version='freefall-observe-v1' AND r.created_at >= now()-interval '7 days'
          AND r.summary->>'reason' <> ALL($3::text[])
     )
     SELECT portal,reason,phase,control,line,file,count(DISTINCT application_id)::int AS tickets,
            count(DISTINCT candidate_id)::int AS candidates,count(DISTINCT board)::int AS boards,
            array_agg(DISTINCT worker) AS workers
       FROM stops s
      WHERE NOT EXISTS (
              SELECT 1 FROM ai_apply_agent_suggestions g
               WHERE g.automation_id=$1 AND g.payload->>'groupKey'=concat_ws('|',s.portal,s.reason,s.phase,s.control,concat_ws(':',s.file,s.line::text))
                 AND (g.status='proposed' OR g.created_at >= now()-interval '14 days'))
        AND NOT EXISTS (
              SELECT 1 FROM ai_apply_agent_runs done
               WHERE done.automation_id=$1 AND done.summary->>'groupKey'=concat_ws('|',s.portal,s.reason,s.phase,s.control,concat_ws(':',s.file,s.line::text))
                 AND done.created_at >= now()-interval '20 hours'
                 -- A Shadow run writes no brief, so it does not count once staff switch to Suggest.
                 AND done.mode=$4)
      GROUP BY portal,reason,phase,control,line,file
     HAVING count(DISTINCT application_id) >= 3
      ORDER BY count(DISTINCT application_id) DESC,count(DISTINCT candidate_id) DESC
      LIMIT $2`, [GAP_FINDER_ID, limit, FOR_PEOPLE, mode]);
  const out = [];
  for (const group of groups) {
    const reports = await query<{ remedy: string; cleared: number; failed: number; busy: number; total: number }>(
      `SELECT summary->>'remedy' AS remedy,
              count(*) FILTER (WHERE summary->>'result'='cleared')::int AS cleared,
              count(*) FILTER (WHERE summary->>'result' IN ('same_stop','other_stop','unavailable'))::int AS failed,
              count(*) FILTER (WHERE summary->>'busy'='true')::int AS busy, count(*)::int AS total
         FROM ai_apply_agent_runs
        WHERE automation_id='ai_apply_freefall' AND provider='deterministic' AND summary ? 'remedy'
          AND summary->>'result' <> 'not_run'
          AND created_at >= now()-interval '7 days' AND summary->>'portal'=$1 AND summary->>'reason'=$2
          AND summary->>'phase'=$3 AND summary->>'control'=$4
        GROUP BY 1 ORDER BY 1`, [group.portal, group.reason, group.phase, group.control]);
    const total = reports.reduce((sum, row) => sum + row.total, 0);
    out.push({ group, input: {
      portal: group.portal, reason: group.reason, phase: group.phase, control: group.control, sourceLine: group.line,
      tickets7d: group.tickets, candidates7d: group.candidates, boards7d: group.boards,
      busyShare: total ? Math.round(reports.reduce((sum, row) => sum + row.busy, 0) / total * 100) / 100 : 0,
      seenOnCurrentWorker: group.workers.includes(last?.worker),
      recoveries: reports.filter(row => row.remedy !== "stop").map(({ remedy, cleared, failed }) => ({ remedy, cleared, failed })),
    } });
  }
  return out;
}

export async function runGapFinder() {
  const { mode, max_calls_per_hour: cap } = await getAiApplyAgentSetting(GAP_FINDER_ID);
  if (mode !== "shadow" && mode !== "suggest") return { checked: 0 };
  const groups = await openGroups(Math.min(MAX_GROUPS, cap), mode);
  for (const { group, input } of groups) {
    const groupKey = gapKey(group);
    const run = await runAiApplyAgent<GapInput, GapOutput>({
      automationId: GAP_FINDER_ID, promptVersion, input, system: GAP_FINDER_SYSTEM, buildUserText: buildGapFinderUserText,
      responseSchema: gapFinderSchema, parse: parseGapFinder, guard: guardGapFinder,
      summarize: output => ({ groupKey, class: output.class, tickets: input.tickets7d }),
      confidence: output => output.confidence, actsInLease: true, autoAllowed: false, maxTokens: 300, timeoutMs: 20000,
    });
    if (run.mode !== "suggest" || run.outcome !== "ok" || !run.output || !run.runId || NO_BRIEF.has(run.output.class)) continue;
    // No ticket or candidate: this is for engineering, never for an AE's desk.
    await recordAiApplyAgentSuggestion({ runId: run.runId, automationId: GAP_FINDER_ID, kind: "adapter_gap",
      payload: { groupKey, class: run.output.class, tickets: input.tickets7d, candidates: input.candidates7d,
        brief: gapBrief(input, run.output.class, group.file) },
      evidence: { confidence: run.output.confidence } });
  }
  return { checked: groups.length };
}

export interface GapBriefRow { id: string; brief: string; tickets: number; candidates: number; createdAt: string }

/** Open briefs, the stop that blocks the most applications first. */
export async function listGapBriefs(): Promise<GapBriefRow[]> {
  return query<GapBriefRow>(
    `SELECT id,payload->>'brief' AS brief,(payload->>'tickets')::int AS tickets,(payload->>'candidates')::int AS candidates,
            created_at AS "createdAt"
       FROM ai_apply_agent_suggestions WHERE automation_id=$1 AND kind='adapter_gap' AND status='proposed'
      ORDER BY (payload->>'tickets')::int DESC,created_at LIMIT 50`, [GAP_FINDER_ID]);
}
