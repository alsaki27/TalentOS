import { runReceiptMatcher, type ReceiptMatcherInput } from "@/lib/ai/ai-apply-agents/receiptMatcher";

/** Core only: caller must supply a message already classified as application_confirmation and candidate-scoped open tickets. */
export function proposeAiApplyReceiptMatch(
  input: ReceiptMatcherInput,
  context: { candidateId: string; userId?: string; applicationId?: string | null },
) {
  return runReceiptMatcher(input, context);
}
