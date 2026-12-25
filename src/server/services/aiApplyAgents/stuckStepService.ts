import { query, queryOne } from "@/server/db/neon";
import { runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";
import {
  guardStuckOutput, parseStuckOutput, parseStuckRequest, provenUseless, STUCK_STEP_SYSTEM, stuckStepSchema,
  type StuckHistory, type StuckInput, type StuckOutput, type StuckRemedy, type StuckStop,
} from "@/lib/ai/ai-apply-agents/stuckStep";
import { isAiApplyPaused, refreshAutomationSnapshot } from "@/server/services/automationControls";
import { BrowserWorkerQueueError, withQueueLease } from "@/server/services/browserWorkerQueueService";
import { getAiApplyStuckStepContract } from "./aiApplyAgentSettings";
import { recordAiApplyAgentRun } from "./aiApplySuggestions";

const automationId = "ai_apply_freefall";
const promptVersion = "freefall-stuck-step-v1";
const MAX_ADVICE = 2, MAX_REPORTS = 6;

// Recoveries the worker carried out, not the model's guesses about them.
async function pastResults(portal: string, stop: StuckStop): Promise<StuckHistory[]> {
  const rows = await query<{ remedy: "wait" | "restart"; cleared: number; failed: number }>(
    `SELECT summary->>'remedy' AS remedy,
            count(*) FILTER (WHERE summary->>'result'='cleared')::int AS cleared,
            count(*) FILTER (WHERE summary->>'result' IN ('same_stop','other_stop'))::int AS failed
       FROM ai_apply_agent_runs
      WHERE automation_id=$1 AND provider='deterministic' AND created_at >= now()-interval '30 days'
        AND summary->>'portal'=$2 AND summary->>'reason'=$3 AND summary->>'phase'=$4 AND summary->>'control'=$5
        AND summary->>'remedy' IN ('wait','restart')
      GROUP BY 1 ORDER BY 1`, [automationId, portal, stop.reason, stop.phase, stop.control]);
  return rows.map(({ remedy, cleared, failed }) => ({ remedy, cleared, failed }));
}

export async function handleStuckStep(request: Request, requestId: unknown, raw: unknown): Promise<{ remedy: StuckRemedy } | { recorded: boolean }> {
  const body = parseStuckRequest(raw);
  if (!body) throw new BrowserWorkerQueueError(400, "Invalid stuck step");
  return withQueueLease(request, requestId, async job => {
    const portal = job.browser_policy && "portal" in job.browser_policy ? job.browser_policy.portal : undefined;
    const eligible = job.queue_lane === "ai_apply" && !!job.browser_policy && "kind" in job.browser_policy &&
      job.browser_policy.kind === "ats_preparation";
    await refreshAutomationSnapshot(true);
    const contract = await getAiApplyStuckStepContract({ portal, eligible, paused: await isAiApplyPaused() });
    if (!portal || !contract) return body.step === "advise" ? { remedy: "stop" as const } : { recorded: false };
    const used = await queryOne<{ advice: number; reports: number; hour: number; cap: number }>(
      `SELECT count(*) FILTER (WHERE mine AND NOT rule)::int AS advice, count(*) FILTER (WHERE mine AND rule)::int AS reports,
              count(*) FILTER (WHERE NOT rule AND created_at >= now()-interval '1 hour')::int AS hour,
              (SELECT max_calls_per_hour FROM ai_apply_agent_settings WHERE automation_id=$1) AS cap
         FROM (SELECT r.created_at, r.provider IS NOT DISTINCT FROM 'deterministic' AS rule,
                      r.application_id=q.application_id AND r.created_at >= q.started_at AS mine
                 FROM ai_apply_agent_runs r CROSS JOIN browser_worker_queue_jobs q
                WHERE q.id=$2::uuid AND r.automation_id=$1
                  AND r.created_at >= LEAST(q.started_at, now()-interval '1 hour')) runs`, [automationId, job.id]);
    const context = { candidateId: job.candidate_id, applicationId: job.application_id };

    if (body.step === "report") {
      if (!used || used.reports >= MAX_REPORTS) return { recorded: false };
      const { stop, remedy, source, outcome, next } = body;
      await recordAiApplyAgentRun({ automationId, ...context, mode: contract.mode, promptVersion, outcome: "ok",
        provider: "deterministic", model: promptVersion, latencyMs: 0,
        summary: { portal, ...stop, remedy, source, result: outcome, ...(next && { next }) } });
      return { recorded: true };
    }

    if (contract.mode !== "suggest" || !used || used.advice >= MAX_ADVICE || used.hour >= (used.cap ?? 0)) return { remedy: "stop" as const };
    const input: StuckInput = { portal, stop: body.stop, choices: body.choices, history: await pastResults(portal, body.stop) };
    if (provenUseless(input.history, input.choices)) return { remedy: "stop" as const };
    const result = await runAiApplyAgent<StuckInput, StuckOutput>({
      automationId, promptVersion, input, candidateId: context.candidateId, context: { applicationId: context.applicationId },
      system: STUCK_STEP_SYSTEM, buildUserText: data => JSON.stringify(data), responseSchema: stuckStepSchema,
      parse: parseStuckOutput, guard: guardStuckOutput, confidence: output => output.confidence,
      summarize: output => ({ portal, reason: input.stop.reason, phase: input.stop.phase, control: input.stop.control, remedy: output.remedy }),
      // The worker acts on this inside its own lease. Staff have nothing to approve.
      actsInLease: true, autoAllowed: false, maxTokens: 300, timeoutMs: 15000,
    });
    return { remedy: result.outcome === "ok" && result.output && !result.rejected ? result.output.remedy : "stop" as const };
  });
}
