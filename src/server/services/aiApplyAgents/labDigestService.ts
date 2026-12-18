import {
  buildLabDigestSystemPrompt,
  buildLabDigestUserText,
  guardLabDigest,
  isValidLabDigestInput,
  LAB_DIGEST_RESPONSE_SCHEMA,
  parseLabDigestOutput,
  type LabDigestInput,
  type LabDigestOutput,
} from "@/lib/ai/ai-apply-agents/labDigest";
import { runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";

/** Candidate-free aggregate digest. Input must come from server-computed workstation counts. */
export function runAiApplyLabDigest(input: LabDigestInput, context: { userId?: string } = {}) {
  if (!isValidLabDigestInput(input)) throw new Error("invalid_lab_digest_input");
  return runAiApplyAgent<LabDigestInput, LabDigestOutput>({
    automationId: "ai_apply_lab_digest",
    promptVersion: "lab-digest-v1",
    input,
    system: buildLabDigestSystemPrompt(),
    buildUserText: buildLabDigestUserText,
    responseSchema: LAB_DIGEST_RESPONSE_SCHEMA,
    parse: parseLabDigestOutput,
    guard: guardLabDigest,
    summarize: (output) => ({ attentionCount: output.priorityOrder.length }),
    confidence: () => null,
    suggestionKind: "lab_digest",
    suggestionPayload: (output) => ({ summary: output.summary, priorityOrder: output.priorityOrder }),
    autoAllowed: false,
    maxTokens: 600,
    timeoutMs: 20000,
    context: { userId: context.userId },
  });
}
