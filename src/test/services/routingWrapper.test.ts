import { readFileSync } from "node:fs";
// Hard test: callWithUsageTracking wrapper, getProviderForAutomation error paths.
// Mocks the DB and provider construction so no real AI calls are made.

import { describe, it, expect, vi, beforeEach } from "vitest";

// These tests exercise route fallback behavior with mocked Neon key metadata.
const mockQuery = vi.fn().mockResolvedValue([]);
const mockQueryOne = vi.fn().mockResolvedValue(null);
const mockExecute = vi.fn().mockResolvedValue({ rowCount: 1 });
const mockListEnabledAiKeys = vi.fn().mockResolvedValue([]);
const mockGetAiKeyWithDecryptedKey = vi.fn().mockResolvedValue(null);
const mockRecordAiKeySuccess = vi.fn().mockResolvedValue(undefined);
const mockRecordAiKeyFailure = vi.fn().mockResolvedValue(undefined);
const mockBuildProviderFromDbKey = vi.fn().mockReturnValue(null);
const mockGetAiRuntimeConfig = vi.fn().mockResolvedValue({ active_routing_state_id: null, allow_unrouted_fallback: true });
// routing.ts's last-resort step (getProviderForAutomation, step 4) calls
// getActiveProviderWithFallback from @/server/services/aiProvider directly -
// not getActiveProviderAsync from @/lib/ai/index (that function isn't
// imported by routing.ts at all). The mock previously only stubbed the
// unused one, so every test actually fell through to the real
// getActiveProviderWithFallback, which isn't mocked at all - "No export is
// defined" from vitest, masking whatever each test's scenario intended.
const mockGetActiveProviderWithFallback = vi.fn().mockResolvedValue(null);

// Mock Neon
vi.mock("@/server/db/neon", () => ({
  query: mockQuery,
  queryOne: mockQueryOne,
  execute: mockExecute,
}));

// Mock aiKeyRepository
vi.mock("@/server/repositories/aiKeyRepository", () => ({
  listEnabledAiKeys: mockListEnabledAiKeys,
  getAiKeyWithDecryptedKey: mockGetAiKeyWithDecryptedKey,
  recordAiKeySuccess: mockRecordAiKeySuccess,
  recordAiKeyFailure: mockRecordAiKeyFailure,
  isKeyCoolingDown: (key: any) => {
    if (key.provider === "google_vertex_proxy") return false;
    if (key.status !== "rate_limited" && key.status !== "quota_exhausted") return false;
    const explicitUntil = key.cooldown_until ? Date.parse(key.cooldown_until) : Number.NaN;
    if (Number.isFinite(explicitUntil)) return Date.now() < explicitUntil;
    const failedAt = key.last_failure_at ? Date.parse(key.last_failure_at) : Number.NaN;
    return Number.isFinite(failedAt) && Date.now() - failedAt < 15 * 60_000;
  },
}));

vi.mock("@/server/repositories/aiRuntimeConfigRepository", () => ({
  getAiRuntimeConfig: mockGetAiRuntimeConfig,
}));

// Mock aiProvider
vi.mock("@/server/services/aiProvider", () => ({
  buildProviderFromDbKey: mockBuildProviderFromDbKey,
  getActiveProviderWithFallback: mockGetActiveProviderWithFallback,
}));

describe("callWithUsageTracking error paths", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockReset().mockResolvedValue([]);
    mockQueryOne.mockReset().mockResolvedValue(null);
    mockExecute.mockReset().mockResolvedValue({ rowCount: 1 });
    mockListEnabledAiKeys.mockReset().mockResolvedValue([]);
    mockGetAiKeyWithDecryptedKey.mockReset().mockResolvedValue(null);
    mockRecordAiKeySuccess.mockReset().mockResolvedValue(undefined);
    mockRecordAiKeyFailure.mockReset().mockResolvedValue(undefined);
    mockBuildProviderFromDbKey.mockReset().mockReturnValue(null);
    mockGetAiRuntimeConfig.mockReset().mockResolvedValue({ active_routing_state_id: null, allow_unrouted_fallback: true });
    mockGetActiveProviderWithFallback.mockReset().mockResolvedValue(null);
  });

  it("restricts independent AI Apply checks to an enabled Qwen fallback on the agent", async () => {
    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    const rows = ["glm-5.3-flash","qwen3.7-plus"].map((model_override,i)=>({
      id: "r"+i, automation_id:"ai_apply_answer_drafter", provider:"opencode", ai_key_id:null,
      rank:i+1, is_enabled:true, model_override }));
    mockQuery.mockImplementation(async sql => sql.includes("ai_automation_routes") ? rows : []);
    const entry = {id:"test",provider:"opencode",status:"working",is_enabled:true};
    mockListEnabledAiKeys.mockResolvedValue([entry]);
    mockGetAiKeyWithDecryptedKey.mockResolvedValue({...entry,decrypted_key:"fixture"});
    mockBuildProviderFromDbKey.mockReturnValue({send:vi.fn()});
    const check = () => callWithUsageTracking("ai_apply_answer_drafter", {aiApplyVerification:true}, async () => "ok");
    expect(await check()).toMatchObject({model:"qwen3.7-plus",routeRank:2});
    expect(mockBuildProviderFromDbKey.mock.calls[0][8]).toEqual("ai_apply_qwen");
    rows[1].is_enabled=false;
    await expect(check()).rejects.toThrow();
    expect(mockGetActiveProviderWithFallback).not.toHaveBeenCalled();
    expect(mockBuildProviderFromDbKey).toHaveBeenCalledTimes(1);
    await expect(callWithUsageTracking("chat_assistant",{aiApplyVerification:true},async()=>"no")).rejects.toThrow();
  });

  // The auditor and the normaliser went live without this, and every finding was dropped.
  it("lets every agent that asks for a second opinion get one", async () => {
    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    const source = readFileSync("src/lib/ai/ai-apply-agents/secondOpinion.ts", "utf8");
    const agents = [...new Set([...source.matchAll(/case "(ai_apply_[a-z_]+)"/g)].map(match => match[1]))];
    expect(agents).toHaveLength(9);
    const entry = {id:"test",provider:"opencode",status:"working",is_enabled:true};
    mockListEnabledAiKeys.mockResolvedValue([entry]);
    mockGetAiKeyWithDecryptedKey.mockResolvedValue({...entry,decrypted_key:"fixture"});
    mockBuildProviderFromDbKey.mockReturnValue({send:vi.fn()});
    for (const agent of agents) {
      mockQuery.mockImplementation(async sql => sql.includes("ai_automation_routes") ? [{ id:"q", automation_id:agent,
        provider:"opencode", ai_key_id:null, rank:2, is_enabled:true, model_override:"qwen3.7-plus" }] : []);
      expect(await callWithUsageTracking(agent, {aiApplyVerification:true}, async () => "ok")).toMatchObject({model:"qwen3.7-plus"});
    }
  });

  it("throws when no provider can be resolved for an automation", async () => {
    mockGetActiveProviderWithFallback.mockResolvedValue(null);

    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    await expect(
      callWithUsageTracking("nonexistent_automation", undefined, async (provider) => {
        return "result";
      })
    ).rejects.toThrow("No AI provider available");
  });

  it("records usage event on successful call", async () => {
    const mockSend = vi.fn().mockResolvedValue({ content: [], stopReason: "end_turn" });
    mockGetActiveProviderWithFallback.mockResolvedValue({
      provider: { send: mockSend },
      name: "anthropic",
    });

    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    const result = await callWithUsageTracking(
      "chat_assistant",
      { userId: "user-1" },
      async (provider) => {
        return provider.send({ system: "test", messages: [], tools: [] });
      }
    );

    expect(result.result).toBeDefined();
    expect(result.providerName).toBe("anthropic");
    expect(result.aiKeyId).toBeNull();
    expect(mockQueryOne.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO ai_usage_events"))).toBe(true);
  });

  it("records usage event on failed call", async () => {
    mockGetActiveProviderWithFallback.mockResolvedValue({
      provider: { send: vi.fn().mockRejectedValue(new Error("API error")) },
      name: "nvidia",
    });

    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    await expect(
      callWithUsageTracking("chat_assistant", undefined, async (provider) => {
        return provider.send({ system: "test", messages: [], tools: [] });
      })
    ).rejects.toThrow("API error");

    expect(mockQueryOne.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO ai_usage_events"))).toBe(true);
  });

  it("captures every provider send with its exact request, response, and pipeline context", async () => {
    const send = vi.fn()
      .mockResolvedValueOnce({
        content: [{ type: "text", text: "first raw model output" }],
        stopReason: "end_turn",
        usage: { input_tokens: 11, output_tokens: 7 },
      })
      .mockResolvedValueOnce({
        content: [{ type: "text", text: "second raw model output" }],
        stopReason: "end_turn",
        usage: { input_tokens: 13, output_tokens: 9 },
      });
    mockGetActiveProviderWithFallback.mockResolvedValue({
      provider: { send },
      name: "anthropic",
      model: "claude-sonnet-5",
    });
    mockQueryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO ai_call_traces")) {
        return { id: `trace-${mockQueryOne.mock.calls.filter(([query]) => String(query).includes("INSERT INTO ai_call_traces")).length}` };
      }
      if (sql.includes("INSERT INTO ai_usage_events")) return { id: "usage-event-1" };
      return null;
    });

    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    await callWithUsageTracking(
      "application_resume_forge",
      {
        userId: "user-1",
        workflowId: "workflow-1",
        applicationId: "application-1",
        stageRunId: "stage-run-1",
        promptVersion: "resume-forge-v4",
        attemptNumber: 2,
        routingStateId: "routing-state-1",
      },
      async (provider) => {
        await provider.send({
          system: "system prompt one",
          messages: [{ role: "user", content: "first candidate prompt" }],
          tools: [],
          temperature: 0.2,
          maxTokens: 2048,
        });
        return provider.send({
          system: "system prompt two",
          messages: [{ role: "user", content: "second candidate prompt" }],
          tools: [],
          temperature: 0,
          maxTokens: 4096,
        });
      },
    );

    const traceCalls = mockQueryOne.mock.calls.filter(([sql]) => String(sql).includes("INSERT INTO ai_call_traces"));
    expect(traceCalls).toHaveLength(2);
    const firstParams = traceCalls[0][1] as any[];
    const secondParams = traceCalls[1][1] as any[];
    expect(firstParams[6]).toBe("routing-state-1");
    expect(firstParams[8]).toBe("application-1");
    expect(firstParams[9]).toBe("workflow-1");
    expect(firstParams[10]).toBe("stage-run-1");
    expect(firstParams[11]).toBe("resume-forge-v4");
    expect(firstParams[12]).toBe(2);
    expect(firstParams[13]).toBe(1);
    expect(firstParams[14]).toBe(1);
    expect(JSON.parse(firstParams[15]).system).toBe("system prompt one");
    expect(JSON.parse(firstParams[15]).messages[0].content).toBe("first candidate prompt");
    expect(JSON.parse(firstParams[15]).generation.maxTokens).toBe(2048);
    expect(JSON.parse(firstParams[16]).content[0].text).toBe("first raw model output");
    expect(firstParams[17]).toBe("first raw model output");
    expect(secondParams[14]).toBe(2);
    expect(JSON.parse(secondParams[15]).system).toBe("system prompt two");
    expect(JSON.parse(secondParams[16]).content[0].text).toBe("second raw model output");
    expect(mockExecute).toHaveBeenCalledWith(
      "UPDATE ai_call_traces SET usage_event_id = $1 WHERE id = ANY($2::uuid[])",
      ["usage-event-1", ["trace-1", "trace-2"]],
    );
  });

  it("records failed provider requests and redacts credential-shaped error text", async () => {
    mockGetActiveProviderWithFallback.mockResolvedValue({
      provider: { send: vi.fn().mockRejectedValue(new Error("API rejected key sk-12345678901234567890")) },
      name: "anthropic",
      model: "claude-sonnet-5",
    });
    mockQueryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO ai_call_traces")) return { id: "trace-failed" };
      if (sql.includes("INSERT INTO ai_usage_events")) return { id: "usage-failed" };
      return null;
    });

    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    await expect(
      callWithUsageTracking(
        "application_resume_forge",
        { applicationId: "application-1" },
        async (provider) => provider.send({
          system: "private prompt",
          messages: [{ role: "user", content: "private resume" }],
          tools: [],
        }),
      ),
    ).rejects.toThrow("API rejected key");

    const traceCall = mockQueryOne.mock.calls.find(([sql]) => String(sql).includes("INSERT INTO ai_call_traces"));
    expect(traceCall).toBeDefined();
    const params = traceCall![1] as any[];
    expect(params[18]).toBe("failure");
    expect(params[16]).toBeNull();
    expect(params[23]).toContain("[REDACTED_KEY]");
    expect(params[23]).not.toContain("sk-12345678901234567890");
  });

  it("does not fail a working AI call when trace persistence is unavailable", async () => {
    mockGetActiveProviderWithFallback.mockResolvedValue({
      provider: { send: vi.fn().mockResolvedValue({ content: [{ type: "text", text: "usable output" }], stopReason: "end_turn" }) },
      name: "anthropic",
      model: "claude-sonnet-5",
    });
    mockQueryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO ai_call_traces")) {
        throw new Error("trace table temporarily unavailable");
      }
      return null;
    });
    const logSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const { callWithUsageTracking } = await import("@/lib/ai/routing");
      const result = await callWithUsageTracking(
        "application_resume_forge",
        { applicationId: "application-1" },
        async (provider) => provider.send({ system: "system", messages: [], tools: [] }),
      );
      expect(result.result).toBeDefined();
      expect(logSpy).toHaveBeenCalledWith("[ai-call-trace] Failed to persist provider trace:", "trace table temporarily unavailable");
    } finally {
      logSpy.mockRestore();
    }
  });

  it("classifies malformed or schema-invalid model output as retryable output failure", async () => {
    const { classifyAiErrorCode } = await import("@/lib/ai/routing");

    expect(classifyAiErrorCode(new SyntaxError("Unterminated string in JSON"))).toBe("invalid_output");
    expect(classifyAiErrorCode({ name: "ZodError", message: "output schema validation failed" })).toBe("invalid_output");
    expect(classifyAiErrorCode(new Error("429 rate limit"))).toBe("rate_limit");
    expect(classifyAiErrorCode(new Error("The operation was aborted"))).toBe("timeout");
    expect(classifyAiErrorCode(new Error("OpenCode API error (530): tunnel unavailable"))).toBe("server_error");
    expect(classifyAiErrorCode(new Error('OpenCode API error (402): {"message":"Insufficient funds"}'))).toBe("billing_error");
    expect(classifyAiErrorCode(new Error("Payment required: account balance exhausted"))).toBe("billing_error");
    expect(classifyAiErrorCode(new Error('OpenCode API error (403): {"message":"Model access is disabled"}'))).toBe("model_unavailable");
    expect(classifyAiErrorCode(new Error("OpenCode API error (403): invalid credential"))).toBe("auth_error");
  });

  it("passes a named route's model override to the provider and usage metadata", async () => {
    const routedProvider = { send: vi.fn() };
    mockQuery.mockResolvedValueOnce([{
      id: "route-1",
      automation_id: "BaseResume_TO_JobSearchKeyword",
      ai_key_id: null,
      provider: "google_vertex_proxy",
      rank: 1,
      is_enabled: true,
      model_override: "gemini-2.5-pro",
    }]);
    mockListEnabledAiKeys.mockResolvedValueOnce([{ id: "vertex-key", provider: "google_vertex_proxy", status: "working" }]);
    mockGetAiKeyWithDecryptedKey.mockResolvedValueOnce({
      id: "vertex-key", provider: "google_vertex_proxy", decrypted_key: "secret", is_enabled: true,
      status: "working", model: "coding-cheap", base_url: "https://vertex.example.com/v1",
      chat_endpoint: "/chat/completions", custom_headers: null, provider_config: {},
    });
    mockBuildProviderFromDbKey.mockReturnValueOnce(routedProvider);

    const { getProviderForAutomation } = await import("@/lib/ai/routing");
    const resolved = await getProviderForAutomation("BaseResume_TO_JobSearchKeyword");

    expect(mockBuildProviderFromDbKey).toHaveBeenCalledWith(
      "google_vertex_proxy", "secret", "gemini-2.5-pro", "https://vertex.example.com/v1",
      "/chat/completions", null, {}, undefined, undefined
    );
    expect(resolved?.model).toBe("gemini-2.5-pro");
    expect(resolved?.provider).toBe(routedProvider);
  });

  it("rotates across sibling OpenCode keys before leaving the route rank", async () => {
    const providerOne = { send: vi.fn() };
    const providerTwo = { send: vi.fn() };
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("ai_automation_routes")) {
        return [{
          id: "route-1",
          automation_id: "application_resume_forge",
          ai_key_id: "opencode-key-1",
          provider: null,
          rank: 1,
          is_enabled: true,
          model_override: "gpt-5.6-luna",
        }];
      }
      return [];
    });
    mockQueryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("ai_key_pool_cursors")) return { start_index: "0" };
      return null;
    });
    mockListEnabledAiKeys.mockResolvedValue([
      { id: "opencode-key-1", provider: "opencode", priority: 10, created_at: "2026-01-01", status: "working" },
      { id: "opencode-key-2", provider: "opencode", priority: 20, created_at: "2026-01-02", status: "working" },
    ]);
    mockGetAiKeyWithDecryptedKey.mockImplementation(async (id: string) => ({
      id,
      provider: "opencode",
      decrypted_key: id,
      is_enabled: true,
      status: "working",
      model: "deepseek-v4-flash",
      base_url: "https://opencode.example.com/v1",
      chat_endpoint: "/chat/completions",
      custom_headers: null,
      provider_config: {},
    }));
    mockBuildProviderFromDbKey.mockImplementation((_provider: string, key: string) =>
      key === "opencode-key-1" ? providerOne : providerTwo
    );

    const { getProviderForAutomation } = await import("@/lib/ai/routing");
    const first = await getProviderForAutomation("application_resume_forge");
    const second = await getProviderForAutomation(
      "application_resume_forge",
      new Set(["opencode-key-1"]),
    );

    expect(first?.aiKeyId).toBe("opencode-key-1");
    expect(first?.provider).toBe(providerOne);
    expect(second?.aiKeyId).toBe("opencode-key-2");
    expect(second?.provider).toBe(providerTwo);
    expect(second?.routeRank).toBe(1);
  });

  it("benchmarkMode never advances the round-robin pool cursor", async () => {
    // Section 5 fix (2026-09-29): scripts/replay-pipeline-sample.ts must be
    // able to resolve a route repeatedly without perturbing the live cursor
    // that real traffic depends on for fair rotation.
    const providerOne = { send: vi.fn() };
    const providerTwo = { send: vi.fn() };
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("ai_automation_routes")) {
        return [{
          id: "route-1",
          automation_id: "application_resume_forge",
          ai_key_id: "opencode-key-1",
          provider: null,
          rank: 1,
          is_enabled: true,
          model_override: "gpt-5.6-luna",
        }];
      }
      return [];
    });
    mockQueryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("ai_key_pool_cursors")) return { start_index: "0" };
      return null;
    });
    mockListEnabledAiKeys.mockResolvedValue([
      { id: "opencode-key-1", provider: "opencode", priority: 10, created_at: "2026-01-01", status: "working" },
      { id: "opencode-key-2", provider: "opencode", priority: 20, created_at: "2026-01-02", status: "working" },
    ]);
    mockGetAiKeyWithDecryptedKey.mockImplementation(async (id: string) => ({
      id,
      provider: "opencode",
      decrypted_key: id,
      is_enabled: true,
      status: "working",
      model: "deepseek-v4-flash",
      base_url: "https://opencode.example.com/v1",
      chat_endpoint: "/chat/completions",
      custom_headers: null,
      provider_config: {},
    }));
    mockBuildProviderFromDbKey.mockImplementation((_provider: string, key: string) =>
      key === "opencode-key-1" ? providerOne : providerTwo
    );

    const { getProviderForAutomation } = await import("@/lib/ai/routing");
    const first = await getProviderForAutomation(
      "application_resume_forge", undefined, undefined, undefined, undefined, undefined, true,
    );
    const second = await getProviderForAutomation(
      "application_resume_forge", undefined, undefined, undefined, undefined, undefined, true,
    );

    // Live (non-benchmark) rotation would hand "opencode-key-2" to a second
    // resolution once the cursor advances - see the test above this one.
    // benchmarkMode must return the same, stable priority-ordered key both
    // times, and must never query the cursor table at all.
    expect(first?.aiKeyId).toBe("opencode-key-1");
    expect(second?.aiKeyId).toBe("opencode-key-1");
    expect(mockQueryOne.mock.calls.some(([sql]) => String(sql).includes("ai_key_pool_cursors"))).toBe(false);
  });

  it("benchmarkMode records no usage event and no key health mutation on success or failure", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("ai_automation_routes")) {
        return [{
          id: "route-1",
          automation_id: "application_resume_forge",
          ai_key_id: "opencode-key-1",
          provider: null,
          rank: 1,
          is_enabled: true,
          model_override: "gpt-5.6-luna",
        }];
      }
      return [];
    });
    mockQueryOne.mockImplementation(async (sql: string) => (sql.includes("ai_key_pool_cursors") ? { start_index: "0" } : null));
    mockListEnabledAiKeys.mockResolvedValue([
      { id: "opencode-key-1", provider: "opencode", priority: 10, created_at: "2026-01-01", status: "working" },
    ]);
    mockGetAiKeyWithDecryptedKey.mockResolvedValue({
      id: "opencode-key-1",
      provider: "opencode",
      decrypted_key: "opencode-key-1",
      is_enabled: true,
      status: "working",
      model: "deepseek-v4-flash",
      base_url: "https://opencode.example.com/v1",
      chat_endpoint: "/chat/completions",
      custom_headers: null,
      provider_config: {},
    });
    mockBuildProviderFromDbKey.mockReturnValue({ send: vi.fn().mockResolvedValue({ content: [], stopReason: "end_turn" }) });

    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    await callWithUsageTracking(
      "application_resume_forge",
      { benchmarkMode: true },
      async (provider) => provider.send({ system: "s", messages: [], tools: [] }),
    );

    expect(mockQueryOne.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO ai_usage_events"))).toBe(false);
    expect(mockQueryOne.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO ai_call_traces"))).toBe(false);
    expect(mockRecordAiKeySuccess).not.toHaveBeenCalled();

    mockBuildProviderFromDbKey.mockReturnValue({ send: vi.fn().mockRejectedValue(new Error("boom (500): server error")) });
    await expect(
      callWithUsageTracking(
        "application_resume_forge",
        { benchmarkMode: true },
        async (provider) => provider.send({ system: "s", messages: [], tools: [] }),
      )
    ).rejects.toThrow();

    expect(mockQueryOne.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO ai_usage_events"))).toBe(false);
    expect(mockQueryOne.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO ai_call_traces"))).toBe(false);
    expect(mockRecordAiKeyFailure).not.toHaveBeenCalled();
  });

  it("keeps a pooled route alive when its anchor key is corrupt", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("ai_automation_routes")) {
        return [{
          id: "route-1",
          automation_id: "application_resume_forge",
          ai_key_id: "opencode-key-1",
          provider: null,
          rank: 1,
          is_enabled: true,
          model_override: "gpt-5.6-luna",
        }];
      }
      return [];
    });
    mockQueryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("ai_key_pool_cursors")) return { start_index: "0" };
      return null;
    });
    mockListEnabledAiKeys.mockResolvedValue([
      { id: "opencode-key-1", provider: "opencode", priority: 10, created_at: "2026-01-01", status: "working" },
      { id: "opencode-key-2", provider: "opencode", priority: 20, created_at: "2026-01-02", status: "working" },
    ]);
    mockGetAiKeyWithDecryptedKey.mockImplementation(async (id: string) => id === "opencode-key-1" ? null : ({
      id,
      provider: "opencode",
      decrypted_key: id,
      is_enabled: true,
      status: "working",
      model: "deepseek-v4-flash",
      base_url: "https://opencode.example.com/v1",
      chat_endpoint: "/chat/completions",
      custom_headers: null,
      provider_config: {},
    }));
    mockBuildProviderFromDbKey.mockImplementation((_provider: string, key: string) => ({ send: vi.fn(), key } as any));

    const { getProviderForAutomation } = await import("@/lib/ai/routing");
    const resolved = await getProviderForAutomation("application_resume_forge");

    expect(resolved?.aiKeyId).toBe("opencode-key-2");
    expect(resolved?.routeRank).toBe(1);
  });

  it("tries the next-priority OpenCode key once the higher-priority one is excluded", async () => {
    const higherPriorityProvider = { send: vi.fn() };
    const lowerPriorityProvider = { send: vi.fn() };
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("ai_automation_routes")) {
        return [{
          id: "route-1",
          automation_id: "application_resume_forge",
          ai_key_id: "opencode-primary",
          provider: null,
          rank: 1,
          is_enabled: true,
          model_override: "gpt-5.6-luna",
        }];
      }
      return [];
    });
    mockQueryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("ai_key_pool_cursors")) return { start_index: "0" };
      return null;
    });
    mockListEnabledAiKeys.mockResolvedValue([
      { id: "opencode-primary", provider: "opencode", priority: 10, created_at: "2026-01-01", status: "working" },
      { id: "opencode-fallback", provider: "opencode", priority: 20, created_at: "2026-01-02", status: "working" },
    ]);
    mockGetAiKeyWithDecryptedKey.mockImplementation(async (id: string) => ({
      id,
      provider: "opencode",
      decrypted_key: id,
      is_enabled: true,
      status: "working",
      model: "gpt-5.6-luna",
      base_url: "https://opencode.example.com/v1",
      chat_endpoint: "/chat/completions",
      custom_headers: null,
      provider_config: {},
    }));
    mockBuildProviderFromDbKey.mockImplementation((_provider: string, key: string) =>
      key === "opencode-primary" ? higherPriorityProvider : lowerPriorityProvider
    );

    const { getProviderForAutomation } = await import("@/lib/ai/routing");
    const first = await getProviderForAutomation("application_resume_forge");
    const second = await getProviderForAutomation(
      "application_resume_forge",
      new Set(["opencode-primary"]),
    );

    expect(first?.aiKeyId).toBe("opencode-primary");
    expect(second?.aiKeyId).toBe("opencode-fallback");
    expect(second?.routeRank).toBe(1);
  });

  it("keeps a rate-limited OpenCode account out of the pool while its cooldown is active", async () => {
    mockQuery.mockImplementation(async (sql: string) =>
      sql.includes("ai_automation_routes")
        ? [{
            id: "route-1",
            automation_id: "application_resume_forge",
            ai_key_id: "opencode-a",
            provider: null,
            rank: 1,
            is_enabled: true,
            model_override: "gpt-5.6-luna",
          }]
        : []
    );
    mockQueryOne.mockImplementation(async (sql: string) => (sql.includes("ai_key_pool_cursors") ? { start_index: "0" } : null));
    const sixteenMinutesAgo = new Date(Date.now() - 16 * 60_000).toISOString();
    const twoHoursAhead = new Date(Date.now() + 2 * 60 * 60_000).toISOString();
    mockListEnabledAiKeys.mockResolvedValue([
      { id: "opencode-a", provider: "opencode", priority: 10, created_at: "2026-01-01", status: "rate_limited", last_failure_at: sixteenMinutesAgo, cooldown_until: twoHoursAhead },
      { id: "opencode-b", provider: "opencode", priority: 20, created_at: "2026-01-02", status: "working" },
      { id: "opencode-c", provider: "opencode", priority: 30, created_at: "2026-01-03", status: "working" },
    ]);
    mockGetAiKeyWithDecryptedKey.mockImplementation(async (id: string) => ({
      id,
      provider: "opencode",
      decrypted_key: id,
      is_enabled: true,
      status: "working",
      model: "gpt-5.6-luna",
      base_url: "https://opencode.example.com/v1",
      chat_endpoint: "/chat/completions",
      custom_headers: null,
      provider_config: {},
    }));
    mockBuildProviderFromDbKey.mockImplementation((_provider: string, key: string) => ({ send: vi.fn(), _key: key } as any));

    const { getProviderForAutomation } = await import("@/lib/ai/routing");
    const resolved = await getProviderForAutomation("application_resume_forge");

    expect(resolved?.aiKeyId).not.toBe("opencode-a");
    expect(resolved?.aiKeyId).toBe("opencode-b");
  });

  it("lets a rate-limited OpenCode account rejoin the pool once its cooldown has elapsed", async () => {
    mockQuery.mockImplementation(async (sql: string) =>
      sql.includes("ai_automation_routes")
        ? [{
            id: "route-1",
            automation_id: "application_resume_forge",
            ai_key_id: "opencode-a",
            provider: null,
            rank: 1,
            is_enabled: true,
            model_override: "gpt-5.6-luna",
          }]
        : []
    );
    mockQueryOne.mockImplementation(async (sql: string) => (sql.includes("ai_key_pool_cursors") ? { start_index: "0" } : null));
    const sixteenMinutesAgo = new Date(Date.now() - 16 * 60_000).toISOString();
    const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
    mockListEnabledAiKeys.mockResolvedValue([
      { id: "opencode-a", provider: "opencode", priority: 10, created_at: "2026-01-01", status: "rate_limited", last_failure_at: sixteenMinutesAgo, cooldown_until: oneMinuteAgo },
      { id: "opencode-b", provider: "opencode", priority: 20, created_at: "2026-01-02", status: "working" },
    ]);
    mockGetAiKeyWithDecryptedKey.mockImplementation(async (id: string) => ({
      id,
      provider: "opencode",
      decrypted_key: id,
      is_enabled: true,
      status: "working",
      model: "gpt-5.6-luna",
      base_url: "https://opencode.example.com/v1",
      chat_endpoint: "/chat/completions",
      custom_headers: null,
      provider_config: {},
    }));
    mockBuildProviderFromDbKey.mockImplementation((_provider: string, key: string) => ({ send: vi.fn(), _key: key } as any));

    const { getProviderForAutomation } = await import("@/lib/ai/routing");
    const resolved = await getProviderForAutomation("application_resume_forge");

    expect(resolved?.aiKeyId).toBe("opencode-a");
  });
});

describe("callWithUsageTracking per-model rate-limit failover", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockReset().mockResolvedValue([]);
    mockQueryOne.mockReset().mockResolvedValue(null);
    mockExecute.mockReset().mockResolvedValue({ rowCount: 1 });
    mockListEnabledAiKeys.mockReset().mockResolvedValue([]);
    mockGetAiKeyWithDecryptedKey.mockReset().mockResolvedValue(null);
    mockRecordAiKeySuccess.mockReset().mockResolvedValue(undefined);
    mockRecordAiKeyFailure.mockReset().mockResolvedValue(undefined);
    mockBuildProviderFromDbKey.mockReset().mockReturnValue(null);
    mockGetAiRuntimeConfig.mockReset().mockResolvedValue({ active_routing_state_id: null, allow_unrouted_fallback: false });
    mockGetActiveProviderWithFallback.mockReset().mockResolvedValue(null);
  });

  // Mirrors the production Resume Forge routing state on 2026-09-25:
  // rank 1 OpenCode (rate limited), rank 2 Vertex B with flash-lite (503),
  // rank 3 Vertex A with pro-preview. Vertex keys are pooled, so rank 2 also
  // tries Vertex A with flash-lite, which hits its per-model quota (429).
  // Rank 3 must still get its turn with a different model on that same key.
  it("reaches a later route that uses the same key with a different model after a rate limit", async () => {
    const routes = [
      { id: "r1", automation_id: "application_resume_forge", ai_key_id: "oc", provider: null, rank: 1, is_enabled: true, model_override: "gpt-5.6-luna" },
      { id: "r2", automation_id: "application_resume_forge", ai_key_id: "vertex-b", provider: null, rank: 2, is_enabled: true, model_override: "gemini-2.5-flash-lite" },
      { id: "r3", automation_id: "application_resume_forge", ai_key_id: "vertex-a", provider: null, rank: 3, is_enabled: true, model_override: "gemini-3.1-pro-preview" },
    ];
    mockQuery.mockImplementation(async (sql: string) => (sql.includes("ai_automation_routes") ? routes : []));
    mockQueryOne.mockImplementation(async (sql: string) => (sql.includes("ai_key_pool_cursors") ? { start_index: "0" } : null));
    const keys = [
      { id: "oc", provider: "opencode", priority: 10, created_at: "2026-01-01", status: "working" },
      { id: "vertex-b", provider: "google_vertex_proxy", priority: 10, created_at: "2026-01-01", status: "working" },
      { id: "vertex-a", provider: "google_vertex_proxy", priority: 20, created_at: "2026-01-02", status: "working" },
    ];
    mockListEnabledAiKeys.mockResolvedValue(keys);
    mockGetAiKeyWithDecryptedKey.mockImplementation(async (id: string) => {
      const k = keys.find((key) => key.id === id)!;
      return { ...k, decrypted_key: id, is_enabled: true, model: null, base_url: "https://example.test", chat_endpoint: null, custom_headers: null, provider_config: {} };
    });
    const calls: string[] = [];
    mockBuildProviderFromDbKey.mockImplementation((_provider: string, key: string, model: string) => ({
      send: vi.fn().mockImplementation(async () => {
        calls.push(`${key}:${model}`);
        if (key === "oc") throw new Error("OpenCode API error (429): rate limit");
        if (key === "vertex-b") throw new Error("Google Vertex Proxy error (503): service not available yet");
        if (model === "gemini-2.5-flash-lite") throw new Error("Google Vertex Proxy: rate limit or quota exceeded.");
        return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn" };
      }),
    }));

    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    const result = await callWithUsageTracking("application_resume_forge", undefined, (provider) =>
      provider.send({ system: "s", messages: [], tools: [] }),
    );

    expect(calls).toEqual([
      "oc:gpt-5.6-luna",
      "vertex-b:gemini-2.5-flash-lite",
      "vertex-a:gemini-2.5-flash-lite",
      "vertex-a:gemini-3.1-pro-preview",
    ]);
    expect(result.aiKeyId).toBe("vertex-a");
    expect(result.model).toBe("gemini-3.1-pro-preview");
    expect(result.routeRank).toBe(3);
  });

  it("advances to the next configured OpenCode model after a timeout on a pooled key", async () => {
    const routes = [
      { id: "r1", automation_id: "application_resume_forge", ai_key_id: "opencode-b", provider: null, rank: 1, is_enabled: true, model_override: "glm-5.2" },
      { id: "r2", automation_id: "application_resume_forge", ai_key_id: "opencode-b", provider: null, rank: 2, is_enabled: true, model_override: "qwen3.7-plus" },
      { id: "r3", automation_id: "application_resume_forge", ai_key_id: "opencode-b", provider: null, rank: 3, is_enabled: true, model_override: "gpt-5.6-luna" },
    ];
    mockQuery.mockImplementation(async (sql: string) => (sql.includes("ai_automation_routes") ? routes : []));
    mockQueryOne.mockImplementation(async (sql: string) => (sql.includes("ai_key_pool_cursors") ? { start_index: "0" } : null));
    const key = {
      id: "opencode-b",
      provider: "opencode",
      priority: 1,
      created_at: "2026-01-01",
      status: "working",
    };
    mockListEnabledAiKeys.mockResolvedValue([key]);
    mockGetAiKeyWithDecryptedKey.mockResolvedValue({
      ...key,
      decrypted_key: "test-only",
      is_enabled: true,
      model: null,
      base_url: "https://example.test",
      chat_endpoint: null,
      custom_headers: null,
      provider_config: {},
    } as any);

    const calls: string[] = [];
    mockBuildProviderFromDbKey.mockImplementation((_provider: string, _secret: string, model: string) => ({
      send: vi.fn().mockImplementation(async () => {
        calls.push(model);
        if (model === "glm-5.2") {
          const error = new Error("The operation was aborted");
          error.name = "AbortError";
          throw error;
        }
        return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn" };
      }),
    }));

    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    const result = await callWithUsageTracking(
      "application_resume_forge",
      undefined,
      (provider) => provider.send({ system: "s", messages: [], tools: [] }),
    );

    expect(calls).toEqual(["glm-5.2", "qwen3.7-plus"]);
    expect(result.model).toBe("qwen3.7-plus");
    expect(result.routeRank).toBe(2);
  });

  it("advances to sibling OpenCode models after a model-specific 403 without poisoning the shared key", async () => {
    const routes = [
      { id: "r1", automation_id: "application_resume_forge", ai_key_id: "opencode-b", provider: null, rank: 1, is_enabled: true, model_override: "glm-5.2" },
      { id: "r2", automation_id: "application_resume_forge", ai_key_id: "opencode-b", provider: null, rank: 2, is_enabled: true, model_override: "qwen3.7-plus" },
      { id: "r3", automation_id: "application_resume_forge", ai_key_id: "opencode-b", provider: null, rank: 3, is_enabled: true, model_override: "gpt-5.6-luna" },
    ];
    mockQuery.mockImplementation(async (sql: string) => (sql.includes("ai_automation_routes") ? routes : []));
    mockQueryOne.mockImplementation(async (sql: string) => (sql.includes("ai_key_pool_cursors") ? { start_index: "0" } : null));
    const key = {
      id: "opencode-b",
      provider: "opencode",
      priority: 1,
      created_at: "2026-01-01",
      status: "working",
    };
    mockListEnabledAiKeys.mockResolvedValue([key]);
    mockGetAiKeyWithDecryptedKey.mockResolvedValue({
      ...key,
      decrypted_key: "test-only",
      is_enabled: true,
      model: null,
      base_url: "https://example.test",
      chat_endpoint: null,
      custom_headers: null,
      provider_config: {},
    } as any);

    const calls: string[] = [];
    mockBuildProviderFromDbKey.mockImplementation((_provider: string, _secret: string, model: string) => ({
      send: vi.fn().mockImplementation(async () => {
        calls.push(model);
        if (model === "glm-5.2") {
          throw new Error('OpenCode API error (403): {"error":{"message":"Upstream request failed: Model access is disabled"}}');
        }
        return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn" };
      }),
    }));

    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    const result = await callWithUsageTracking(
      "application_resume_forge",
      undefined,
      (provider) => provider.send({ system: "s", messages: [], tools: [] }),
    );

    expect(calls).toEqual(["glm-5.2", "qwen3.7-plus"]);
    expect(result.model).toBe("qwen3.7-plus");
    expect(result.routeRank).toBe(2);
    expect(mockRecordAiKeyFailure).not.toHaveBeenCalled();
  });

  it("tries every account in a 5-account pool for one model before advancing to the next model", async () => {
    mockGetAiRuntimeConfig.mockResolvedValue({
      active_routing_state_id: null,
      allow_unrouted_fallback: false,
      pooled_retry_bounded_by_route_rank: true,
    });
    const routes = [
      { id: "r1", automation_id: "application_resume_forge", ai_key_id: null, provider: "opencode", rank: 1, is_enabled: true, model_override: "glm-5.3" },
      { id: "r2", automation_id: "application_resume_forge", ai_key_id: null, provider: "opencode", rank: 2, is_enabled: true, model_override: "qwen3.7-plus" },
    ];
    mockQuery.mockImplementation(async (sql: string) => (sql.includes("ai_automation_routes") ? routes : []));
    mockQueryOne.mockImplementation(async (sql: string) => (sql.includes("ai_key_pool_cursors") ? { start_index: "0" } : null));
    const keyIds = ["opencode-a", "opencode-b", "opencode-c", "opencode-d", "opencode-e"];
    const keys = keyIds.map((id, i) => ({ id, provider: "opencode", priority: (i + 1) * 10, created_at: `2026-01-0${i + 1}`, status: "working" }));
    mockListEnabledAiKeys.mockResolvedValue(keys);
    mockGetAiKeyWithDecryptedKey.mockImplementation(async (id: string) => {
      const k = keys.find((key) => key.id === id)!;
      return { ...k, decrypted_key: id, is_enabled: true, model: null, base_url: "https://example.test", chat_endpoint: null, custom_headers: null, provider_config: {} };
    });
    const calls: string[] = [];
    mockBuildProviderFromDbKey.mockImplementation((_provider: string, key: string, model: string) => ({
      send: vi.fn().mockImplementation(async () => {
        calls.push(`${key}:${model}`);
        // Every account fails for the first model; only the second model succeeds.
        if (model === "glm-5.3") throw new Error("OpenCode API error (429): rate limit exceeded");
        return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn" };
      }),
    }));

    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    // maxProviderAttempts: 2 would, before this fix, cut retries off after
    // the 2nd account - proving the 5-account pool for rank 1 is now bounded
    // separately from the single genuine chain advance to rank 2.
    const result = await callWithUsageTracking(
      "application_resume_forge",
      { maxProviderAttempts: 2 },
      (provider) => provider.send({ system: "s", messages: [], tools: [] }),
    );

    expect(calls).toEqual([
      "opencode-a:glm-5.3", "opencode-b:glm-5.3", "opencode-c:glm-5.3",
      "opencode-d:glm-5.3", "opencode-e:glm-5.3", "opencode-a:qwen3.7-plus",
    ]);
    expect(result.model).toBe("qwen3.7-plus");
    expect(result.routeRank).toBe(2);
  });

  it("only advances routeRank once, after every pooled account for the current model has failed", async () => {
    mockGetAiRuntimeConfig.mockResolvedValue({
      active_routing_state_id: null,
      allow_unrouted_fallback: false,
      pooled_retry_bounded_by_route_rank: true,
    });
    const routes = [
      { id: "r1", automation_id: "application_resume_forge", ai_key_id: null, provider: "opencode", rank: 1, is_enabled: true, model_override: "glm-5.3" },
      { id: "r2", automation_id: "application_resume_forge", ai_key_id: null, provider: "opencode", rank: 2, is_enabled: true, model_override: "qwen3.7-plus" },
    ];
    mockQuery.mockImplementation(async (sql: string) => (sql.includes("ai_automation_routes") ? routes : []));
    mockQueryOne.mockImplementation(async (sql: string) => (sql.includes("ai_key_pool_cursors") ? { start_index: "0" } : null));
    const keys = [
      { id: "opencode-a", provider: "opencode", priority: 10, created_at: "2026-01-01", status: "working" },
      { id: "opencode-b", provider: "opencode", priority: 20, created_at: "2026-01-02", status: "working" },
    ];
    mockListEnabledAiKeys.mockResolvedValue(keys);
    mockGetAiKeyWithDecryptedKey.mockImplementation(async (id: string) => {
      const k = keys.find((key) => key.id === id)!;
      return { ...k, decrypted_key: id, is_enabled: true, model: null, base_url: "https://example.test", chat_endpoint: null, custom_headers: null, provider_config: {} };
    });
    mockBuildProviderFromDbKey.mockImplementation((_provider: string, _key: string, model: string) => ({
      send: vi.fn().mockImplementation(async () => {
        if (model === "glm-5.3") throw new Error("OpenCode API error (429): rate limit exceeded");
        return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn" };
      }),
    }));

    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    const result = await callWithUsageTracking(
      "application_resume_forge",
      undefined,
      (provider) => provider.send({ system: "s", messages: [], tools: [] }),
    );

    expect(result.model).toBe("qwen3.7-plus");
    expect(result.routeRank).toBe(2);
  });

  it("retries the same model on a sibling OpenCode account after a 429, without advancing the chain", async () => {
    mockGetAiRuntimeConfig.mockResolvedValue({
      active_routing_state_id: null,
      allow_unrouted_fallback: false,
      pooled_retry_bounded_by_route_rank: true,
    });
    const routes = [
      { id: "r1", automation_id: "application_resume_forge", ai_key_id: null, provider: "opencode", rank: 1, is_enabled: true, model_override: "glm-5.3" },
    ];
    mockQuery.mockImplementation(async (sql: string) => (sql.includes("ai_automation_routes") ? routes : []));
    mockQueryOne.mockImplementation(async (sql: string) => (sql.includes("ai_key_pool_cursors") ? { start_index: "0" } : null));
    const keys = [
      { id: "opencode-a", provider: "opencode", priority: 10, created_at: "2026-01-01", status: "working" },
      { id: "opencode-b", provider: "opencode", priority: 20, created_at: "2026-01-02", status: "working" },
    ];
    mockListEnabledAiKeys.mockResolvedValue(keys);
    mockGetAiKeyWithDecryptedKey.mockImplementation(async (id: string) => {
      const k = keys.find((key) => key.id === id)!;
      return { ...k, decrypted_key: id, is_enabled: true, model: null, base_url: "https://example.test", chat_endpoint: null, custom_headers: null, provider_config: {} };
    });
    const calls: string[] = [];
    mockBuildProviderFromDbKey.mockImplementation((_provider: string, key: string, model: string) => ({
      send: vi.fn().mockImplementation(async () => {
        calls.push(`${key}:${model}`);
        if (key === "opencode-a") throw new Error("OpenCode API error (429): rate limit exceeded");
        return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn" };
      }),
    }));

    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    // maxProviderAttempts: 1 (zero configured retries) would, before this
    // fix, give up immediately after account A's 429 - proving the same-rank
    // pool retry to account B is bounded independently of the chain budget.
    const result = await callWithUsageTracking(
      "application_resume_forge",
      { maxProviderAttempts: 1 },
      (provider) => provider.send({ system: "s", messages: [], tools: [] }),
    );

    expect(calls).toEqual(["opencode-a:glm-5.3", "opencode-b:glm-5.3"]);
    expect(result.aiKeyId).toBe("opencode-b");
    expect(result.routeRank).toBe(1);
  });

  it("retries a sibling OpenCode account after an account-scoped 402 billing failure", async () => {
    mockGetAiRuntimeConfig.mockResolvedValue({
      active_routing_state_id: null,
      allow_unrouted_fallback: false,
      pooled_retry_bounded_by_route_rank: true,
    });
    const routes = [
      { id: "r1", automation_id: "application_resume_forge", ai_key_id: null, provider: "opencode", rank: 1, is_enabled: true, model_override: "glm-5.3" },
    ];
    mockQuery.mockImplementation(async (sql: string) => (sql.includes("ai_automation_routes") ? routes : []));
    mockQueryOne.mockImplementation(async (sql: string) => (sql.includes("ai_key_pool_cursors") ? { start_index: "0" } : null));
    const keys = [
      { id: "opencode-a", provider: "opencode", priority: 10, created_at: "2026-01-01", status: "working" },
      { id: "opencode-b", provider: "opencode", priority: 20, created_at: "2026-01-02", status: "working" },
    ];
    mockListEnabledAiKeys.mockResolvedValue(keys);
    mockGetAiKeyWithDecryptedKey.mockImplementation(async (id: string) => {
      const key = keys.find((candidate) => candidate.id === id)!;
      return { ...key, decrypted_key: id, is_enabled: true, model: null, base_url: "https://example.test", chat_endpoint: null, custom_headers: null, provider_config: {} };
    });
    const calls: string[] = [];
    mockBuildProviderFromDbKey.mockImplementation((_provider: string, key: string, model: string) => ({
      send: vi.fn().mockImplementation(async () => {
        calls.push(`${key}:${model}`);
        if (key === "opencode-a") throw new Error('OpenCode API error (402): {"message":"Insufficient funds"}');
        return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn" };
      }),
    }));

    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    const result = await callWithUsageTracking(
      "application_resume_forge",
      { maxProviderAttempts: 1 },
      (provider) => provider.send({ system: "s", messages: [], tools: [] }),
    );

    expect(calls).toEqual(["opencode-a:glm-5.3", "opencode-b:glm-5.3"]);
    expect(result.aiKeyId).toBe("opencode-b");
    expect(result.routeRank).toBe(1);
  });

  it("keeps retry state isolated between concurrent calls", async () => {
    mockGetAiRuntimeConfig.mockResolvedValue({
      active_routing_state_id: null,
      allow_unrouted_fallback: false,
      pooled_retry_bounded_by_route_rank: true,
    });
    const routes = [
      { id: "r1", automation_id: "application_resume_forge", ai_key_id: null, provider: "opencode", rank: 1, is_enabled: true, model_override: "glm-5.3" },
    ];
    mockQuery.mockImplementation(async (sql: string) => (sql.includes("ai_automation_routes") ? routes : []));
    mockQueryOne.mockImplementation(async (sql: string) => (sql.includes("ai_key_pool_cursors") ? { start_index: "0" } : null));
    const keys = [
      { id: "opencode-a", provider: "opencode", priority: 10, created_at: "2026-01-01", status: "working" },
      { id: "opencode-b", provider: "opencode", priority: 20, created_at: "2026-01-02", status: "working" },
    ];
    mockListEnabledAiKeys.mockResolvedValue(keys);
    mockGetAiKeyWithDecryptedKey.mockImplementation(async (id: string) => {
      const k = keys.find((key) => key.id === id)!;
      return { ...k, decrypted_key: id, is_enabled: true, model: null, base_url: "https://example.test", chat_endpoint: null, custom_headers: null, provider_config: {} };
    });
    mockBuildProviderFromDbKey.mockImplementation((_provider: string, key: string) => ({
      send: vi.fn().mockImplementation(async () => {
        if (key === "opencode-a") throw new Error("OpenCode API error (429): rate limit exceeded");
        return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn" };
      }),
    }));

    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    // Real Postgres-level atomicity of the round-robin cursor's single
    // INSERT...ON CONFLICT...RETURNING statement is a DB-engine guarantee,
    // out of scope for this mocked unit test. What this proves: the
    // per-call exclusion sets (plain local consts) never leak across
    // concurrent calls to the same automation.
    const [resultOne, resultTwo] = await Promise.all([
      callWithUsageTracking("application_resume_forge", undefined, (provider) => provider.send({ system: "s", messages: [], tools: [] })),
      callWithUsageTracking("application_resume_forge", undefined, (provider) => provider.send({ system: "s", messages: [], tools: [] })),
    ]);

    expect(resultOne.aiKeyId).toBe("opencode-b");
    expect(resultTwo.aiKeyId).toBe("opencode-b");
  });
});

describe("OpenCode shared route breaker and model-scoped retries", () => {
  const oneKey = {
    id: "opencode-a",
    provider: "opencode",
    priority: 10,
    created_at: "2026-01-01",
    status: "working",
  };

  function configurePool(routes: any[], health: any = {
    recent_failures: 0,
    recent_not_found: 0,
    recent_timeouts: 0,
    recent_invalid_outputs: 0,
    last_success_at: null,
    last_failure_at: null,
  }) {
    mockGetAiRuntimeConfig.mockResolvedValue({ active_routing_state_id: null, allow_unrouted_fallback: false });
    mockQuery.mockImplementation(async (sql: string) =>
      sql.includes("ai_automation_routes") ? routes : []
    );
    mockQueryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("ai_key_pool_cursors")) return { start_index: "0" };
      if (sql.includes("ai_usage_events")) return health;
      return null;
    });
    mockListEnabledAiKeys.mockResolvedValue([oneKey]);
    mockGetAiKeyWithDecryptedKey.mockImplementation(async (id: string) => ({
      ...oneKey,
      id,
      decrypted_key: id,
      is_enabled: true,
      model: null,
      base_url: "https://opencode.example.com/v1",
      chat_endpoint: "/chat/completions",
      custom_headers: null,
      provider_config: {},
    }));
    mockBuildProviderFromDbKey.mockImplementation(() => ({
      send: vi.fn().mockResolvedValue({ content: [{ type: "text", text: "ok" }], stopReason: "end_turn" }),
    }));
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockReset().mockResolvedValue([]);
    mockQueryOne.mockReset().mockResolvedValue(null);
    mockExecute.mockReset().mockResolvedValue({ rowCount: 1 });
    mockListEnabledAiKeys.mockReset().mockResolvedValue([]);
    mockGetAiKeyWithDecryptedKey.mockReset().mockResolvedValue(null);
    mockRecordAiKeySuccess.mockReset().mockResolvedValue(undefined);
    mockRecordAiKeyFailure.mockReset().mockResolvedValue(undefined);
    mockBuildProviderFromDbKey.mockReset().mockReturnValue(null);
    mockGetAiRuntimeConfig.mockReset().mockResolvedValue({ active_routing_state_id: null, allow_unrouted_fallback: false });
    mockGetActiveProviderWithFallback.mockReset().mockResolvedValue(null);
  });

  it("binds the per-account exclusion codes and keeps NULL error codes countable", async () => {
    const routes = [{ id: "route-1", automation_id: "job_categorization", ai_key_id: null, provider: "opencode", rank: 1, is_enabled: true, model_override: "glm-5.3" }];
    configurePool(routes);

    const { getProviderForAutomation } = await import("@/lib/ai/routing");
    const resolved = await getProviderForAutomation("job_categorization");

    expect(resolved?.aiKeyId).toBe("opencode-a");
    const healthCall = mockQueryOne.mock.calls.find(([sql]) => String(sql).includes("ai_usage_events"));
    expect(healthCall?.[0]).toContain("error_code IS NULL OR NOT (error_code = ANY($5::text[]))");
    expect(healthCall?.[0]).toContain("COUNT(*) FILTER (WHERE error_code = 'not_found')");
    expect(healthCall?.[0]).not.toContain("recent_auth_errors");
    expect(healthCall?.[1]).toEqual([
      "job_categorization",
      "opencode",
      "glm-5.3",
      15,
      ["rate_limit", "billing_error", "auth_error", "model_unavailable"],
    ]);
  });

  it("does not let another account's auth error trip the pool-wide breaker", async () => {
    const routes = [{ id: "route-1", automation_id: "job_categorization", ai_key_id: null, provider: "opencode", rank: 1, is_enabled: true, model_override: "glm-5.3" }];
    configurePool(routes, {
      recent_failures: 0,
      recent_not_found: 0,
      recent_auth_errors: 1,
      recent_timeouts: 0,
      recent_invalid_outputs: 0,
      last_success_at: null,
      last_failure_at: new Date().toISOString(),
    });

    const { getProviderForAutomation } = await import("@/lib/ai/routing");
    const resolved = await getProviderForAutomation("job_categorization");

    expect(resolved?.aiKeyId).toBe("opencode-a");
  });

  it("still reopens a route immediately after a later success", async () => {
    const routes = [{ id: "route-1", automation_id: "job_categorization", ai_key_id: null, provider: "opencode", rank: 1, is_enabled: true, model_override: "glm-5.3" }];
    const lastFailure = Date.now() - 30_000;
    configurePool(routes, {
      recent_failures: 3,
      recent_not_found: 2,
      recent_timeouts: 2,
      recent_invalid_outputs: 3,
      last_failure_at: new Date(lastFailure).toISOString(),
      last_success_at: new Date(lastFailure + 1).toISOString(),
    });

    const { getProviderForAutomation } = await import("@/lib/ai/routing");
    const resolved = await getProviderForAutomation("job_categorization");

    expect(resolved?.aiKeyId).toBe("opencode-a");
  });

  it.each([
    ["invalid_output", new SyntaxError("Invalid model output")],
    ["configuration_error", new Error("OpenCode API error (400): unsupported schema")],
    ["not_found", new Error("OpenCode API error (404): model not found")],
  ])("retries %s on the same key's next model route", async (_caseName, firstError) => {
    const routes = [
      { id: "route-1", automation_id: "job_categorization", ai_key_id: null, provider: "opencode", rank: 1, is_enabled: true, model_override: "glm-5.3" },
      { id: "route-2", automation_id: "job_categorization", ai_key_id: null, provider: "opencode", rank: 2, is_enabled: true, model_override: "qwen3.7-plus" },
    ];
    configurePool(routes);
    const modelsTried: string[] = [];
    mockBuildProviderFromDbKey.mockImplementation((_provider: string, _key: string, model: string) => ({
      send: vi.fn().mockImplementation(async () => {
        modelsTried.push(model);
        if (model === "glm-5.3") throw firstError;
        return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn" };
      }),
    }));

    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    const result = await callWithUsageTracking(
      "job_categorization",
      undefined,
      (provider) => provider.send({ system: "s", messages: [], tools: [] }),
    );

    expect(modelsTried).toEqual(["glm-5.3", "qwen3.7-plus"]);
    expect(result.aiKeyId).toBe("opencode-a");
    expect(result.model).toBe("qwen3.7-plus");
    expect(result.routeRank).toBe(2);
  });

  it("continues excluding the whole pooled key on a gateway server error", async () => {
    const routes = [
      { id: "route-1", automation_id: "job_categorization", ai_key_id: null, provider: "opencode", rank: 1, is_enabled: true, model_override: "glm-5.3" },
      { id: "route-2", automation_id: "job_categorization", ai_key_id: null, provider: "opencode", rank: 2, is_enabled: true, model_override: "qwen3.7-plus" },
    ];
    configurePool(routes);
    const modelsTried: string[] = [];
    mockBuildProviderFromDbKey.mockImplementation((_provider: string, _key: string, model: string) => ({
      send: vi.fn().mockImplementation(async () => {
        modelsTried.push(model);
        throw new Error("OpenCode API error (530): tunnel unavailable");
      }),
    }));

    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    await expect(callWithUsageTracking(
      "job_categorization",
      undefined,
      (provider) => provider.send({ system: "s", messages: [], tools: [] }),
    )).rejects.toThrow("tunnel unavailable");

    expect(modelsTried).toEqual(["glm-5.3"]);
  });
});

describe("configurable evidence pipeline routing", () => {
  const keys = [
    { id: "opencode-a", provider: "opencode", model: "glm-5.3-flash", priority: 1 },
    { id: "opencode-b", provider: "opencode", model: "glm-5.3-flash", priority: 2 },
    { id: "opencode-c", provider: "opencode", model: "glm-5.3-flash", priority: 3 },
    { id: "haiku", provider: "anthropic", model: "claude-haiku-5-5", priority: 4, provider_mode: "anthropic_compatible" },
    { id: "luna", provider: "openai", model: "gpt-6-luna", priority: 5 },
  ].map(key => ({ ...key, status: "working", is_enabled: true, decrypted_key: key.id }));

  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockResolvedValue([]);
    mockQueryOne.mockImplementation(async sql => sql.includes("ai_key_pool_cursors") ? { start_index: 0 } : null);
    mockGetAiRuntimeConfig.mockResolvedValue({ active_routing_state_id: "changed-live-state", allow_unrouted_fallback: false });
    mockListEnabledAiKeys.mockResolvedValue(keys);
    mockGetAiKeyWithDecryptedKey.mockImplementation(async id => keys.find(key => key.id === id) ?? null);
    mockBuildProviderFromDbKey.mockReturnValue({ send: vi.fn() });
  });

  it.each([
    ["application_resume_forge_evidence_v2", "opencode-a", "opencode", "qwen3.7-plus"],
    ["application_hiring_panel_evidence_v2", "opencode-a", "opencode", "qwen3.7-plus"],
    ["application_final_polish_evidence_v2", "opencode-a", "opencode", "deepseek-v4-flash"],
    ["application_opportunity_reviewer", "haiku", "anthropic", "claude-haiku-5-5"],
    ["application_release_editor", "luna", "openai", "gpt-6-luna"],
  ])("uses the configured key and model for %s", async (id, key, provider, model) => {
    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    const routes = [{ automation_id: id, ai_key_id: key, provider, model_override: model, rank: 1 }];
    const call = await callWithUsageTracking(id, { resumeEvidenceRoute: { routes } }, async () => "valid output");
    expect(call).toMatchObject({ providerName: provider, aiKeyId: key, model, routeRank: 1 });
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes("ai_routing_state_routes"))).toBe(false);
  });

  it("tries a healthy OpenCode sibling and then the configured provider fallback", async () => {
    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    const id = "application_resume_forge_evidence_v2";
    const routes = [
      { automation_id: id, ai_key_id: null, provider: "opencode", model_override: "qwen3.7-plus", rank: 1 },
      { automation_id: id, ai_key_id: "haiku", provider: "anthropic", model_override: null, rank: 2 },
    ];
    const attempts: string[] = [];
    mockBuildProviderFromDbKey.mockImplementation((_provider, key, model) => ({
      send: vi.fn(async () => {
        attempts.push(`${key}:${model}`);
        if (key.startsWith("opencode")) throw new Error("OpenCode API error (429): Too many requests");
        return { content: [], stopReason: "end_turn" };
      }),
    }));
    const call = await callWithUsageTracking(id, { resumeEvidenceRoute: { routes }, maxProviderAttempts: 3 },
      provider => provider.send({ system: "Return JSON", messages: [], tools: [] }));
    expect(attempts).toEqual(["opencode-a:qwen3.7-plus", "opencode-b:qwen3.7-plus", "haiku:claude-haiku-5-5"]);
    expect(call).toMatchObject({ providerName: "anthropic", routeRank: 2 });
  });

  it("skips an unconfirmed Luna request and uses the alternate route without another Luna call", async () => {
    const { AiAttemptCheckpointError, callWithUsageTracking } = await import("@/lib/ai/routing");
    const id = "application_resume_forge_evidence_v2";
    const routes = [
      { automation_id: id, ai_key_id: "luna", provider: "openai", model_override: "gpt-6-luna", rank: 1 },
      { automation_id: id, ai_key_id: "haiku", provider: "anthropic", model_override: "claude-haiku-5-5", rank: 2 },
    ];
    const paidAttempt = vi.fn().mockResolvedValue("valid draft");
    const call = await callWithUsageTracking(id, {
      resumeEvidenceRoute: { routes },
      checkpointResumeDraft: async (route, run) => {
        if (route.name === "openai") throw new AiAttemptCheckpointError("Unconfirmed Luna draft");
        return { result: await run(), reused: false };
      },
    }, paidAttempt);
    expect(call).toMatchObject({ providerName: "anthropic", model: "claude-haiku-5-5" });
    expect(paidAttempt).toHaveBeenCalledTimes(1);
    expect(mockRecordAiKeyFailure).not.toHaveBeenCalled();
  });

  it("returns a completed Luna checkpoint without another provider request or usage charge", async () => {
    const { callWithUsageTracking } = await import("@/lib/ai/routing");
    const id = "application_resume_forge_evidence_v2";
    const paidAttempt = vi.fn().mockResolvedValue("new draft");
    const call = await callWithUsageTracking(id, {
      resumeEvidenceRoute: { routes: [{
        automation_id: id, ai_key_id: "luna", provider: "openai", model_override: "gpt-6-luna", rank: 1,
      }] },
      checkpointResumeDraft: async <T>() => ({
        result: { result: "saved draft" as T, providerName: "openai", aiKeyId: "prior-key", model: "gpt-6-luna",
          routeRank: 1, inputTokens: 200, outputTokens: 20, estimatedCostUsd: 0.1, latencyMs: 100 },
        reused: true,
      }),
    }, paidAttempt);
    expect(call).toMatchObject({ result: "saved draft", providerName: "checkpoint", model: "gpt-6-luna",
      inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, aiKeyId: null });
    expect(paidAttempt).not.toHaveBeenCalled();
    expect(mockRecordAiKeySuccess).not.toHaveBeenCalled();
  });
});

describe("evidence review OpenCode fallback", () => {
  it.each([
    ["application_hiring_panel_evidence_v2", "anthropic_hiring_panel_json", "Invalid model output: expected one JSON object"],
    ["application_hiring_panel_evidence_v2", "anthropic_hiring_panel_json", "Anthropic API error (400): strict tool options unsupported"],
    ["application_final_polish_evidence_v2", "anthropic_tool_json", "Invalid model output: expected one JSON object"],
  ])(
    "%s uses configured OpenCode rotation when %s fails with %s",
    async (automationId, primaryTransport, primaryError) => {
      const keys = [
        { id: "proxy", provider: "anthropic", provider_mode: "anthropic_compatible", priority: 1 },
        { id: "opencode-a", provider: "opencode", priority: 2 },
        { id: "opencode-b", provider: "opencode", priority: 3 },
      ].map(key => ({ ...key, status: "working", is_enabled: true, decrypted_key: key.id }));
      const routes = [
        { id: "primary", ai_key_id: "proxy", provider: null, rank: 1, model_override: "claude-haiku-5-5" },
        { id: "fallback", ai_key_id: "opencode-b", provider: null, rank: 2, model_override: "glm-5.3-flash" },
      ].map(route => ({ ...route, automation_id: automationId, is_enabled: true }));
      mockGetAiRuntimeConfig.mockResolvedValue({ active_routing_state_id: "state", allow_unrouted_fallback: false });
      mockQuery.mockImplementation(async (sql, args) =>
        sql.includes("ai_routing_state_routes") && args?.[1] === automationId ? routes : []);
      mockQueryOne.mockImplementation(async sql => sql.includes("ai_key_pool_cursors") ? { start_index: 0 } : null);
      mockListEnabledAiKeys.mockResolvedValue(keys);
      mockGetAiKeyWithDecryptedKey.mockImplementation(async id => keys.find(key => key.id === id) ?? null);
      const attempted: string[] = [];
      mockBuildProviderFromDbKey.mockImplementation((_provider, key, model, _base, _path, _headers, _config, _effort, transport) => ({
        send: vi.fn(async () => {
          attempted.push(`${key}:${model}`);
          if (key === "proxy") {
            expect(transport).toBe(primaryTransport);
            throw new Error(primaryError);
          }
          expect(transport).toBe("opencode_go");
          if (key === "opencode-a") throw new Error("OpenCode API error (429): Too many requests");
          return { content: [{ type: "text", text: "{}" }], stopReason: "end_turn" };
        }),
      }));
      const { callWithUsageTracking } = await import("@/lib/ai/routing");
      const result = await callWithUsageTracking(automationId, {
        maxProviderAttempts: 3,
        resumeEvidenceRoute: { provider: "anthropic", model: "claude-haiku-5-5", allowOpenCodeFallback: true },
      }, provider => provider.send({ system: "Return JSON", messages: [], tools: [] }));
      expect(attempted).toEqual(["proxy:claude-haiku-5-5", "opencode-a:glm-5.3-flash", "opencode-b:glm-5.3-flash"]);
      expect(result).toMatchObject({ aiKeyId: "opencode-b", model: "glm-5.3-flash", routeRank: 2 });
    },
  );
});

describe("scheduled logging scoped OpenCode recovery",()=>{
  const automation="scheduled_candidate_logging_eligibility_check";
  beforeEach(()=>{
    vi.clearAllMocks();
    mockQuery.mockReset();mockQueryOne.mockReset();mockListEnabledAiKeys.mockReset();mockGetAiKeyWithDecryptedKey.mockReset();
    mockGetAiRuntimeConfig.mockResolvedValue({active_routing_state_id:null,allow_unrouted_fallback:false,pooled_retry_bounded_by_route_rank:false});
    mockQuery.mockImplementation(async sql=>sql.includes("ai_automation_routes")?[
      {id:"scheduled-glm",automation_id:automation,provider:"opencode",rank:1,is_enabled:true,model_override:"glm-5.3-flash"},
      {id:"scheduled-qwen",automation_id:automation,provider:"opencode",rank:2,is_enabled:true,model_override:"qwen3.7-plus"},
    ]:[]);
    mockQueryOne.mockImplementation(async sql=>sql.includes("ai_key_pool_cursors")?{start_index:0}:null);
    const keys=["a","b","c","d","e"].map((id,i)=>({id,provider:"opencode",priority:i,status:"working",created_at:"2026-01-01"}));
    mockListEnabledAiKeys.mockResolvedValue(keys);
    mockGetAiKeyWithDecryptedKey.mockImplementation(async id=>({...keys.find(k=>k.id===id),decrypted_key:id,is_enabled:true,model:null}));
    mockBuildProviderFromDbKey.mockImplementation(()=>({send:vi.fn().mockResolvedValue({content:[{type:"text",text:"ok"}],stopReason:"end_turn"})}));
  });
  it.each(["invalid_output","timeout","auth_error"])("skips only the affected key for a recent %s and tries healthy siblings",async code=>{
    mockQueryOne.mockImplementation(async(sql,values)=>sql.includes("ai_key_pool_cursors")?{start_index:0}:
      sql.includes("SELECT outcome,error_code") && values[1]==="a"?{outcome:"failure",error_code:code,created_at:new Date().toISOString()}:null);
    const {getProviderForAutomation}=await import("@/lib/ai/routing");
    const resolved=await getProviderForAutomation(automation,undefined,undefined,undefined,undefined,undefined,false,true);
    expect(resolved?.aiKeyId).toBe("b");expect(resolved?.model).toBe("glm-5.3-flash");
    expect(mockBuildProviderFromDbKey.mock.calls.some(([,secret])=>secret==="a")).toBe(false);
  });
  it("lets a key rejoin after its brief malformed-output cooldown",async()=>{
    mockQueryOne.mockImplementation(async sql=>sql.includes("ai_key_pool_cursors")?{start_index:0}:
      sql.includes("SELECT outcome,error_code")?{outcome:"failure",error_code:"invalid_output",created_at:new Date(Date.now()-61000).toISOString()}:null);
    const {getProviderForAutomation}=await import("@/lib/ai/routing");
    expect((await getProviderForAutomation(automation,undefined,undefined,undefined,undefined,undefined,false,true))?.aiKeyId).toBe("a");
  });
  it("ignores old model-wide cooldown totals only for the scheduled executor opt-in",async()=>{
    mockQueryOne.mockImplementation(async sql=>sql.includes("ai_key_pool_cursors")?{start_index:0}:
      sql.includes("COUNT(*) FILTER")?{recent_failures:3,recent_invalid_outputs:3,last_failure_at:new Date().toISOString(),last_success_at:null}:null);
    const {getProviderForAutomation}=await import("@/lib/ai/routing");
    expect((await getProviderForAutomation(automation,undefined,undefined,undefined,undefined,undefined,false,true))?.aiKeyId).toBe("a");
    // Existing extension/review callers do not opt in and keep the old policy.
    await expect(getProviderForAutomation(automation)).rejects.toThrow("All configured routes failed");
  });
  it("cannot change unrelated agent breaker behavior even if the flag is passed accidentally",async()=>{
    mockQueryOne.mockImplementation(async sql=>sql.includes("ai_key_pool_cursors")?{start_index:0}:
      sql.includes("COUNT(*) FILTER")?{recent_failures:3,recent_invalid_outputs:3,last_failure_at:new Date().toISOString(),last_success_at:null}:null);
    const {getProviderForAutomation}=await import("@/lib/ai/routing");
    await expect(getProviderForAutomation("unrelated_agent",undefined,undefined,undefined,undefined,undefined,false,true)).rejects.toThrow("All configured routes failed");
    expect(mockQueryOne.mock.calls.some(([sql])=>sql.includes("SELECT outcome,error_code"))).toBe(false);
  });
  it("tries all fast-failing accounts before the next model even when the global rank-budget flag is off",async()=>{
    const calls:string[]=[];
    mockBuildProviderFromDbKey.mockImplementation((_provider,key,model)=>({send:vi.fn(async()=>{
      calls.push(`${key}:${model}`);if(model==="glm-5.3-flash") throw new SyntaxError("Invalid model output JSON");
      return {content:[{type:"text",text:"ok"}],stopReason:"end_turn"};
    })}));
    const {callWithUsageTracking}=await import("@/lib/ai/routing");
    const result=await callWithUsageTracking(automation,{scheduledPoolRecovery:true,deadlineAt:Date.now()+20000,maxProviderAttempts:2},p=>p.send({system:"s",messages:[],tools:[]}));
    expect(calls).toEqual(["a:glm-5.3-flash","b:glm-5.3-flash","c:glm-5.3-flash","d:glm-5.3-flash","e:glm-5.3-flash","a:qwen3.7-plus"]);
    expect(result.model).toBe("qwen3.7-plus");
  });
  it("reserves a full fallback call after a slow extension primary, without cycling through every key",async()=>{
    const calls:number[]=[];
    mockBuildProviderFromDbKey.mockImplementation((_provider,_key,_model)=>({send:vi.fn(async opts=>{
      calls.push(opts.timeoutMs);
      if(calls.length===1) throw new Error("Request timed out");
      return {content:[],stopReason:"end_turn"};
    })}));
    const {callWithUsageTracking}=await import("@/lib/ai/routing");
    const result=await callWithUsageTracking(automation,{scheduledPoolRecovery:true,extensionReview:true,deadlineAt:Date.now()+48000},
      p=>p.send({system:"s",messages:[],tools:[],timeoutMs:30000}));
    expect(calls).toEqual([15000,30000]);
    expect(result.routeRank).toBe(2);
    expect(mockBuildProviderFromDbKey.mock.calls.at(-1)?.[8]).toBe("review_eligibility");
  });
  it("leaves a short review attempt for recovery instead of sending a starved fallback",async()=>{
    const send=vi.fn().mockRejectedValue(new SyntaxError("Invalid JSON output"));
    mockBuildProviderFromDbKey.mockReturnValue({send});
    const {callWithUsageTracking}=await import("@/lib/ai/routing");
    await expect(callWithUsageTracking(automation,{scheduledPoolRecovery:true,extensionReview:true,deadlineAt:Date.now()+10000},
      p=>p.send({system:"s",messages:[],tools:[]}))).rejects.toThrow("needs more time");
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("does not start another provider call after the chunk's AI deadline",async()=>{
    const {callWithUsageTracking}=await import("@/lib/ai/routing");
    await expect(callWithUsageTracking(automation,{scheduledPoolRecovery:true,deadlineAt:Date.now()-1},p=>p.send({system:"s",messages:[],tools:[]}))).rejects.toThrow("deadline exceeded");
    expect(mockBuildProviderFromDbKey).not.toHaveBeenCalled();
  });
  it("clamps each provider request timeout to the remaining total deadline",async()=>{
    const send=vi.fn().mockResolvedValue({content:[],stopReason:"end_turn"});mockBuildProviderFromDbKey.mockReturnValue({send});
    const {callWithUsageTracking}=await import("@/lib/ai/routing");
    await callWithUsageTracking(automation,{scheduledPoolRecovery:true,deadlineAt:Date.now()+5000},p=>p.send({system:"s",messages:[],tools:[],timeoutMs:30000}));
    expect(send.mock.calls[0][0].timeoutMs).toBeLessThanOrEqual(5000);
    expect(send.mock.calls[0][0].timeoutMs).toBeGreaterThan(0);
  });
  it("can use another model on a burst-limited account without bypassing an explicit monthly cooldown",async()=>{
    const key={id:"a",provider:"opencode",priority:1,status:"rate_limited",last_failure_at:new Date().toISOString(),cooldown_until:null};
    mockListEnabledAiKeys.mockResolvedValue([key]);mockGetAiKeyWithDecryptedKey.mockResolvedValue({...key,decrypted_key:"a",is_enabled:true,model:null});
    mockQueryOne.mockImplementation(async(sql,values)=>sql.includes("ai_key_pool_cursors")?{start_index:0}:
      sql.includes("SELECT outcome,error_code")&&values[2]==="glm-5.3-flash"?{outcome:"failure",error_code:"rate_limit",created_at:new Date().toISOString()}:null);
    const {getProviderForAutomation}=await import("@/lib/ai/routing");
    const result=await getProviderForAutomation(automation,undefined,undefined,undefined,undefined,undefined,false,true);
    expect(result?.model).toBe("qwen3.7-plus");
    mockListEnabledAiKeys.mockResolvedValue([{...key,cooldown_until:new Date(Date.now()+3600000).toISOString()}]);
    await expect(getProviderForAutomation(automation,undefined,undefined,undefined,undefined,undefined,false,true)).rejects.toThrow("All configured routes failed");
  });
});

describe("buildProviderFromDbKey — new providers", () => {
  it("creates a Moonshot provider without throwing", async () => {
    const actual = await vi.importActual<typeof import("@/server/services/aiProvider")>("@/server/services/aiProvider");
    const provider = actual.buildProviderFromDbKey("moonshot", "test-key-moonshot", "kimi-k2.6");
    expect(provider).not.toBeNull();
    expect(provider).toHaveProperty("send");
    expect(typeof provider!.send).toBe("function");
  });

  it("returns null for openai_compatible without baseUrl", async () => {
    const actual = await vi.importActual<typeof import("@/server/services/aiProvider")>("@/server/services/aiProvider");
    const provider = actual.buildProviderFromDbKey("openai_compatible", "test-key", "gpt-4o");
    expect(provider).toBeNull();
  });

  it("creates an openai_compatible provider with baseUrl", async () => {
    const actual = await vi.importActual<typeof import("@/server/services/aiProvider")>("@/server/services/aiProvider");
    const provider = actual.buildProviderFromDbKey("openai_compatible", "test-key", "gpt-4o", "https://custom.api.com/v1/chat/completions");
    expect(provider).not.toBeNull();
    expect(provider).toHaveProperty("send");
  });
});

describe("buildProviderFromDbKey — Neon-backed google_vertex_proxy", () => {
  it("returns null when the Neon base URL is absent", async () => {
    const actual = await vi.importActual<typeof import("@/server/services/aiProvider")>("@/server/services/aiProvider");
    const provider = actual.buildProviderFromDbKey("google_vertex_proxy", "real-proxy-secret");
    expect(provider).toBeNull();
  });

  it("returns null when the encrypted Neon credential is empty", async () => {
    const actual = await vi.importActual<typeof import("@/server/services/aiProvider")>("@/server/services/aiProvider");
    const provider = actual.buildProviderFromDbKey("google_vertex_proxy", "", "coding-cheap", "https://vertex-proxy.example.com/v1");
    expect(provider).toBeNull();
  });

  it("builds a provider from the Neon credential and endpoint", async () => {
    const actual = await vi.importActual<typeof import("@/server/services/aiProvider")>("@/server/services/aiProvider");
    const provider = actual.buildProviderFromDbKey("google_vertex_proxy", "placeholder-not-a-real-secret", "coding-cheap", "https://vertex-proxy.example.com/v1");
    expect(provider).not.toBeNull();
    expect(provider).toHaveProperty("send");
  });

  it("does not need a deployment environment credential", async () => {
    const actual = await vi.importActual<typeof import("@/server/services/aiProvider")>("@/server/services/aiProvider");
    const provider = actual.buildProviderFromDbKey("google_vertex_proxy", "real-proxy-secret", "coding-cheap", "https://vertex-proxy.example.com/v1");
    expect(provider).not.toBeNull();
    expect(provider).toHaveProperty("send");
  });
});


