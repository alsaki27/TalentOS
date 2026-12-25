import { query, queryOne } from "@/server/db/neon";
import { LEARNED_VERSION } from "@/lib/ai/ai-apply-agents/stuckStep";

/**
 * What the last seven days say should be improved. Built by code with no model,
 * and read only: a person applies anything it proposes. A section whose table is
 * missing is reported as unavailable rather than as empty.
 */
export interface ReportGap { groupKey: string; class: string; tickets: number; candidates: number; foundOn: string; recoveries: string; brief: string }
export interface AgentFall { automationId: string; thisWeek: number; lastWeek: number; decisions: number }
export interface ImprovementReport {
  gaps: ReportGap[] | null;
  fallen: AgentFall[] | null;
  aliases: number | null;
  learned: { gained: string[]; lost: string[] } | null;
  blocked: { noLink: number; noResume: number; notEnrolled: number } | null;
  thresholds: string[] | null;
}

const FALL = 0.10, FALL_DECISIONS = 10;
const LOW_CONFIDENCE_RUNS = 20, LOW_CONFIDENCE_CLEARED = 0.2;

async function section<T>(read: () => Promise<T>): Promise<T | null> {
  try { return await read(); } catch { return null; }
}

/** The brief has the same parts as a plan package, filled from the stop's codes and counts only. */
export function improvementBrief(gap: Omit<ReportGap, "brief">): string {
  const [portal = "?", reason = "?", phase = "?", control = "?", line = "?"] = gap.groupKey.split("|");
  const words = (value: string) => value.replace(/_/g, " ");
  return [
    `${words(gap.class)}: ${reason} on ${portal}`,
    "",
    `Repo and files. skarion-dev/talent-os-ai: scripts/ats-preparation.cjs line ${line} and the ${portal} control handling it calls.`,
    `Behaviour wanted. A ${control} control no longer ends with ${reason} while ${words(phase)}. ` +
      `${gap.tickets} tickets and ${gap.candidates} candidates hit it in the 7 days to ${gap.foundOn}. Recoveries tried: ${gap.recoveries}.`,
    "Test. Reproduce it offline first (scripts/offline-forms; a recording may be queued in var/offline-forms/queue.json on the Lab PC), " +
      "then npm run replay:gate and the worker tests.",
    "What must not change. Only approved answers are entered and each is read back. No submit path. No handling of CAPTCHAs, " +
      "sign-in or account pages. Only fixed codes and positions leave the worker.",
  ].join("\n");
}

async function gaps(): Promise<ReportGap[]> {
  const rows = await query<{ groupKey: string; class: string; tickets: number; candidates: number; foundOn: string }>(
    `SELECT payload->>'groupKey' AS "groupKey", payload->>'class' AS class,
            (payload->>'tickets')::int AS tickets, (payload->>'candidates')::int AS candidates,
            to_char(created_at,'YYYY-MM-DD') AS "foundOn"
       FROM ai_apply_agent_suggestions
      WHERE automation_id='ai_apply_gap_finder' AND kind='adapter_gap' AND status='proposed'
      ORDER BY (payload->>'tickets')::int DESC, created_at LIMIT 5`);
  return Promise.all(rows.map(async row => {
    const [portal, reason, phase, control] = row.groupKey.split("|");
    const tried = await query<{ remedy: string; cleared: number; total: number }>(
      `SELECT summary->>'remedy' AS remedy, count(*) FILTER (WHERE summary->>'result'='cleared')::int AS cleared, count(*)::int AS total
         FROM ai_apply_agent_runs
        WHERE automation_id='ai_apply_freefall' AND provider='deterministic' AND summary->>'remedy' <> 'stop'
          AND summary->>'result' <> 'not_run' AND created_at >= now()-interval '7 days'
          AND summary->>'portal'=$1 AND summary->>'reason'=$2 AND summary->>'phase'=$3 AND summary->>'control'=$4
        GROUP BY 1 ORDER BY 1`, [portal, reason, phase, control]);
    const recoveries = tried.length ? tried.map(t => `${t.remedy} cleared ${t.cleared} of ${t.total}`).join("; ") : "none";
    const gap = { ...row, recoveries };
    return { ...gap, brief: improvementBrief(gap) };
  }));
}

/** Share of decided suggestions accepted as they were, this week against the week before. */
async function fallen(): Promise<AgentFall[]> {
  const rows = await query<{ automationId: string; recent: boolean; accepted: number; decided: number }>(
    `SELECT automation_id AS "automationId", decided_at >= now()-interval '7 days' AS recent,
            count(*) FILTER (WHERE status IN ('accepted','auto_applied'))::int AS accepted, count(*)::int AS decided
       FROM ai_apply_agent_suggestions
      WHERE status IN ('accepted','auto_applied','edited','rejected') AND decided_at >= now()-interval '14 days'
      GROUP BY 1,2 ORDER BY 1,2`);
  return rows.filter(row => row.recent && row.decided >= FALL_DECISIONS).flatMap(now => {
    const before = rows.find(row => row.automationId === now.automationId && !row.recent);
    if (!before || before.decided < FALL_DECISIONS) return [];
    const thisWeek = now.accepted / now.decided, lastWeek = before.accepted / before.decided;
    return lastWeek - thisWeek > FALL ? [{ automationId: now.automationId, thisWeek, lastWeek, decisions: now.decided }] : [];
  });
}

async function learned() {
  const rows = await query<{ rule: string; recent: boolean }>(
    `SELECT DISTINCT concat_ws(', ', summary->>'portal', summary->>'reason', summary->>'control', summary->>'remedy') AS rule,
            created_at >= now()-interval '7 days' AS recent
       FROM ai_apply_agent_runs
      WHERE automation_id='ai_apply_freefall' AND prompt_version=$1 AND created_at >= now()-interval '14 days'
      ORDER BY 1`, [LEARNED_VERSION]);
  const of = (recent: boolean) => rows.filter(r => r.recent === recent).map(r => r.rule);
  const recent = of(true), before = of(false);
  return { gained: recent.filter(r => !before.includes(r)), lost: before.filter(r => !recent.includes(r)) };
}

async function blocked() {
  const row = await queryOne<{ noLink: number; noResume: number; notEnrolled: number }>(
    `SELECT count(*) FILTER (WHERE coalesce(nullif(btrim(j.apply_url),''),nullif(btrim(j.source_url),'')) IS NULL)::int AS "noLink",
            count(*) FILTER (WHERE a.tailored_resume_version_id IS NULL)::int AS "noResume",
            count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM ai_apply_pilot_candidates p
              WHERE p.candidate_id=a.candidate_id AND p.active))::int AS "notEnrolled"
       FROM applications a LEFT JOIN jobs j ON j.id=a.job_id
      WHERE COALESCE(a.application_stage,a.ae_stage)='ready_for_application'
        AND a.applied_at IS NULL AND a.ae_applied_at IS NULL`);
  return row ?? { noLink: 0, noResume: 0, notEnrolled: 0 };
}

/** Today one threshold has results to judge it by: Freefall acts on a choice from 0.6 confidence. */
async function thresholds(): Promise<string[]> {
  const row = await queryOne<{ cleared: number; total: number }>(
    `SELECT count(*) FILTER (WHERE r.summary->>'result'='cleared')::int AS cleared, count(*)::int AS total
       FROM ai_apply_agent_runs advice
       JOIN LATERAL (SELECT summary FROM ai_apply_agent_runs r
              WHERE r.automation_id='ai_apply_freefall' AND r.provider='deterministic' AND r.application_id=advice.application_id
                AND r.summary->>'source'='agent' AND r.summary->>'result' <> 'not_run'
                AND r.created_at >= advice.created_at AND r.created_at < advice.created_at + interval '15 minutes'
              ORDER BY r.created_at LIMIT 1) r ON true
      WHERE advice.automation_id='ai_apply_freefall' AND advice.provider IS DISTINCT FROM 'deterministic'
        AND advice.confidence >= 0.6 AND advice.confidence < 0.7 AND advice.created_at >= now()-interval '30 days'`);
  if (!row || row.total < LOW_CONFIDENCE_RUNS || row.cleared / row.total >= LOW_CONFIDENCE_CLEARED) return [];
  return [`Freefall choices with confidence between 0.6 and 0.7 cleared ${row.cleared} of ${row.total} stops in 30 days. ` +
    "Consider raising the 0.6 floor."];
}

export async function getImprovementReport(): Promise<ImprovementReport> {
  const [a, b, c, d, e, f] = await Promise.all([
    section(gaps), section(fallen),
    section(async () => (await queryOne<{ n: number }>(
      `SELECT count(*)::int AS n FROM ai_apply_question_aliases WHERE revoked_at IS NULL AND created_at >= now()-interval '7 days'`))?.n ?? 0),
    section(learned), section(blocked), section(thresholds),
  ]);
  return { gaps: a, fallen: b, aliases: c, learned: d, blocked: e, thresholds: f };
}
