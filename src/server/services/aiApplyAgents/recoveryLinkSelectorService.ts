import { runAiApplyAgent, type RunAiApplyAgentResult } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";
import {
  buildRecoveryLinkSelectorInput,
  buildRecoveryLinkSelectorUserText,
  guardRecoveryLinkSelector,
  isExcludedRecoveryPortal,
  parseRecoveryLinkSelectorOutput,
  recoveryLinkSelectorResponseSchema,
  recoveryLinkSelectorSystemPrompt,
  type RecoveryLinkSelectorInput,
  type RecoveryLinkSelectorOutput,
} from "@/lib/ai/ai-apply-agents/recoveryLinkSelector";

/**
 * Suggests an opaque, pre-filtered link candidate only. This service never opens
 * a link, updates a password, reads Gmail, or verifies a sign-in.
 */
export async function runRecoveryLinkSelector(
  rawInput: RecoveryLinkSelectorInput,
  context: { candidateId: string; applicationId?: string | null; userId?: string },
): Promise<RunAiApplyAgentResult<RecoveryLinkSelectorOutput>> {
  if (!context.candidateId) return { mode: "off", output: null, outcome: "skipped", rejected: "candidate_required" };
  if (isExcludedRecoveryPortal(rawInput.portalOrigin)) {
    return { mode: "off", output: null, outcome: "skipped", rejected: "excluded_portal" };
  }
  const input = buildRecoveryLinkSelectorInput(rawInput);
  if (!input || input.candidates.length === 0) {
    return { mode: "off", output: null, outcome: "skipped", rejected: "no_eligible_recovery_links" };
  }
  return runAiApplyAgent<RecoveryLinkSelectorInput, RecoveryLinkSelectorOutput>({
    automationId: "account_recovery_link_selector",
    promptVersion: "recovery-link-v1",
    input,
    candidateId: context.candidateId,
    context: { applicationId: context.applicationId ?? undefined, userId: context.userId },
    system: recoveryLinkSelectorSystemPrompt(),
    buildUserText: buildRecoveryLinkSelectorUserText,
    responseSchema: recoveryLinkSelectorResponseSchema,
    parse: parseRecoveryLinkSelectorOutput,
    guard: guardRecoveryLinkSelector,
    summarize: (output) => ({ selected: output.candidateKey !== null, confidence: output.confidence, reason: output.reason }),
    confidence: (output) => output.confidence,
    suggestionKind: "recovery_link_candidate",
    suggestionPayload: (output) => ({ candidateKey: output.candidateKey, reason: output.reason, confidence: output.confidence }),
    evidence: (output) => ({ eligibleCandidateCount: input.candidates.length }),
    // Link selection is not account-reset authorization. A later workflow must
    // re-resolve the candidate key, enforce one use and a 10-minute ticket lease,
    // and require a verified sign-in before saving a new credential.
    autoAllowed: false,
    maxTokens: 800,
    timeoutMs: 20000,
  });
}
