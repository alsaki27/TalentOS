import type { CallContext } from "@/lib/ai/routing";
import {
  destinationResolverInputForModel,
  fetchDestinationSnapshot,
  guardDestinationResolverOutput,
  parseDestinationResolverOutput,
  type DestinationResolverInput,
  type DestinationResolverOutput,
  type DestinationFetch,
} from "@/lib/ai/ai-apply-agents/destinationResolver";
import { runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";
import { getAiApplyAgentSetting } from "./aiApplyAgentSettings";
import { recordAiApplyAgentRun, recordAiApplyAgentSuggestion } from "./aiApplySuggestions";

const AUTOMATION_ID = "ai_apply_destination_resolver" as const;

/** Deterministic first. Model fallback sees only stripped labels/hosts and an opaque index. */
export async function runAiApplyDestinationResolver(
  input: DestinationResolverInput,
  context: CallContext & { applicationId: string; candidateId: string },
  options: { fetchImpl?: DestinationFetch } = {},
) {
  const setting = await getAiApplyAgentSetting(AUTOMATION_ID);
  if (setting.mode === "off") return { mode: "off" as const, outcome: "skipped" as const, selected: null };
  const resolution = await fetchDestinationSnapshot(input.sourceUrl, input.approvedEmployerDomains, options.fetchImpl);
  const startedAt = Date.now();
  // A known ATS hostname alone does not demonstrate progress toward a form.
  if (resolution.selected && resolution.selected.url === new URL(input.sourceUrl).href) {
    const runId = await recordAiApplyAgentRun({ automationId: AUTOMATION_ID,
      applicationId: context.applicationId, candidateId: context.candidateId, mode: setting.mode,
      promptVersion: "destination-resolver-v1", outcome: "skipped",
      summary: { diagnostic: "unchanged_destination", candidateCount: 0 },
      provider: "deterministic", model: "destination-resolver-v1", latencyMs: Date.now() - startedAt });
    return { mode: setting.mode, outcome: "skipped" as const, runId, selected: null };
  }

  if (resolution.status === "unresolved" || !resolution.candidates.length) {
    const runId = await recordAiApplyAgentRun({ automationId: AUTOMATION_ID,
      applicationId: context.applicationId, candidateId: context.candidateId, mode: setting.mode,
      promptVersion: "destination-resolver-v1", outcome: "skipped",
      summary: { status: resolution.status, method: resolution.method, diagnostic: resolution.diagnostic, candidateCount: 0 },
      provider: "deterministic", model: "destination-resolver-v1", latencyMs: Date.now() - startedAt });
    return { mode: setting.mode, outcome: "skipped" as const, runId, selected: null };
  }

  if (resolution.status === "resolved" && resolution.selected) {
    const runId = await recordAiApplyAgentRun({ automationId: AUTOMATION_ID,
      applicationId: context.applicationId, candidateId: context.candidateId, mode: setting.mode,
      promptVersion: "destination-resolver-v1", outcome: "ok", confidence: 1,
      summary: { status: "resolved", method: resolution.method, candidateCount: resolution.candidates.length },
      provider: "deterministic", model: "destination-resolver-v1", latencyMs: Date.now() - startedAt });
    const selected = { resolvedUrl: resolution.selected.url, host: resolution.selected.host,
      atsFamily: resolution.selected.atsFamily, method: resolution.method, confidence: 1 };
    if (setting.mode === "suggest" || setting.mode === "auto") {
      const suggestionId = await recordAiApplyAgentSuggestion({ runId, automationId: AUTOMATION_ID,
        applicationId: context.applicationId, candidateId: context.candidateId,
        kind: "destination_resolution", payload: selected,
        evidence: { candidateCount: resolution.candidates.length, method: resolution.method } });
      return { mode: setting.mode, outcome: "ok" as const, runId, suggestionId, selected };
    }
    return { mode: setting.mode, outcome: "ok" as const, runId, selected };
  }

  const candidates = destinationResolverInputForModel(resolution);
  if (!candidates) return { mode: setting.mode, outcome: "skipped" as const, selected: null, rejected: "ambiguous_candidates_out_of_bounds" };
  const modelInput = { candidates };
  const result = await runAiApplyAgent<typeof modelInput, DestinationResolverOutput>({
    automationId: AUTOMATION_ID,
    promptVersion: "destination-resolver-v1",
    input: modelInput,
    candidateId: context.candidateId,
    system: "Select the one link that most clearly opens the actual employer's job application. You may use only candidateIndex from the supplied list. Never choose a job board, aggregator, LinkedIn, or Indeed. If uncertain, return a low confidence choice; a human must approve every destination proposal.",
    buildUserText: value => JSON.stringify(value),
    responseSchema: {
      type: "object", additionalProperties: false,
      required: ["candidateIndex", "confidence", "reason"],
      properties: { candidateIndex: { type: "integer", minimum: 0, maximum: 11 },
        confidence: { type: "number", minimum: 0, maximum: 1 }, reason: { type: "string", enum: ["apply_link", "employer_redirect"] } },
    },
    parse: parseDestinationResolverOutput,
    guard: (output, _input) => guardDestinationResolverOutput(output, candidates),
    summarize: output => ({ selected: output.candidateIndex, candidateCount: candidates.length }),
    confidence: output => output.confidence,
    suggestionKind: "destination_resolution",
    suggestionPayload: output => {
      const selected = resolution.candidates[output.candidateIndex];
      return { resolvedUrl: selected.url, host: selected.host, atsFamily: selected.atsFamily,
        method: "model", confidence: output.confidence };
    },
    evidence: output => ({ candidateCount: candidates.length, reason: output.reason }),
    maxTokens: 300,
    timeoutMs: 12000,
    autoAllowed: false,
    context,
  });
  const selected = result.output ? resolution.candidates[result.output.candidateIndex] ?? null : null;
  return { ...result, selected: selected ? { resolvedUrl: selected.url, host: selected.host, atsFamily: selected.atsFamily,
    method: "model" as const, confidence: result.output!.confidence } : null };
}
