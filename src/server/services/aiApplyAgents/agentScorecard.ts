import { query } from "@/server/db/neon";

/** Weekly results for each agent and prompt version, read from the run and suggestion tables. */
export interface AgentWeek {
  automationId: string; label: string; promptVersion: string; week: string;
  runs: number; passed: number; disagreed: number; accepted: number; edited: number; rejected: number;
  expired: number; waiting: number; tokens: number; medianMs: number | null;
}
export interface RecoveryWeek { week: string; remedy: string; source: string; carriedOut: number; cleared: number }
export interface ClaimWeek { week: string; claimed: number; reviewed: number }
export interface StopWeek { week: string; reason: string; stops: number }
export interface AgentScorecard { agents: AgentWeek[]; recoveries: RecoveryWeek[]; claims: ClaimWeek[]; stops: StopWeek[] }

const week = (column: string) => `to_char(date_trunc('week',${column} AT TIME ZONE 'UTC'),'YYYY-MM-DD')`;
const since = `date_trunc('week',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - make_interval(weeks => $1::int - 1)`;
// Model calls only: not Qwen's own check rows, and not the code's records (stops and recovery results).
const agentRun = (run: string) => `${run}.summary->>'independentCheck' IS NULL
  AND NOT (${run}.automation_id='ai_apply_freefall' AND ${run}.provider IS NOT DISTINCT FROM 'deterministic')`;

export async function getAgentScorecard(weeks = 4): Promise<AgentScorecard> {
  const span = Math.min(Math.max(Math.trunc(weeks) || 1, 1), 12);
  const agents = await query<AgentWeek>(
    `WITH runs AS (
       SELECT r.*, ${week("r.created_at")} AS week FROM ai_apply_agent_runs r
        WHERE r.created_at >= ${since} AND r.outcome <> 'skipped' AND ${agentRun("r")}
     ), decided AS (
       SELECT run_id, count(*) FILTER (WHERE status IN ('accepted','auto_applied'))::int AS accepted,
              count(*) FILTER (WHERE status='edited')::int AS edited, count(*) FILTER (WHERE status='rejected')::int AS rejected,
              count(*) FILTER (WHERE status='expired')::int AS expired,
              count(*) FILTER (WHERE status IN ('proposed','sending','accepting'))::int AS waiting
         FROM ai_apply_agent_suggestions WHERE run_id IN (SELECT id FROM runs) GROUP BY run_id
     )
     SELECT r.automation_id AS "automationId", COALESCE(a.label,r.automation_id) AS label,
            r.prompt_version AS "promptVersion", r.week,
            count(*)::int AS runs, count(*) FILTER (WHERE r.outcome='ok')::int AS passed,
            count(*) FILTER (WHERE r.summary->>'verification'='disagreed')::int AS disagreed,
            COALESCE(sum(d.accepted),0)::int AS accepted, COALESCE(sum(d.edited),0)::int AS edited,
            COALESCE(sum(d.rejected),0)::int AS rejected, COALESCE(sum(d.expired),0)::int AS expired,
            COALESCE(sum(d.waiting),0)::int AS waiting,
            COALESCE(sum(COALESCE(r.input_tokens,0)+COALESCE(r.output_tokens,0)),0)::int AS tokens,
            round(percentile_cont(0.5) WITHIN GROUP (ORDER BY r.latency_ms))::int AS "medianMs"
       FROM runs r
       LEFT JOIN decided d ON d.run_id=r.id
       LEFT JOIN ai_automations a ON a.id=r.automation_id
      GROUP BY 1,2,3,4 ORDER BY 2,3,4 DESC`, [span]);
  const recoveries = await query<RecoveryWeek>(
    `SELECT ${week("created_at")} AS week, summary->>'remedy' AS remedy, summary->>'source' AS source,
            count(*)::int AS "carriedOut", count(*) FILTER (WHERE summary->>'result'='cleared')::int AS cleared
       FROM ai_apply_agent_runs
      WHERE created_at >= ${since} AND automation_id='ai_apply_freefall' AND provider='deterministic'
        AND summary->>'remedy' IS DISTINCT FROM 'stop' AND summary->>'result' IN ('cleared','same_stop','other_stop','unavailable')
      GROUP BY 1,2,3 ORDER BY 1 DESC,2,3`, [span]);
  const claims = await query<ClaimWeek>(
    `SELECT ${week("started_at")} AS week, count(*)::int AS claimed,
            count(*) FILTER (WHERE result->>'status'='prepared' OR status IN ('prepared','submitted','submission_unknown'))::int AS reviewed
       FROM browser_worker_queue_jobs
      WHERE started_at >= ${since} AND queue_lane='ai_apply' AND status<>'leased'
      GROUP BY 1 ORDER BY 1 DESC`, [span]);
  const stops = await query<StopWeek>(
    `SELECT ${week("created_at")} AS week, summary->>'reason' AS reason, count(*)::int AS stops
       FROM ai_apply_agent_runs
      WHERE created_at >= ${since} AND automation_id='ai_apply_freefall' AND prompt_version='freefall-observe-v1'
      GROUP BY 1,2 ORDER BY 1 DESC,3 DESC,2`, [span]);
  return { agents, recoveries, claims, stops };
}
