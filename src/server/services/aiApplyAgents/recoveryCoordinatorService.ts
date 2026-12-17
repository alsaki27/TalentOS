import { queryOne } from "@/server/db/neon";
import { runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";
import {
  guardRecovery, isRecoveryReason, parseRecovery, recoveryInput, recoveryPayload, recoverySchema,
  type RecoveryInput, type RecoveryOutput,
} from "@/lib/ai/ai-apply-agents/recoveryCoordinator";
import { getAiApplyAgentSetting } from "./aiApplyAgentSettings";
import { recordAiApplyAgentRun, recordAiApplyAgentSuggestion } from "./aiApplySuggestions";

const automationId = "ai_apply_recovery_coordinator";
const promptVersion = "recovery-coordinator-v1";
export interface RecoverySource {
  requestId: string;
  applicationId: string;
  candidateId: string;
  status: string;
  reason: string;
}

// Only consecutive attempts at the same posting establish a repeated stop.
export async function currentRecoverySource(source: RecoverySource) {
  return queryOne<{jobUrl: string; repeated: boolean}>(
    `SELECT q.job_url AS "jobUrl", COALESCE(previous.same_stop, false) AS repeated
       FROM applications a JOIN jobs j ON j.id=a.job_id AND j.is_active IS TRUE
       JOIN LATERAL (SELECT * FROM browser_worker_queue_jobs
          WHERE application_id=a.id ORDER BY created_at DESC,id DESC LIMIT 1) q ON true
       LEFT JOIN LATERAL (
          SELECT p.result->>'reason'=$5 AND p.job_url=q.job_url AND p.candidate_id=q.candidate_id
                 AND p.job_id=q.job_id AND p.queue_lane='ai_apply' AND p.status IN ('needs_human','failed') AS same_stop
            FROM browser_worker_queue_jobs p WHERE p.application_id=a.id AND p.id<>q.id
           ORDER BY p.created_at DESC,p.id DESC LIMIT 1
       ) previous ON true
      WHERE a.id=$2::uuid AND a.candidate_id=$3::uuid AND q.id=$1::uuid
        AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
        AND COALESCE(a.application_stage,a.ae_stage)='ready_for_application'
        AND a.status IN ('ready_for_application','assigned','in_progress','stacked')
        AND q.candidate_id=a.candidate_id AND q.job_id=a.job_id AND q.queue_lane='ai_apply'
        AND q.job_url=COALESCE(NULLIF(BTRIM(j.apply_url),''),BTRIM(j.source_url))
        AND q.browser_policy->>'kind'='ats_preparation'
        AND q.status=$4 AND q.result->>'status'=$4 AND q.result->>'reason'=$5
        AND NOT EXISTS (SELECT 1 FROM ai_apply_agent_suggestions s
          WHERE s.automation_id='ai_apply_recovery_coordinator' AND s.source_request_id=q.id)`,
    [source.requestId,source.applicationId,source.candidateId,source.status,source.reason]);
}

export async function runRecoveryCoordinator(source: RecoverySource) {
  if (!isRecoveryReason(source.reason) || !["failed","needs_human"].includes(source.status) ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(source.requestId)) return null;
  const { mode } = await getAiApplyAgentSetting(automationId);
  if (mode !== "shadow" && mode !== "suggest") return null;
  const bound = await currentRecoverySource(source);
  if (!bound) return null;
  const input = recoveryInput(source.reason, bound.jobUrl, bound.repeated);
  if (!input) return null;
  const { applicationId, candidateId, requestId } = source;
  const summary = (output: RecoveryOutput) => ({
    step:output.step, reason:input.reason, platform:input.platform, repeated:input.repeated,
  });
  if (input.choices.length === 1) {
    const output = { step:input.choices[0], confidence:1 };
    const runId = await recordAiApplyAgentRun({
      automationId, applicationId, candidateId, mode, promptVersion, outcome:"ok", confidence:1,
      summary:summary(output), provider:"deterministic", model:promptVersion, latencyMs:0,
    });
    if (mode === "suggest") await recordAiApplyAgentSuggestion({
      automationId, applicationId, candidateId, runId, sourceRequestId: requestId,
      kind:"recovery_plan", payload:recoveryPayload(input, output.step), evidence:summary(output),
    });
    return { mode, outcome:"ok", output };
  }
  return runAiApplyAgent<RecoveryInput,RecoveryOutput>({
    automationId, promptVersion, input, candidateId, context:{applicationId}, autoAllowed:false,
    system:"Choose one diagnostic step from choices for a stopped job application. Prefer checking the destination for posting or entry problems, inspect_form for values or controls, check_step for validation, and inspect_adapter for unsupported interactions. Express uncertainty with low confidence. Do not provide applicant data or actions. Return JSON only.",
    buildUserText: data => JSON.stringify(data), responseSchema:recoverySchema,
    parse:parseRecovery, guard:guardRecovery, summarize:summary, confidence:output=>output.confidence,
    suggestionKind:"recovery_plan", suggestionSource:{requestId},
    suggestionPayload:output=>recoveryPayload(input, output.step), evidence:summary,
    maxTokens:300, timeoutMs:12000,
  });
}
