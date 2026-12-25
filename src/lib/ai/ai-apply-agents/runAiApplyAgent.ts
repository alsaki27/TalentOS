import { assertNotTruncated, callWithUsageTracking, type CallContext } from "@/lib/ai/routing";
import { textOf } from "@/lib/ai/provider";
import { verificationTrigger } from "./secondOpinion";
import { verifyIndependently, type VerificationRecord } from "./verifyIndependently";
import {
  getAiApplyAgentSetting,
  isAutoAllowed,
  isAutoModeApproved,
  type AiApplyAgentId,
  type AiApplyAgentMode,
} from "@/server/services/aiApplyAgents/aiApplyAgentSettings";
import {
  recordAiApplyAgentRun,
  recordAiApplyAgentSuggestion,
  type AiApplyAgentOutcome,
} from "@/server/services/aiApplyAgents/aiApplySuggestions";
import { getPromptChoice } from "@/server/services/aiApplyAgents/promptVersioning";
import { backgroundDispatch } from "@/server/lib/waitUntil";

export type AgentParseResult<O> = O | { error: string };
export type AgentGuardResult<O> = O | { reject: string };

export interface RunAiApplyAgentOptions<I, O> {
  automationId: AiApplyAgentId;
  promptVersion: string;
  /** Other prompts by version, for agents whose live version can be changed in settings. */
  versions?: Record<string, string>;
  input: I;
  candidateId?: string | null;
  system: string;
  buildUserText(input: I): string;
  responseSchema: Record<string, unknown>;
  parse(raw: string): AgentParseResult<O>;
  guard(output: O, input: I): AgentGuardResult<O>;
  summarize(output: O): Record<string, unknown>;
  /** What two runs must share to count as the same answer. Defaults to the suggestion payload. */
  decisionKey?(output: O): unknown;
  confidence?(output: O): number | null;
  suggestionKind?: string;
  suggestionPayload?(output: O): Record<string, unknown>;
  evidence?(output: O): Record<string, unknown>;
  /** Trusted event/message linkage; callers must derive these values from database rows. */
  suggestionSource?: {
    requestId?: string | null;
    emailCommunicationId?: string | null;
    questionIndex?: number | null;
  };
  maxTokens: number;
  timeoutMs: number;
  autoAllowed?: boolean;
  /** The leased worker uses the output at once, so there is no suggestion for staff to decide. */
  actsInLease?: boolean;
  verificationLease?: { id: string; rounds: number; minutes: number };
  /** Existing, narrowly-scoped business action. Never point this at a submit path. */
  applyAuto?(output: O, context: { runId: string; confidence: number | null }): Promise<void>;
  context?: CallContext;
}

export interface RunAiApplyAgentResult<O> {
  mode: AiApplyAgentMode | "off";
  output: O | null;
  outcome: AiApplyAgentOutcome;
  runId?: string;
  suggestionId?: string;
  rejected?: string;
  provider?: string;
  model?: string | null;
  verification?: VerificationRecord;
}

/** One run in this many is also sent to the challenger prompt. */
const CHALLENGER_SHARE = 0.25;

/** Shared, fail-closed runner for all AI Apply agents. Shadow mode never writes a suggestion or invokes applyAuto. */
export async function runAiApplyAgent<I, O>(
  options: RunAiApplyAgentOptions<I, O>,
): Promise<RunAiApplyAgentResult<O>> {
  if (!options.versions || options.context?.benchmarkMode) return runLive(options);
  const choice = await getPromptChoice(options.automationId);
  const prompts: Record<string, string> = { ...options.versions, [options.promptVersion]: options.system };
  const version = choice?.live && prompts[choice.live] ? choice.live : options.promptVersion;
  const chosen = { ...options, promptVersion: version, system: prompts[version] };
  const result = await runLive(chosen);
  const challenger = choice?.challenger;
  // Freefall answers inside a worker's lease, and so do other actsInLease agents.
  if (challenger && challenger !== version && prompts[challenger] && !options.actsInLease &&
      options.automationId !== "ai_apply_freefall" && result.runId && result.mode !== "off" &&
      result.outcome !== "route_error" && Math.random() < CHALLENGER_SHARE) {
    // In the background: people and the outbox deadline never wait for a trial.
    backgroundDispatch(runChallenger({ ...options, promptVersion: challenger, system: prompts[challenger] }, result).catch(() => {}));
  }
  return result;
}

/** Records what the challenger would have said, and uses it for nothing else. */
async function runChallenger<I, O>(options: RunAiApplyAgentOptions<I, O>, live: RunAiApplyAgentResult<O>): Promise<void> {
  const startedAt = Date.now();
  const response = await callWithUsageTracking(
    options.automationId,
    // Not the live call's signal: that deadline is over once its caller has an answer.
    { ...options.context, signal: undefined, promptVersion: options.promptVersion, maxProviderAttempts: 1 },
    async (provider) => {
      const completion = await provider.send({
        system: options.system,
        messages: [{ role: "user", content: [{ type: "text", text: options.buildUserText(options.input) }] }],
        tools: [], temperature: 0, maxTokens: options.maxTokens, timeoutMs: Math.min(options.timeoutMs, 15_000),
        responseSchema: options.responseSchema, responseMimeType: "application/json",
      });
      assertNotTruncated(completion, options.automationId);
      return textOf(completion.content);
    },
  );
  const parsed = options.parse(response.result);
  const guarded = isParseError(parsed) ? null : options.guard(parsed, options.input);
  const output = guarded !== null && !isGuardRejection(guarded) ? guarded : null;
  const decision = (value: O) => JSON.stringify(options.decisionKey?.(value) ?? options.suggestionPayload?.(value) ?? options.summarize(value));
  await recordAiApplyAgentRun({
    automationId: options.automationId, applicationId: options.context?.applicationId ?? null,
    candidateId: options.candidateId ?? null, mode: "shadow", promptVersion: options.promptVersion,
    outcome: output ? "ok" : guarded === null ? "parse_error" : "guard_rejected",
    summary: { challengerOf: live.runId, same: output !== null && live.output !== null && decision(output) === decision(live.output) },
    provider: response.providerName, model: response.model,
    inputTokens: response.inputTokens, outputTokens: response.outputTokens, latencyMs: Date.now() - startedAt,
  });
}

async function runLive<I, O>(
  options: RunAiApplyAgentOptions<I, O>,
): Promise<RunAiApplyAgentResult<O>> {
  const setting = await getAiApplyAgentSetting(options.automationId);
  if (setting.mode === "off") return { mode: "off", output: null, outcome: "skipped" };
  if (setting.mode === "auto" && (!isAutoAllowed(options.automationId) || options.autoAllowed === false)) {
    return recordFailure(options, setting.mode, "guard_rejected", "auto_mode_not_allowed");
  }
  if (setting.mode === "auto" && !isAutoModeApproved(options.automationId)) {
    return recordFailure(options, setting.mode, "guard_rejected", "auto_mode_not_owner_approved");
  }

  const startedAt = Date.now();
  let latest: { providerName: string; model: string | null; inputTokens: number | null; outputTokens: number | null } | undefined;
  let output: O | null = null;
  let rejection: string | undefined;
  let outcome: AiApplyAgentOutcome = "parse_error";
  let verification: VerificationRecord | undefined;

  for (let parseAttempt = 0; parseAttempt < 2; parseAttempt++) {
    try {
      const response = await callWithUsageTracking(
        options.automationId,
        { ...options.context, promptVersion: options.promptVersion,
          maxProviderAttempts: Math.max(1, Math.min(4, options.context?.maxProviderAttempts ?? 2)) },
        async (provider) => {
          const completion = await provider.send({
            system: options.system,
            messages: [{ role: "user", content: [{ type: "text", text: options.buildUserText(options.input) }] }],
            tools: [],
            temperature: 0,
            maxTokens: options.maxTokens,
            timeoutMs: options.timeoutMs,
            signal: options.context?.signal,
            responseSchema: options.responseSchema,
            responseMimeType: "application/json",
          });
          assertNotTruncated(completion, options.automationId);
          return textOf(completion.content);
        },
      );
      latest = response;
      const parsed = options.parse(response.result);
      if (isParseError(parsed)) {
        if (parseAttempt === 0) continue;
        outcome = "parse_error";
        rejection = "parse_error";
        break;
      }
      const guarded = options.guard(parsed, options.input);
      const canVerify = setting.mode === "suggest" && !options.context?.benchmarkMode && !options.context?.aiApplyVerification;
      if (isGuardRejection(guarded)) {
        rejection = safeReason(guarded.reject);
        outcome = "guard_rejected";
        if (canVerify && options.automationId === "ai_apply_form_navigator" && guarded.reject === "insufficient_confidence") {
          const checked = await verifyIndependently(options, response.model, startedAt, parsed, "uncertain", true);
          verification = checked.verification;
          if (checked.output) {
            output = checked.output;
            outcome = "ok";
            rejection = undefined;
          }
        }
      } else {
        output = guarded;
        outcome = "ok";
        if (canVerify) {
          const trigger = verificationTrigger(options.automationId, options.input, parsed, guarded);
          if (trigger) {
            const checked = await verifyIndependently(options, response.model, startedAt, guarded, trigger);
            output = checked.output;
            verification = checked.verification;
            if (!output) { rejection = "unconfirmed_by_verifier"; outcome = "guard_rejected"; }
          }
        }
      }
      break;
    } catch {
      output = null;
      outcome = "route_error";
      rejection = "provider_error";
      break;
    }
  }

  const confidence = output ? boundedConfidence(options.confidence?.(output) ?? null) : null;
  const runId = await recordAiApplyAgentRun({
    automationId: options.automationId,
    applicationId: options.context?.applicationId ?? null,
    candidateId: options.candidateId ?? null,
    mode: setting.mode,
    promptVersion: options.promptVersion,
    outcome,
    confidence,
    summary: { ...(output ? safeSummary(options.summarize(output)) : { reason: rejection ?? outcome }),
      ...(verification && { verification: verification.status, checkReason: verification.trigger, verifierRunId: verification.runId }) },
    provider: latest?.providerName ?? null,
    model: latest?.model ?? null,
    inputTokens: latest?.inputTokens ?? null,
    outputTokens: latest?.outputTokens ?? null,
    latencyMs: Date.now() - startedAt,
  });

  // An abstention belongs in the audit trail. An empty draft cannot be opened
  // or approved and would mask the ordinary unanswered question in the desk.
  // Likewise, a posting that passed the screen leaves staff nothing to decide.
  const abstained = (options.automationId === "ai_apply_answer_drafter" &&
    (output as { needsCandidate?: boolean } | null)?.needsCandidate === true) ||
    (options.automationId === "ai_apply_posting_screener" && (output as { verdict?: string } | null)?.verdict === "pass");
  if (outcome !== "ok" || !output || setting.mode === "shadow" || abstained || options.actsInLease) {
    return { mode: setting.mode, output, outcome, runId, ...(verification && { verification }), ...(rejection ? { rejected: rejection } : {}) };
  }

  const confidencePasses = setting.auto_min_confidence === null ||
    (confidence !== null && confidence >= Number(setting.auto_min_confidence));
  if (setting.mode === "auto" && options.applyAuto && confidencePasses) {
    await options.applyAuto(output, { runId, confidence });
    return { mode: setting.mode, output, outcome, runId, provider: latest?.providerName, model: latest?.model };
  }

  if (setting.mode === "suggest" || setting.mode === "auto") {
    if (!options.suggestionKind || !options.suggestionPayload) {
      return { mode: setting.mode, output, outcome, runId, rejected: "suggestion_contract_missing" };
    }
    const suggestionId = await recordAiApplyAgentSuggestion({
      runId,
      automationId: options.automationId,
      applicationId: options.context?.applicationId ?? null,
      candidateId: options.candidateId ?? null,
      sourceRequestId: options.suggestionSource?.requestId,
      sourceEmailCommunicationId: options.suggestionSource?.emailCommunicationId,
      sourceQuestionIndex: options.suggestionSource?.questionIndex,
      kind: options.suggestionKind,
      payload: safeSuggestionRecord(options.suggestionPayload(output), options.automationId),
      evidence: safeSuggestionRecord(options.evidence?.(output) ?? {}, options.automationId),
    });
    return { mode: setting.mode, output, outcome, runId, suggestionId, provider: latest?.providerName, model: latest?.model,
      ...(verification && { verification }) };
  }
  return { mode: setting.mode, output, outcome, runId, provider: latest?.providerName, model: latest?.model };
}

function isParseError<O>(value: AgentParseResult<O>): value is { error: string } {
  return typeof value === "object" && value !== null && "error" in value;
}

function isGuardRejection<O>(value: AgentGuardResult<O>): value is { reject: string } {
  return typeof value === "object" && value !== null && "reject" in value;
}

function boundedConfidence(value: number | null): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

export function redactAiApplySummary(summary: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(summary).slice(0, 24)) {
    if (/email|password|token|secret|url|body|resume|phone|answer|value|quote|text|message|content|name|address|question/i.test(key)) continue;
    if (typeof value === "string") safe[key] = redactText(value).slice(0, 500);
    else if (typeof value === "number" || typeof value === "boolean" || value === null) safe[key] = value;
    else if (Array.isArray(value)) safe[key] = value.slice(0, 20).filter((entry) => ["string", "number", "boolean"].includes(typeof entry)).map((entry) => typeof entry === "string" ? redactText(entry).slice(0, 300) : entry);
  }
  return safe;
}

function safeSummary(summary: Record<string, unknown>): Record<string, unknown> {
  return redactAiApplySummary(summary);
}

function safeSuggestionRecord(record: Record<string, unknown>, agent: AiApplyAgentId): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record).slice(0, 32)) {
    if (/password|token|secret|reset.?link|credential/i.test(key)) continue;
    if (agent === "ai_apply_review_checker" && key === "checks" && Array.isArray(value)) {
      // The review guard computes these statuses and notes locally. Preserve
      // its whole bounded checklist without copying other model fields.
      safe[key] = value.slice(0, 80).flatMap(entry => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
        const { itemKey, displayedLabel, status, note } = entry as Record<string, unknown>;
        if (typeof itemKey !== "string" || !itemKey.trim() || itemKey.length > 120 ||
            !(displayedLabel === null || (typeof displayedLabel === "string" && displayedLabel.length <= 240)) ||
            typeof status !== "string" || !["ok", "mismatch", "missing", "unusual"].includes(status) ||
            typeof note !== "string" || note.length > 300) return [];
        return [{ itemKey, displayedLabel, status, note }];
      });
    } else if (typeof value === "string") safe[key] = value.slice(0, 1200);
    else if (typeof value === "number" || typeof value === "boolean" || value === null) safe[key] = value;
    else if (Array.isArray(value)) safe[key] = value.slice(0, 32).flatMap((entry) => {
      if (["string", "number", "boolean"].includes(typeof entry)) return [typeof entry === "string" ? entry.slice(0, 1200) : entry];
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
      // Review prefill requires the guarded source records. Only preserve
      // the three bounded citation fields, never other model-supplied keys.
      if (agent === "ai_apply_answer_drafter" && key === "sources") {
        const { type, ref, quote } = entry as Record<string, unknown>;
        if (typeof type !== "string" || !["fact", "resume", "submission_history"].includes(type) ||
            typeof ref !== "string" || !ref.trim() || ref.length > 120 ||
            typeof quote !== "string" || !quote.trim() || quote.length > 500) return [];
        return [{ type, ref, quote }];
      }
      if (agent !== "ai_apply_fact_reply_parser") return [];
      const item: Record<string, string | number | boolean | null> = {};
      for (const [field, fieldValue] of Object.entries(entry as Record<string, unknown>).slice(0, 12)) {
        if (!/^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(field) || /password|token|secret|reset.?link|credential/i.test(field)) continue;
        if (typeof fieldValue === "string") item[field] = fieldValue.slice(0, 1200);
        else if (typeof fieldValue === "number" && Number.isFinite(fieldValue)) item[field] = fieldValue;
        else if (typeof fieldValue === "boolean" || fieldValue === null) item[field] = fieldValue;
      }
      return [item];
    });
  }
  return safe;
}

function redactText(value: string): string {
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/https?:\/\/\S+/gi, "[redacted-url]")
    .replace(/\b(?:\+?\d[\d ().-]{7,}\d)\b/g, "[redacted-number]");
}

function safeReason(value: string): string {
  return value.replace(/[\r\n\t]+/g, " ").slice(0, 160);
}

async function recordFailure<I, O>(
  options: RunAiApplyAgentOptions<I, O>, mode: AiApplyAgentMode, outcome: AiApplyAgentOutcome, rejected: string,
): Promise<RunAiApplyAgentResult<O>> {
  const runId = await recordAiApplyAgentRun({
    automationId: options.automationId, applicationId: options.context?.applicationId ?? null,
    candidateId: options.candidateId ?? null,
    mode, promptVersion: options.promptVersion, outcome, summary: { reason: rejected }, latencyMs: 0,
  });
  return { mode, output: null, outcome, runId, rejected };
}
