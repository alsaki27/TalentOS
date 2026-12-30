// Lets the CRM use TalentOS's OpenCode accounts without ever holding their keys.
//
// The CRM sends an ordinary OpenAI-style chat request. TalentOS picks an enabled
// OpenCode account that is not cooling down, over its limits or used up, starting
// with the one that has the most allowance left, and moves to the next account
// when one is refused. Prompts and answers are not stored here.

import { checkKeyLimits, classifyAiErrorCode, isKeyHealthBlocked, recordUsageEvent } from "@/lib/ai/routing";
import {
  getAiKeyWithDecryptedKey, listEnabledAiKeys, recordAiKeyFailure, recordAiKeySuccess, type AiApiKeyMetadata,
} from "@/server/repositories/aiKeyRepository";
import { belongsToOpenCode, USAGE_WINDOWS, type StoredUsage } from "@/server/services/openCodeUsageService";

export const CRM_AI_AUTOMATION_ID = "crm_ai_gateway";

const GO_BASE_URL = "https://opencode.ai/zen/go/v1";
// The CRM gives up after 90 seconds, so answer it before that.
const TOTAL_TIMEOUT_MS = 85_000;
// Server errors are usually an OpenCode outage, not one account's problem.
const MAX_SERVER_ERRORS = 2;
const UNKNOWN_USED_PERCENT = 50;

const FORWARDED_FIELDS = [
  "model", "messages", "temperature", "max_tokens", "stream", "stream_options", "reasoning_effort", "response_format",
] as const;

export interface CrmChatRequest {
  model: string;
  messages: unknown[];
  stream?: boolean;
  [field: string]: unknown;
}

export function parseCrmChatRequest(body: unknown): CrmChatRequest | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const input = body as Record<string, unknown>;
  if (typeof input.model !== "string" || !/^[\w.:/-]{1,100}$/.test(input.model)) return null;
  if (!Array.isArray(input.messages) || input.messages.length === 0) return null;
  const request: Record<string, unknown> = {};
  for (const field of FORWARDED_FIELDS) if (input[field] !== undefined) request[field] = input[field];
  return request as CrmChatRequest;
}

/** The fullest window decides: an account at 100% for the week cannot be used today. */
export function usedPercent(key: Pick<AiApiKeyMetadata, "provider_config">, nowMs = Date.now()): number {
  const usage = key.provider_config?.go_usage as StoredUsage | undefined;
  const open = USAGE_WINDOWS.flatMap((name) => {
    const window = usage?.windows?.[name];
    if (!window) return [];
    // A window that has reset since the last check is empty again.
    return [window.resetsAt && Date.parse(window.resetsAt) <= nowMs ? 0 : window.usedPercent];
  });
  return open.length ? Math.max(...open) : UNKNOWN_USED_PERCENT;
}

function chatUrl(baseUrl: string | null): string {
  const base = baseUrl?.trim().replace(/\/+$/, "");
  // Older key rows point at a host that rejects Go requests.
  const legacy = !base || new URL(base).hostname === "api.opencode.ai";
  return `${legacy ? GO_BASE_URL : base}/chat/completions`;
}

function errorResponse(status: number, message: string): Response {
  return Response.json({ error: { message } }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function forwardCrmChat(request: CrmChatRequest, session: string): Promise<Response> {
  const keys = (await listEnabledAiKeys())
    .filter((key) => key.provider === "opencode" && belongsToOpenCode(key) && !isKeyHealthBlocked(key))
    .map((key) => ({ key, used: usedPercent(key) }))
    .filter(({ used }) => used < 100)
    .sort((a, b) => a.used - b.used);

  const signal = AbortSignal.timeout(TOTAL_TIMEOUT_MS);
  let attempt = 0;
  let serverErrors = 0;

  for (const { key } of keys) {
    const row = await getAiKeyWithDecryptedKey(key.id);
    if (!row || !(await checkKeyLimits(row)).allowed) continue;
    attempt += 1;
    const startedAt = Date.now();
    const record = (
      outcome: "success" | "failure" | "timeout",
      details: { errorCode?: string | null; errorMessage?: string; inputTokens?: number; outputTokens?: number } = {},
    ) => recordUsageEvent({
      automationId: CRM_AI_AUTOMATION_ID, aiKeyId: row.id, provider: "opencode", model: request.model, outcome,
      latencyMs: Date.now() - startedAt,
      inputTokens: details.inputTokens ?? null, outputTokens: details.outputTokens ?? null,
      errorMessage: details.errorMessage ?? null, errorCode: details.errorCode ?? null,
      userId: null, workflowId: null, applicationId: null, attemptNumber: attempt, routeRank: null,
    });

    let response: Response;
    let text = "";
    try {
      response = await fetch(chatUrl(row.base_url), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${row.decrypted_key}`,
          "Content-Type": "application/json",
          "User-Agent": "TalentOS-AI-Router/1.0",
          "x-opencode-session": session,
        },
        body: JSON.stringify(request),
        redirect: "manual",
        signal,
      });
      if (!(response.ok && request.stream)) text = await response.text();
    } catch (error) {
      const errorCode = classifyAiErrorCode(error) ?? "server_error";
      await record(errorCode === "timeout" ? "timeout" : "failure", { errorCode, errorMessage: "OpenCode did not answer." });
      if (errorCode === "timeout") return errorResponse(504, "OpenCode did not answer in time.");
      if (++serverErrors >= MAX_SERVER_ERRORS) break;
      continue;
    }

    if (response.ok) {
      await recordAiKeySuccess(row.id).catch(() => {});
      if (request.stream) {
        await record("success");
        return new Response(response.body, {
          status: 200,
          headers: { "Content-Type": response.headers.get("content-type") ?? "text/event-stream", "Cache-Control": "no-store" },
        });
      }
      let usage: { prompt_tokens?: number; completion_tokens?: number } | undefined;
      try { usage = JSON.parse(text)?.usage; } catch { /* the CRM reports an unreadable answer itself */ }
      await record("success", { inputTokens: usage?.prompt_tokens, outputTokens: usage?.completion_tokens });
      return new Response(text, {
        status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    }

    // The body can echo the credential, so it is cleaned before it is stored or returned.
    const message = `OpenCode API error (${response.status}): ${text.replaceAll(row.decrypted_key, "[REDACTED]").slice(0, 500)}`;
    const errorCode = classifyAiErrorCode(new Error(message));
    await record("failure", { errorCode, errorMessage: message });

    if (errorCode === "rate_limit" || errorCode === "billing_error" || errorCode === "auth_error") {
      await recordAiKeyFailure(row.id, message).catch(() => {});
    } else if (errorCode === "server_error") {
      if (++serverErrors >= MAX_SERVER_ERRORS) break;
    } else if (errorCode !== "model_unavailable") {
      // The request itself was refused; another account would refuse it too.
      return errorResponse(response.status >= 400 ? response.status : 502, message);
    }
  }

  return serverErrors > 0
    ? errorResponse(502, "OpenCode is not answering.")
    : errorResponse(503, "No TalentOS OpenCode account has allowance left right now.");
}
