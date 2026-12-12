import { execute, queryOne } from "@/server/db/neon";
import type { AiApplyAgentId, AiApplyAgentMode } from "./aiApplyAgentSettings";

export type AiApplyAgentOutcome = "ok" | "parse_error" | "guard_rejected" | "route_error" | "skipped";

export interface AiApplyAgentRunRecord {
  automationId: AiApplyAgentId;
  applicationId?: string | null;
  candidateId?: string | null;
  mode: AiApplyAgentMode;
  promptVersion: string;
  outcome: AiApplyAgentOutcome;
  confidence?: number | null;
  summary?: Record<string, unknown>;
  provider?: string | null;
  model?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  latencyMs?: number | null;
}

export async function recordAiApplyAgentRun(run: AiApplyAgentRunRecord): Promise<string> {
  const row = await queryOne<{ id: string }>(
    `INSERT INTO ai_apply_agent_runs
       (automation_id, application_id, candidate_id, mode, prompt_version, outcome, confidence,
        summary, provider, model, input_tokens, output_tokens, latency_ms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13)
     RETURNING id`,
    [run.automationId, run.applicationId ?? null, run.candidateId ?? null, run.mode,
      run.promptVersion, run.outcome, run.confidence ?? null,
      JSON.stringify(run.summary ?? {}), run.provider ?? null, run.model ?? null,
      run.inputTokens ?? null, run.outputTokens ?? null, run.latencyMs ?? null],
  );
  if (!row?.id) throw new Error("AI Apply agent run was not recorded.");
  return row.id;
}

export async function recordAiApplyAgentSuggestion(input: {
  runId: string;
  automationId: AiApplyAgentId;
  applicationId?: string | null;
  candidateId?: string | null;
  kind: string;
  payload: Record<string, unknown>;
  evidence?: Record<string, unknown>;
}): Promise<string> {
  const row = await queryOne<{ id: string }>(
    `INSERT INTO ai_apply_agent_suggestions
       (run_id, automation_id, application_id, candidate_id, kind, payload, evidence)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb)
     RETURNING id`,
    [input.runId, input.automationId, input.applicationId ?? null, input.candidateId ?? null,
      input.kind, JSON.stringify(input.payload), JSON.stringify(input.evidence ?? {})],
  );
  if (!row?.id) throw new Error("AI Apply agent suggestion was not recorded.");
  return row.id;
}

export async function decideAiApplyAgentSuggestion(input: {
  suggestionId: string;
  status: "accepted" | "edited" | "rejected";
  decidedBy: string;
  payload?: Record<string, unknown>;
}): Promise<boolean> {
  const result = await execute(
    `UPDATE ai_apply_agent_suggestions
        SET status = $2, decided_by = $3, decided_at = now(),
            payload = CASE WHEN $4::jsonb IS NULL THEN payload ELSE $4::jsonb END
      WHERE id = $1 AND status = 'proposed'`,
    [input.suggestionId, input.status, input.decidedBy,
      input.payload === undefined ? null : JSON.stringify(input.payload)],
  );
  return result.rowCount === 1;
}
