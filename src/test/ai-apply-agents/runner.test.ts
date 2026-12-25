import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSetting: vi.fn(),
  call: vi.fn(),
  recordRun: vi.fn(),
  recordSuggestion: vi.fn(),
  choice: vi.fn(),
}));

vi.mock("@/server/services/aiApplyAgents/promptVersioning", () => ({ getPromptChoice: mocks.choice }));

vi.mock("@/server/services/aiApplyAgents/aiApplyAgentSettings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/aiApplyAgents/aiApplyAgentSettings")>();
  return { ...actual, getAiApplyAgentSetting: mocks.getSetting };
});
vi.mock("@/lib/ai/routing", () => ({
  callWithUsageTracking: mocks.call,
  assertNotTruncated: vi.fn(),
}));
vi.mock("@/server/services/aiApplyAgents/aiApplySuggestions", () => ({
  recordAiApplyAgentRun: mocks.recordRun,
  recordAiApplyAgentSuggestion: mocks.recordSuggestion,
}));

import { redactAiApplySummary, runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";

const opts = {
  automationId: "ai_apply_answer_matcher" as const,
  promptVersion: "test-v1",
  candidateId: "candidate-1",
  input: { question: "When can you start?" },
  system: "Return JSON.",
  buildUserText: (input: { question: string }) => input.question,
  responseSchema: { type: "object" },
  parse: (raw: string) => {
    try { return JSON.parse(raw) as { answer: string; confidence: number }; }
    catch { return { error: "bad_json" }; }
  },
  guard: (output: { answer: string; confidence: number }) => output,
  summarize: (output: { answer: string; confidence: number }) => ({ confidence: output.confidence }),
  confidence: (output: { answer: string; confidence: number }) => output.confidence,
  suggestionKind: "answer_match",
  suggestionPayload: (output: { answer: string }) => ({ answer: output.answer }),
  maxTokens: 200,
  timeoutMs: 1000,
};

function setResponse(text: string) {
  mocks.call.mockImplementation(async (_id: string, _ctx: unknown, invoke: (provider: unknown) => Promise<string>) => {
    const raw = await invoke({ send: async () => ({ content: [{ type: "text", text }], stopReason: "end_turn" }) });
    return { result: raw, providerName: "opencode", model: "glm-5.3-flash", inputTokens: 10, outputTokens: 5, latencyMs: 8 };
  });
}

describe("runAiApplyAgent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.recordRun.mockResolvedValue("run-1");
    mocks.recordSuggestion.mockResolvedValue("suggestion-1");
    mocks.getSetting.mockResolvedValue({ automation_id: opts.automationId, mode: "shadow", auto_min_confidence: 0.9 });
    setResponse(JSON.stringify({ answer: "approved fact", confidence: 0.99 }));
  });

  it("does not call a model when off", async () => {
    mocks.getSetting.mockResolvedValue({ automation_id: opts.automationId, mode: "off", auto_min_confidence: null });
    const result = await runAiApplyAgent(opts);
    expect(result).toMatchObject({ mode: "off", outcome: "skipped", output: null });
    expect(mocks.call).not.toHaveBeenCalled();
    expect(mocks.recordRun).not.toHaveBeenCalled();
  });

  it("records shadow output without creating a suggestion or applying it", async () => {
    const applyAuto = vi.fn();
    const result = await runAiApplyAgent({ ...opts, applyAuto });
    expect(result).toMatchObject({ mode: "shadow", outcome: "ok", runId: "run-1" });
    expect(mocks.call.mock.calls[0][1]).toMatchObject({ promptVersion: "test-v1", maxProviderAttempts: 2 });
    expect(mocks.recordRun).toHaveBeenCalledWith(expect.objectContaining({ mode: "shadow", outcome: "ok", summary: { confidence: 0.99 } }));
    expect(mocks.recordSuggestion).not.toHaveBeenCalled();
    expect(applyAuto).not.toHaveBeenCalled();
  });

  it("retries malformed JSON once, then records parse_error", async () => {
    let calls = 0;
    mocks.call.mockImplementation(async (_id: string, _ctx: unknown, invoke: (provider: unknown) => Promise<string>) => {
      calls++;
      const raw = await invoke({ send: async () => ({ content: [{ type: "text", text: "not json" }], stopReason: "end_turn" }) });
      return { result: raw, providerName: "opencode", model: "glm-5.3-flash", inputTokens: 1, outputTokens: 1, latencyMs: 1 };
    });
    const result = await runAiApplyAgent(opts);
    expect(calls).toBe(2);
    expect(result).toMatchObject({ outcome: "parse_error", output: null });
    expect(mocks.recordRun).toHaveBeenCalledWith(expect.objectContaining({ outcome: "parse_error" }));
  });

  it("stores only an explicit suggestion payload in suggest mode", async () => {
    mocks.getSetting.mockResolvedValue({ automation_id: opts.automationId, mode: "suggest", auto_min_confidence: 0.9 });
    const result = await runAiApplyAgent(opts);
    expect(result).toMatchObject({ mode: "suggest", suggestionId: "suggestion-1" });
    expect(mocks.recordSuggestion).toHaveBeenCalledWith(expect.objectContaining({ candidateId: "candidate-1", payload: { answer: "approved fact" } }));
  });

  it("keeps only whitelisted source fields so a draft can be reviewed with citations", async () => {
    mocks.getSetting.mockResolvedValue({ mode: "suggest", auto_min_confidence: 0.95 });
    const source = { type: "resume", ref: "resume_summary", quote: "React" };
    await runAiApplyAgent({
      ...opts, automationId: "ai_apply_answer_drafter", suggestionKind: "answer_draft",
      suggestionPayload: () => ({ sources: [{ ...source, arbitrary: "discard" }, { type: "web", ref: "x", quote: "ignore" }] }),
      evidence: () => ({ sources: [source] }),
    });
    expect(mocks.recordSuggestion).toHaveBeenCalledWith(expect.objectContaining({
      payload: { sources: [source] }, evidence: { sources: [source] },
    }));
  });

  it("stores all guarded Review checks without extra fields or invalid actions", async () => {
    mocks.getSetting.mockResolvedValue({ mode: "suggest", auto_min_confidence: null });
    const checks = Array.from({ length: 73 }, (_, index) => ({
      itemKey: "fact:" + index, displayedLabel: index ? "Field" : null, status: "missing", note: "Double check.",
    }));
    await runAiApplyAgent({
      ...opts, automationId: "ai_apply_review_checker", suggestionKind: "review_checklist",
      suggestionPayload: () => ({ checks: [
        ...checks.map(check => ({ ...check, value: "Private information" })),
        { ...checks[0], status: "submit" }, { ...checks[0], note: "x".repeat(301) },
      ], overall: "check_first" }),
    });
    expect(mocks.recordSuggestion).toHaveBeenCalledWith(expect.objectContaining({
      payload: { checks, overall: "check_first" },
    }));
  });

  it("preserves bounded reply-parser answer objects for the AE review card", async () => {
    mocks.getSetting.mockResolvedValue({ automation_id: "ai_apply_fact_reply_parser", mode: "suggest", auto_min_confidence: 0.95 });
    const answer = { questionKey: "worker-question-0", value: "Eastern time", valueKind: "text",
      quote: "I can work Eastern time.", confidence: 0.99 };
    const result = await runAiApplyAgent({
      ...opts,
      automationId: "ai_apply_fact_reply_parser",
      parse: (raw: string) => JSON.parse(raw) as { answers: typeof answer[]; unanswered: string[] },
      guard: (output: { answers: typeof answer[]; unanswered: string[] }) => output,
      summarize: () => ({ answerCount: 1 }),
      confidence: () => 0.99,
      suggestionKind: "candidate_email_answer",
      suggestionPayload: () => ({ answers: [answer], unanswered: [] }),
      evidence: () => ({ quotes: [{ questionKey: answer.questionKey, quote: answer.quote }] }),
    });
    expect(result).toMatchObject({ mode: "suggest", suggestionId: "suggestion-1" });
    expect(mocks.recordSuggestion).toHaveBeenCalledWith(expect.objectContaining({
      payload: { answers: [answer], unanswered: [] },
      evidence: { quotes: [{ questionKey: answer.questionKey, quote: answer.quote }] },
    }));
  });

  it("fails closed if an agent not marked auto-capable is configured for auto", async () => {
    mocks.getSetting.mockResolvedValue({ automation_id: "ai_apply_answer_drafter", mode: "auto", auto_min_confidence: 0.8 });
    const result = await runAiApplyAgent({ ...opts, automationId: "ai_apply_answer_drafter" });
    expect(result).toMatchObject({ outcome: "guard_rejected", rejected: "auto_mode_not_allowed" });
    expect(mocks.call).not.toHaveBeenCalled();
  });

  it("requires the owner-controlled deployment approval before any auto model call", async () => {
    const previous = process.env.AI_APPLY_AGENT_AUTO_APPROVED_IDS;
    delete process.env.AI_APPLY_AGENT_AUTO_APPROVED_IDS;
    mocks.getSetting.mockResolvedValue({ automation_id: opts.automationId, mode: "auto", auto_min_confidence: 0.9 });
    try {
      const result = await runAiApplyAgent({ ...opts, applyAuto: vi.fn() });
      expect(result).toMatchObject({ outcome: "guard_rejected", rejected: "auto_mode_not_owner_approved" });
      expect(mocks.call).not.toHaveBeenCalled();
    } finally {
      if (previous !== undefined) process.env.AI_APPLY_AGENT_AUTO_APPROVED_IDS = previous;
    }
  });

  it("redacts PII and source-bearing fields from run summaries", () => {
    expect(redactAiApplySummary({
      label: "contact someone@example.invalid at 555-222-0100",
      question: "What is your address?",
      answer: "123 Main Street",
      count: 2,
    })).toEqual({ label: "contact [redacted-email] at [redacted-number]", count: 2 });
  });
});

describe("a challenger prompt", () => {
  const trial = { ...opts, versions: { "test-v2": "Return better JSON." } };
  const send = (text: string) => mocks.call.mockImplementation(async (_id, context) => ({
    result: context.promptVersion === "test-v2" ? '{"answer":"other","confidence":0.9}' : text,
    providerName: "p", model: "m", inputTokens: 1, outputTokens: 1,
  }));
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSetting.mockResolvedValue({ mode: "suggest", auto_min_confidence: null });
    mocks.recordRun.mockResolvedValueOnce("live-run").mockResolvedValue("shadow-run");
    mocks.recordSuggestion.mockResolvedValue("suggestion-1");
    mocks.choice.mockResolvedValue({ live: null, challenger: "test-v2", previous: null });
    send('{"answer":"Monday","confidence":0.9}');
  });

  it("never writes a suggestion and never changes the output", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const result = await runAiApplyAgent(trial);
    expect(result.output).toEqual({ answer: "Monday", confidence: 0.9 });
    await vi.waitFor(() => expect(mocks.recordRun).toHaveBeenCalledTimes(2));
    expect(mocks.recordSuggestion).toHaveBeenCalledTimes(1);
    expect(mocks.recordRun.mock.calls[1][0]).toMatchObject({ mode: "shadow", promptVersion: "test-v2",
      summary: { challengerOf: "live-run", same: false } });
    vi.restoreAllMocks();
  });

  it("is never waited for", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const live = mocks.call.getMockImplementation()!;
    mocks.call.mockImplementation((id, context, send) => context.promptVersion === "test-v2" ? new Promise(() => {}) : live(id, context, send));
    expect((await runAiApplyAgent(trial)).outcome).toBe("ok");
    expect(mocks.call).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  });

  it("is skipped for three runs in four, and leaves the live result when it fails", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    await runAiApplyAgent(trial);
    expect(mocks.recordRun).toHaveBeenCalledTimes(1);
    vi.spyOn(Math, "random").mockReturnValue(0);
    mocks.call.mockImplementation(async (_id, context) => {
      if (context.promptVersion === "test-v2") throw new Error("down");
      return { result: '{"answer":"Monday","confidence":0.9}', providerName: "p", model: "m" };
    });
    expect((await runAiApplyAgent(trial)).outcome).toBe("ok");
    vi.restoreAllMocks();
  });

  it("uses the version the settings name, and the code's when they name an unknown one", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    mocks.choice.mockResolvedValue({ live: "test-v2", challenger: null, previous: null });
    await runAiApplyAgent(trial);
    mocks.choice.mockResolvedValue({ live: "test-v9", challenger: null, previous: null });
    await runAiApplyAgent(trial);
    expect(mocks.recordRun.mock.calls.map(c => c[0].promptVersion)).toEqual(["test-v2", "test-v1"]);
    vi.restoreAllMocks();
  });
});
