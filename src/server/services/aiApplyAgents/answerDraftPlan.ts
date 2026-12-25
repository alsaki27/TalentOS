import { query } from "@/server/db/neon";
import { normalizeApplicationQuestion } from "@/lib/candidateApplicationFacts";
import { getAiApplyAgentSetting } from "./aiApplyAgentSettings";

export const MAX_DRAFTS_PER_REPORT = 10;
// What a report got before this plan, and what it gets when the plan cannot be read.
const FALLBACK_DRAFTS = 3;

export interface AnswerDraftPlan {
  /** How many model drafts this report may still make this hour. */
  attempts: number;
  /** For each normalized question, how many of the candidate's tickets wait on it. */
  waiting: Map<string, number>;
}

export async function planAnswerDrafts(candidateId: string): Promise<AnswerDraftPlan> {
  try {
    const setting = await getAiApplyAgentSetting("ai_apply_answer_drafter");
    const [used] = await query<{ calls: number }>(
      `SELECT count(*)::int AS calls FROM ai_apply_agent_runs
        WHERE automation_id='ai_apply_answer_drafter' AND created_at >= now() - interval '1 hour'`);
    const rows = await query<{ question: string; tickets: number }>(
      `SELECT asked.question, count(*)::int AS tickets
         FROM (SELECT DISTINCT ON (application_id) application_id, status, result
                 FROM browser_worker_queue_jobs WHERE candidate_id=$1::uuid
                ORDER BY application_id, created_at DESC, id DESC) latest
        CROSS JOIN LATERAL jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(latest.result->'missingQuestions')='array' THEN latest.result->'missingQuestions' ELSE '[]'::jsonb END
        ) asked(question)
        WHERE latest.status='needs_human'
        GROUP BY asked.question`, [candidateId]);
    const waiting = new Map<string, number>();
    for (const row of rows) {
      const key = normalizeApplicationQuestion(row.question);
      waiting.set(key, (waiting.get(key) ?? 0) + row.tickets);
    }
    return { attempts: Math.max(0, Math.min(MAX_DRAFTS_PER_REPORT, setting.max_calls_per_hour - (used?.calls ?? 0))), waiting };
  } catch {
    return { attempts: FALLBACK_DRAFTS, waiting: new Map() };
  }
}
