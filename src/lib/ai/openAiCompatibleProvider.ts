// src/lib/ai/openAiCompatibleProvider.ts
// Shared request/response conversion for any provider that speaks the OpenAI
// chat-completions wire format (tool calls in a separate `tool_calls` array with
// stringified arguments, tool results as their own `role: "tool"` messages).
// NVIDIA, OpenAI itself, and GLM (Zhipu's open.bigmodel.cn endpoint) all use this
// exact shape - factored out here instead of tripling the same conversion logic
// across nvidiaProvider.ts/openaiProvider.ts/glmProvider.ts.

import { AiContentBlock, AiMessage, AiProvider, AiResponse, AiTool, requestSignal, textOf, toolUsesOf } from "@/lib/ai/provider";

interface OpenAiMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

export function toOpenAiMessages(messages: AiMessage[]): OpenAiMessage[] {
  const out: OpenAiMessage[] = [];

  for (const m of messages) {
    const toolResults = m.content.filter((b) => b.type === "tool_result") as
      { type: "tool_result"; toolUseId: string; content: string }[];

    if (toolResults.length > 0) {
      for (const tr of toolResults) {
        out.push({ role: "tool", tool_call_id: tr.toolUseId, content: tr.content });
      }
      continue;
    }

    if (m.role === "assistant") {
      const text = textOf(m.content);
      const toolUses = toolUsesOf(m.content);
      const message: OpenAiMessage = { role: "assistant", content: text || null };
      if (toolUses.length > 0) {
        message.tool_calls = toolUses.map((t) => ({
          id: t.id,
          type: "function",
          function: { name: t.name, arguments: JSON.stringify(t.input) },
        }));
      }
      out.push(message);
    } else {
      out.push({ role: "user", content: textOf(m.content) });
    }
  }

  return out;
}

export function toOpenAiTools(tools: AiTool[]) {
  return tools.map((t) => ({
    type: "function" as const,
    function: { name: t.name, description: t.description, parameters: t.inputSchema },
  }));
}

export function fromOpenAiChoice(choice: any, usage?: any): AiResponse {
  const message = choice.message ?? {};
  const content: AiContentBlock[] = [];

  if (message.content) content.push({ type: "text", text: message.content });

  for (const call of message.tool_calls ?? []) {
    let input: Record<string, unknown> = {};
    try { input = JSON.parse(call.function.arguments || "{}"); } catch { /* malformed args from the model — treat as empty input */ }
    content.push({ type: "tool_use", id: call.id, name: call.function.name, input });
  }

  const stopReason = choice.finish_reason === "tool_calls" ? "tool_use" : choice.finish_reason === "length" ? "max_tokens" : "end_turn";
  const tokenUsage = usage ? { input_tokens: usage.prompt_tokens ?? 0, output_tokens: usage.completion_tokens ?? 0 } : undefined;
  return { content, stopReason, usage: tokenUsage };
}

export interface OpenAiCompatibleConfig {
  apiUrl: string;
  apiKey: string;
  model: string;
  maxTokens?: number;
  temperature?: number;
  extraBody?: Record<string, unknown>;
  extraHeaders?: Record<string, string>;
  errorLabel: string; // e.g. "OpenAI API", "GLM API" — used in thrown error messages
}

/**
 * Mirrors googleVertexProxyProvider.ts's response_format construction - the
 * same shape, because this is the actual OpenAI Chat Completions convention
 * that Vertex's own proxy already speaks. Confirmed live against OpenCode's
 * chat-completions endpoint (both json_schema/strict and json_object return
 * 200 with clean, fence-free JSON; the baseline call with neither wraps its
 * output in a markdown fence that the caller then has to strip).
 *
 * Every hand-written schema in jsonSchemas.ts is already written to strict
 * mode's requirements (every property in `required`, `additionalProperties:
 * false` on every object, including nested ones - see that file's own doc
 * comment) - so json_schema/strict is always safe to request wherever a
 * caller passes responseSchema.
 *
 * Purely additive: a caller that doesn't pass responseSchema/responseMimeType
 * (every agent except the resume-pipeline's three) gets no response_format
 * field at all, identical to before this function existed.
 */
export function buildOpenAiResponseFormat(
  responseSchema?: Record<string, unknown>,
  responseMimeType?: string | null,
): Record<string, unknown> | undefined {
  if (responseSchema) {
    return { type: "json_schema", json_schema: { name: "talentos_output", schema: responseSchema, strict: true } };
  }
  if (responseMimeType === "application/json") {
    return { type: "json_object" };
  }
  return undefined;
}

export function createOpenAiCompatibleProvider(config: OpenAiCompatibleConfig): AiProvider {
  return {
    async send({ system, messages, tools, temperature, maxTokens, timeoutMs, signal, responseSchema, responseMimeType, reasoningEffort }) {
      var controller = new AbortController();
      var timer: ReturnType<typeof setTimeout> | undefined;
      if (timeoutMs && timeoutMs > 0) {
        timer = setTimeout(function () { controller.abort(); }, timeoutMs);
      }
      try {
      const res = await fetch(config.apiUrl, {
        signal: requestSignal(controller, signal),
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          ...config.extraHeaders,
        },
        body: JSON.stringify({
          model: config.model,
          messages: [{ role: "system", content: system }, ...toOpenAiMessages(messages)],
          // 8192 (not higher, unlike the Gemini path) - this fallback covers
          // whatever provider is configured behind "OpenAI-compatible" (self-
          // hosted models, Groq, OpenRouter, etc.), whose real output ceilings
          // vary and aren't documented here the way Gemini's 65536 is; 8192 is
          // the broadly-safe value already proven to work across every other
          // provider in this app, without risking a hard 400 on a backend
          // with a genuinely smaller max.
          max_tokens: maxTokens ?? config.maxTokens ?? 8192,
          temperature: temperature ?? config.temperature ?? 0.4,
          stream: false,
          ...config.extraBody,
          // Sent only when a caller asks: not every backend accepts it.
          ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
          ...(tools.length > 0 ? { tools: toOpenAiTools(tools) } : {}),
          ...(() => {
            const responseFormat = buildOpenAiResponseFormat(responseSchema, responseMimeType);
            return responseFormat ? { response_format: responseFormat } : {};
          })(),
        }),
      });

      if (!res.ok) {
        const body = await res.text();
        throw new Error(`${config.errorLabel} error (${res.status}): ${body}`);
      }

      const data = await res.json();
      const choice = data.choices?.[0];
      if (!choice) throw new Error(`${config.errorLabel} returned no choices.`);
      return fromOpenAiChoice(choice, data.usage);
    } finally {
      if (timer) clearTimeout(timer);
    }
    },
  };
}
