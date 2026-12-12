import {
  BLOCKER_TRIAGE_RESPONSE_SCHEMA,
  buildBlockerTriageSystemPrompt,
  buildBlockerTriageUserText,
  guardBlockerTriage,
  parseBlockerTriage,
  type BlockerTriageInput,
  type BlockerTriageOutput,
} from "@/lib/ai/ai-apply-agents/blockerTriage";
import { runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";

export function runAiApplyBlockerTriage(input: BlockerTriageInput, context?: { applicationId?: string }, candidateId?: string | null) {
  return runAiApplyAgent<BlockerTriageInput, BlockerTriageOutput>({
    automationId: "ai_apply_blocker_triage",
    promptVersion: "blocker-triage-v1",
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
