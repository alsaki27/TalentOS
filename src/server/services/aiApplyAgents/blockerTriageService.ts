import {
  BLOCKER_TRIAGE_RESPONSE_SCHEMA,
  buildBlockerTriageSystemPrompt,
  buildBlockerTriageUserText,
  guardBlockerTriage,
  isRetryReason,
  parseBlockerTriage,
  type BlockerTriageInput,
  type BlockerTriageOutput,
} from "@/lib/ai/ai-apply-agents/blockerTriage";
import { runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";
import { freefallRecoveryFailed } from "./freefallHistory";

export async function runAiApplyBlockerTriage(input: BlockerTriageInput, context?: { applicationId?: string }, candidateId?: string | null) {
  // Only these reasons could end in a retry, so only these need the ticket's history. They never name the stop
  // Freefall met, so only the last day counts: an older failure says nothing about today's network error.
  if (context?.applicationId && isRetryReason(input.reasonCode))
    input = { ...input, recoveryFailed: await freefallRecoveryFailed(context.applicationId, { days: 1 }) };
  return runAiApplyAgent<BlockerTriageInput, BlockerTriageOutput>({
    automationId: "ai_apply_blocker_triage",
    promptVersion: "blocker-triage-v2",
    input,
    candidateId,
    system: buildBlockerTriageSystemPrompt(),
    buildUserText: buildBlockerTriageUserText,
    responseSchema: BLOCKER_TRIAGE_RESPONSE_SCHEMA,
    parse: parseBlockerTriage,
    guard: guardBlockerTriage,
    summarize: (output) => ({ lane: output.lane, confidence: output.confidence }),
    confidence: (output) => output.confidence,
    suggestionKind: "blocker_triage",
    suggestionPayload: (output) => ({ lane: output.lane, aeInstruction: output.aeInstruction }),
    context,
    maxTokens: 1200,
    timeoutMs: 30000,
  });
}
