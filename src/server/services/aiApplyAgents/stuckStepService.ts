import { query, queryOne } from "@/server/db/neon";
import { runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";
import {
  guardStuckOutput, parseStuckOutput, parseStuckRequest, provenUseless, STUCK_REMEDIES_V1, WORKDAY_REMEDIES,
  STUCK_STEP_PROMPTS, stuckStepSchema, learnedRemedy, LEARNED_VERSION, type RemedyResults,
  type StuckHistory, type StuckInput, type StuckOutput, type StuckRemedy, type StuckStop,
} from "@/lib/ai/ai-apply-agents/stuckStep";
import { boardKey } from "@/lib/ai/ai-apply-agents/freefallBoard";
import { isAiApplyPaused, refreshAutomationSnapshot } from "@/server/services/automationControls";
import { BrowserWorkerQueueError, withQueueLease } from "@/server/services/browserWorkerQueueService";
import { getAiApplyStuckStepContract } from "./aiApplyAgentSettings";
import { recordAiApplyAgentRun } from "./aiApplySuggestions";

const automationId = "ai_apply_freefall";
const promptVersion = "freefall-stuck-step-v1";
// Stop records share the agent's run table. They are not reports and do not count against its limits.
const observeVersion = "freefall-observe-v1";
const MAX_ADVICE = 2, MAX_REPORTS = 6;

// Every result of a carried-out recovery for this kind of stop, for the learned rule.
async function remedyResults(portal: string, stop: StuckStop, board: string | null, applicationId: string) {
  const rows = await query<RemedyResults & { boardCleared: number; boardDecided: number; failedHere: number }>(
    `SELECT summary->>'remedy' AS remedy,
            count(*) FILTER (WHERE summary->>'result'='cleared')::int AS cleared,
            count(*)::int AS decided,
            count(*) FILTER (WHERE summary->>'result'='cleared' AND summary->>'board'=$6)::int AS "boardCleared",
            count(*) FILTER (WHERE summary->>'board'=$6)::int AS "boardDecided",
            count(*) FILTER (WHERE summary->>'result'<>'cleared' AND application_id=$7::uuid AND created_at >= now()-interval '1 hour')::int AS "failedHere"
       FROM ai_apply_agent_runs
      WHERE automation_id=$1 AND provider='deterministic' AND created_at >= now()-interval '30 days'
        AND summary->>'result' IN ('cleared','same_stop','other_stop','unavailable')
        AND summary->>'portal'=$2 AND summary->>'reason'=$3 AND summary->>'phase'=$4 AND summary->>'control'=$5
      GROUP BY 1 ORDER BY 1`, [automationId, portal, stop.reason, stop.phase, stop.control, board, applicationId]);
  return {
    failedHere: rows.filter(row => row.failedHere > 0).map(row => row.remedy),
    portal: rows.map(({ remedy, cleared, decided }) => ({ remedy, cleared, decided })),
    board: rows.map(row => ({ remedy: row.remedy, cleared: row.boardCleared, decided: row.boardDecided })).filter(row => row.decided > 0),
  };
}

// Recoveries the worker carried out, not the model's guesses about them.
async function pastResults(portal: string, stop: StuckStop, choices: readonly StuckRemedy[], board: string | null = null): Promise<StuckHistory[]> {
  const rows = await query<StuckHistory>(
    `SELECT summary->>'remedy' AS remedy,
            count(*) FILTER (WHERE summary->>'result'='cleared')::int AS cleared,
            count(*) FILTER (WHERE summary->>'result' IN ('same_stop','other_stop'))::int AS failed
       FROM ai_apply_agent_runs
      WHERE automation_id=$1 AND provider='deterministic' AND created_at >= now()-interval '30 days'
        AND summary->>'portal'=$2 AND summary->>'reason'=$3 AND summary->>'phase'=$4 AND summary->>'control'=$5
        AND summary->>'remedy' = ANY($6::text[]) AND ($7::text IS NULL OR summary->>'board'=$7)
      GROUP BY 1 ORDER BY 1`, [automationId, portal, stop.reason, stop.phase, stop.control, choices.filter(choice => choice !== "stop"), board]);
  return rows.map(({ remedy, cleared, failed }) => ({ remedy, cleared, failed }));
}

export async function handleStuckStep(request: Request, requestId: unknown, raw: unknown): Promise<{ remedy: StuckRemedy } | { recorded: boolean }> {
  const body = parseStuckRequest(raw);
  if (!body) throw new BrowserWorkerQueueError(400, "Invalid stuck step");
  // A worker of the first contract keeps the first prompt and schema. A later one gets whichever
  // prompt the replay has passed.
  const v2 = request.headers.get("x-talentos-stuck-steps") === "2";
  // Not from promptCatalog.ts: that file loads every other agent, and one that cannot load
  // on Cloudflare would take the worker's recovery down with it.
  const version = v2 ? STUCK_STEP_PROMPTS.live : promptVersion;
  return withQueueLease(request, requestId, async job => {
    const portal = job.browser_policy && "portal" in job.browser_policy ? job.browser_policy.portal : undefined;
    const eligible = job.queue_lane === "ai_apply" && !!job.browser_policy && "kind" in job.browser_policy &&
      job.browser_policy.kind === "ats_preparation";
    if (body.step === "observe") {
      if (!portal || !eligible) return { recorded: false };
      // One record per claim, at the final stop. A second one is ignored.
      const seen = await queryOne<{ seen: boolean }>(
        `SELECT EXISTS(SELECT 1 FROM ai_apply_agent_runs r JOIN browser_worker_queue_jobs q ON q.id=$2::uuid
          WHERE r.automation_id=$1 AND r.prompt_version=$3 AND r.application_id=q.application_id
            AND r.created_at >= q.started_at) AS seen`, [automationId, job.id, observeVersion]);
      if (seen?.seen) return { recorded: false };
      await recordAiApplyAgentRun({ automationId, candidateId: job.candidate_id, applicationId: job.application_id,
        mode: "shadow", promptVersion: observeVersion, outcome: "ok", provider: "deterministic", model: observeVersion,
        latencyMs: 0, summary: { portal, ...body.stop } });
      return { recorded: true };
    }
    await refreshAutomationSnapshot(true);
    const contract = await getAiApplyStuckStepContract({ portal, eligible, paused: await isAiApplyPaused() });
    if (!portal || !contract) return body.step === "advise" ? { remedy: "stop" as const } : { recorded: false };
    const used = await queryOne<{ advice: number; reports: number; hour: number; cap: number }>(
      `SELECT count(*) FILTER (WHERE mine AND NOT rule)::int AS advice, count(*) FILTER (WHERE mine AND rule)::int AS reports,
              count(*) FILTER (WHERE NOT rule AND NOT learned AND created_at >= now()-interval '1 hour')::int AS hour,
              (SELECT max_calls_per_hour FROM ai_apply_agent_settings WHERE automation_id=$1) AS cap
         FROM (SELECT r.created_at, r.provider IS NOT DISTINCT FROM 'deterministic' AS rule, r.prompt_version='freefall-learned-v1' AS learned,
                      r.application_id=q.application_id AND r.created_at >= q.started_at AS mine
                 FROM ai_apply_agent_runs r CROSS JOIN browser_worker_queue_jobs q
                WHERE q.id=$2::uuid AND r.automation_id=$1 AND r.prompt_version<>$3
                  AND r.created_at >= LEAST(q.started_at, now()-interval '1 hour')) runs`, [automationId, job.id, observeVersion]);
    const context = { candidateId: job.candidate_id, applicationId: job.application_id };
    // TalentOS knows the address already; the worker sends nothing new.
    const board = boardKey(job.job_url);

    if (body.step === "report") {
      if (!used || used.reports >= MAX_REPORTS) return { recorded: false };
      const { stop, remedy, source, outcome, next } = body;
      await recordAiApplyAgentRun({ automationId, ...context, mode: contract.mode, promptVersion: version, outcome: "ok",
        provider: "deterministic", model: version, latencyMs: 0,
        summary: { portal, ...stop, remedy, source, result: outcome, ...(next && { next }), ...(board && { board }) } });
      return { recorded: true };
    }

    if (contract.mode !== "suggest" || !used || used.advice >= MAX_ADVICE || used.hour >= (used.cap ?? 0)) return { remedy: "stop" as const };
    // Whatever a worker offers, a Workday form is never refilled or opened again.
    const choices = portal === "workday"
      ? body.choices.filter(choice => (WORKDAY_REMEDIES as readonly string[]).includes(choice)) : body.choices;
    if (choices.length < 2) return { remedy: "stop" as const };
    const history = await pastResults(portal, body.stop, choices);
    // Only a later worker's prompt reads how this employer's own board behaved.
    const boardHistory = v2 && board ? await pastResults(portal, body.stop, choices, board) : [];
    const input: StuckInput = { portal, stop: body.stop, choices, history,
      ...(boardHistory.length && { board_history: boardHistory }) };
    if (provenUseless(input.history, input.choices)) return { remedy: "stop" as const };
    if (process.env.AI_APPLY_FREEFALL_LEARNED === "on") {
      const results = await remedyResults(portal, body.stop, board, context.applicationId);
      // A recovery that just failed on this ticket is left to the model, however well it does elsewhere.
      const remedy = learnedRemedy(results.portal, results.board, choices.filter(choice => !results.failedHere.includes(choice) &&
        (v2 || (STUCK_REMEDIES_V1 as readonly string[]).includes(choice))));
      if (remedy) {
        await recordAiApplyAgentRun({ automationId, ...context, mode: contract.mode, promptVersion: LEARNED_VERSION, outcome: "ok",
          provider: "learned", model: LEARNED_VERSION, latencyMs: 0,
          summary: { portal, reason: body.stop.reason, phase: body.stop.phase, control: body.stop.control, remedy } });
        return { remedy };
      }
    }
    const result = await runAiApplyAgent<StuckInput, StuckOutput>({
      automationId, promptVersion: version, input, candidateId: context.candidateId, context: { applicationId: context.applicationId },
      system: STUCK_STEP_PROMPTS.versions[version], buildUserText: data => JSON.stringify(data),
      responseSchema: stuckStepSchema(v2 ? choices : STUCK_REMEDIES_V1),
      parse: parseStuckOutput, guard: guardStuckOutput, confidence: output => output.confidence,
      summarize: output => ({ portal, reason: input.stop.reason, phase: input.stop.phase, control: input.stop.control, remedy: output.remedy }),
      // The worker acts on this inside its own lease. Staff have nothing to approve.
      actsInLease: true, autoAllowed: false, maxTokens: 300, timeoutMs: 15000,
    });
    return { remedy: result.outcome === "ok" && result.output && !result.rejected ? result.output.remedy : "stop" as const };
  });
}
