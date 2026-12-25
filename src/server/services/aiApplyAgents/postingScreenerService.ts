import type { CallContext } from "@/lib/ai/routing";
import {
  buildPostingScreenerSystemPrompt,
  buildPostingScreenerUserText,
  guardPostingScreen,
  parsePostingScreen,
  postingScreenerResponseSchema,
  type PostingScreenerInput,
  type PostingScreenerOutput,
} from "@/lib/ai/ai-apply-agents/postingScreener";
import { runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";

/** Runs only against the posting snapshot and approved constraints passed by the caller. */
export function runAiApplyPostingScreener(
  input: PostingScreenerInput,
  context?: CallContext,
  candidateId?: string | null,
) {
  return runAiApplyAgent<PostingScreenerInput, PostingScreenerOutput>({
    automationId: "ai_apply_posting_screener",
    promptVersion: "screener-v2",
    input,
    candidateId,
    system: buildPostingScreenerSystemPrompt(),
    buildUserText: buildPostingScreenerUserText,
    responseSchema: postingScreenerResponseSchema,
    parse: parsePostingScreen,
    guard: guardPostingScreen,
    summarize: (result) => ({ verdict: result.verdict, reasonCodes: result.reasons.map((reason) => reason.code), unverifiedHold: result.unverifiedHold ?? false }),
    confidence: (result) => result.confidence,
    suggestionKind: "posting_screen_hold",
    // Suggestions keep flat lists only, so each reason and its quote share a position.
    suggestionPayload: (result) => ({ reasonCodes: result.reasons.map(reason => reason.code), quotes: result.reasons.map(reason => reason.quote) }),
    evidence: (result) => ({ reasonCodes: result.reasons.map((reason) => reason.code) }),
    maxTokens: 1200,
    timeoutMs: 30000,
    autoAllowed: true,
    context,
  });
}
