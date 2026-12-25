import { queryOne, execute } from "@/server/db/neon";
import { isAtsPortal } from "../browserWorkerEmployerPolicy";

export const AI_APPLY_AGENT_IDS = [
  "ai_apply_posting_screener",
  "ai_apply_answer_matcher",
  "ai_apply_answer_drafter",
  "ai_apply_fact_request_writer",
  "ai_apply_fact_reply_parser",
  "ai_apply_blocker_triage",
  "ai_apply_recovery_coordinator",
  "ai_apply_form_navigator",
  "ai_apply_review_checker",
  "ai_apply_receipt_matcher",
  "ai_apply_lab_digest",
  "account_recovery_link_selector",
  "ai_apply_destination_resolver",
  "ai_apply_freefall",
  "ai_apply_question_normaliser",
  "ai_apply_answer_auditor",
  "ai_apply_gap_finder",
] as const;

export type AiApplyAgentId = (typeof AI_APPLY_AGENT_IDS)[number];
export type AiApplyAgentMode = "off" | "shadow" | "suggest" | "auto";

const AUTO_ALLOWED = new Set<AiApplyAgentId>([
  "ai_apply_posting_screener",
  "ai_apply_answer_matcher",
  "ai_apply_fact_request_writer",
  "ai_apply_fact_reply_parser",
  "ai_apply_blocker_triage",
  "ai_apply_form_navigator",
  "ai_apply_receipt_matcher",
  "ai_apply_lab_digest",
  "account_recovery_link_selector",
]);

export interface AiApplyAgentSetting {
  automation_id: AiApplyAgentId;
  mode: AiApplyAgentMode;
  auto_min_confidence: number | null;
  max_calls_per_hour: number;
}

export function isAiApplyAgentId(value: string): value is AiApplyAgentId {
  return (AI_APPLY_AGENT_IDS as readonly string[]).includes(value);
}

export function isAutoAllowed(id: AiApplyAgentId): boolean {
  return AUTO_ALLOWED.has(id);
}

/** Deployment owner controls this allowlist; admin UI changes cannot activate auto mode by themselves. */
export function isAutoModeApproved(id: AiApplyAgentId): boolean {
  const approved = (process.env.AI_APPLY_AGENT_AUTO_APPROVED_IDS ?? "")
    .split(",").map((value) => value.trim()).filter(Boolean);
  return approved.includes(id);
}

export function validateAgentMode(id: AiApplyAgentId, mode: AiApplyAgentMode): string | null {
  if (mode === "auto" && !isAutoAllowed(id)) return "This agent is not allowed to run in auto mode.";
  if (mode === "auto" && !isAutoModeApproved(id)) return "Auto mode requires owner approval in AI_APPLY_AGENT_AUTO_APPROVED_IDS.";
  return null;
}

export async function getAiApplyAgentSetting(id: AiApplyAgentId): Promise<AiApplyAgentSetting> {
  const row = await queryOne<AiApplyAgentSetting>(
    `SELECT automation_id, mode, auto_min_confidence::float8 AS auto_min_confidence, max_calls_per_hour
       FROM ai_apply_agent_settings WHERE automation_id = $1`,
    [id],
  );
  // Fail closed if migration 174 has not been applied or a row is missing.
  return row ?? { automation_id: id, mode: "off", auto_min_confidence: null, max_calls_per_hour: 60 };
}

export async function setAiApplyAgentSetting(
  id: AiApplyAgentId,
  mode: AiApplyAgentMode,
  autoMinConfidence: number | null,
  updatedBy: string,
  maxCallsPerHour?: number | null,
): Promise<AiApplyAgentSetting> {
  const invalidMode = validateAgentMode(id, mode);
  if (invalidMode) throw new Error(invalidMode);
  if (autoMinConfidence !== null && (!Number.isFinite(autoMinConfidence) || autoMinConfidence < 0 || autoMinConfidence > 1)) {
    throw new Error("auto_min_confidence must be between 0 and 1.");
  }
  if (maxCallsPerHour != null && (!Number.isSafeInteger(maxCallsPerHour) || maxCallsPerHour < 1 || maxCallsPerHour > 1000)) {
    throw new Error("max_calls_per_hour must be an integer from 1 to 1000.");
  }
  await execute(
    `INSERT INTO ai_apply_agent_settings (automation_id, mode, auto_min_confidence, updated_by, updated_at, max_calls_per_hour)
     VALUES ($1, $2, $3, $4, now(), coalesce($5, 60))
     ON CONFLICT (automation_id) DO UPDATE
       SET mode = EXCLUDED.mode, auto_min_confidence = EXCLUDED.auto_min_confidence,
           max_calls_per_hour = coalesce($5, ai_apply_agent_settings.max_calls_per_hour),
           updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [id, mode, autoMinConfidence, updatedBy, maxCallsPerHour ?? null],
  );
  const row = await queryOne<AiApplyAgentSetting>(`SELECT automation_id,mode,auto_min_confidence,max_calls_per_hour
    FROM ai_apply_agent_settings WHERE automation_id=$1`, [id]);
  return row ?? { automation_id: id, mode, auto_min_confidence: autoMinConfidence, max_calls_per_hour: maxCallsPerHour ?? 60 };
}


export interface AiApplyNavigatorClaimContract {
  navigatorMode: "off" | "shadow" | "suggest";
  navigatorBudget: { maxRounds: number; maxMinutes: number; minConfidence: number | null };
}

/** Stuck-step recovery on the three native forms and Workday's own pages. Null leaves ordinary preparation unchanged. */
export async function getAiApplyStuckStepContract(input: { eligible: boolean; paused: boolean; portal?: string }) {
  if (!input.eligible || input.paused || !["greenhouse", "lever", "ashby", "workday"].includes(input.portal ?? "")) return null;
  try {
    const { mode } = await getAiApplyAgentSetting("ai_apply_freefall");
    return mode === "shadow" || mode === "suggest"
      ? { mode, maxRestarts: input.portal === "workday" ? 0 as const : 2 as const } : null;
  } catch {
    return null;
  }
}

/** No implicit budget. Only explicit, bounded label matching can use suggest mode. */
export async function getAiApplyNavigatorClaimContract(input: {
  eligible: boolean;
  paused: boolean;
  portal?: string;
}): Promise<AiApplyNavigatorClaimContract> {
  const off: AiApplyNavigatorClaimContract = {
    navigatorMode: "off", navigatorBudget: { maxRounds: 0, maxMinutes: 0, minConfidence: null },
  };
  if (!input.eligible || input.paused || process.env.TALENTOS_FORM_NAVIGATOR_ENABLED !== "true") return off;
  try {
    const setting = await getAiApplyAgentSetting("ai_apply_form_navigator");
    const confidence = setting.auto_min_confidence;
    if (setting.mode === "suggest") {
      if (input.portal === "linkedin" || !isAtsPortal(input.portal)) return off;
      const rounds = process.env.TALENTOS_FORM_NAVIGATOR_MAX_ROUNDS ?? "";
      const minutes = process.env.TALENTOS_FORM_NAVIGATOR_MAX_MINUTES ?? "";
      if (!/^[1-3]$/.test(rounds) || !/^[1-5]$/.test(minutes) ||
          typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0.95 || confidence > 1) return off;
      return { navigatorMode: "suggest", navigatorBudget: {
        maxRounds: Number(rounds), maxMinutes: Number(minutes), minConfidence: confidence,
      } };
    }
    if (setting.mode !== "shadow" || (confidence !== null &&
        (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1))) return off;
    return { navigatorMode: "shadow", navigatorBudget: { maxRounds: 0, maxMinutes: 0, minConfidence: confidence } };
  } catch {
    return off;
  }
}
