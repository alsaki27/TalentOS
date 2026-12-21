import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ setting: vi.fn(), query: vi.fn(), run: vi.fn(), digest: vi.fn(() => "digest-1") }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query }));
vi.mock("@/server/services/aiApplyAgents/aiApplyAgentSettings", () => ({ getAiApplyAgentSetting: mocks.setting }));
vi.mock("@/lib/ai/ai-apply-agents/answerMatcher", () => ({
  answerMatcherInputHash: mocks.digest,
  runAnswerMatcher: mocks.run,
}));

import { getAnswerMatcherSuggestionsForBatch, type AnswerMatcherBatchTask } from "@/server/services/aiApplyAgents/answerMatcherBatch";

const task: AnswerMatcherBatchTask = {
  applicationId: "10000000-0000-4000-8000-000000000001",
  candidateId: "20000000-0000-4000-8000-000000000001",
  runId: "30000000-0000-4000-8000-000000000001",
  userId: "40000000-0000-4000-8000-000000000001",
  input: {
    questions: [{ question: "Can you work evenings?", options: ["Yes", "No"] }],
    facts: [{ id: "fact-evening", question: "Available evenings", revision: 2, valueKind: "boolean", value: true }],
    globalAnswers: [],
  },
  choices: [{ question: "Can you work evenings?", choices: ["Yes", "No"] }],
  answerValues: new Map([["fact-evening", { value: true, valueKind: "boolean", question: "Available evenings", sourceType: "candidate_fact" }]]),
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.setting.mockResolvedValue({ automation_id: "ai_apply_answer_matcher", mode: "suggest", auto_min_confidence: 0.92 });
  mocks.query.mockResolvedValue([]);
  mocks.run.mockResolvedValue({
    mode: "suggest", outcome: "ok", runId: "run-current", suggestionId: "suggest-current",
    output: { matches: [{ question: "Can you work evenings?", factId: "fact-evening", globalAnswerId: null,
      sameMeaning: true, confidence: 0.99, reason: "Same shift availability." }] },
  });
});

describe("answer matcher batch integration", () => {
  it("uses the same 0–19 proposal page and digest as the matcher for a large pending ticket", async () => {
    const questions = Array.from({ length: 42 }, (_, i) => ({ question: "Skill " + i }));
    await getAnswerMatcherSuggestionsForBatch([{ ...task, input: { ...task.input, questions } }]);
    expect(mocks.digest).toHaveBeenCalledWith({ ...task.input, questions: questions.slice(0, 20) });
    expect(mocks.run.mock.calls[0][0].questions).toEqual(questions.slice(0, 20));
  });

  const years = "Years of professional experience using Civil 3D";
  const question = "How many months have you used Civil 3D professionally?";
  const duration: AnswerMatcherBatchTask = {
    ...task, choices: [], input: { questions: [{ question }], globalAnswers: [],
      facts: [{ id: "civil", question: years, value: 2.5, valueKind: "decimal", revision: 2 }] },
    answerValues: new Map([["civil", { question: years, value: 2.5, valueKind: "decimal", sourceType: "candidate_fact" }]]),
  };
  it("offers the converted value on initial match and cached reads, never raw years", async () => {
    mocks.run.mockResolvedValue({ mode: "suggest", outcome: "ok", runId: "r", suggestionId: "s",
      output: { matches: [{ question, factId: "civil", globalAnswerId: null, sameMeaning: true, confidence: 1,
        convertedUnit: "months", convertedValue: 30 }] } });
    const expected = { question, sourceId: "civil", sourceQuestion: years, answer: 30, valueKind: "integer" };
    const get = async () => (await getAnswerMatcherSuggestionsForBatch([duration])).get(task.applicationId)?.[0];
    expect(await get()).toMatchObject(expected);
    for (const marker of ["|convert:months:2", "", "|convert:years:2", "|convert:months:1", "|convert:months:2|extra"]) {
      mocks.query.mockResolvedValue([{ application_id: task.applicationId, input_hash: "digest-1", run_id: "r",
        mode: "suggest", outcome: "ok", suggestion_id: "s", suggestion_status: "proposed",
        payload: { matches: ["0|civil||1|1" + marker] } }]);
      if (marker === "|convert:months:2") expect(await get()).toMatchObject(expected);
      else expect(await get()).toBeUndefined();
    }
    expect(mocks.run).toHaveBeenCalledTimes(1);
  });

  it.each([{ confidence: 0.919, count: 0 }, { confidence: 0.92, count: 1 }])("requires at least 0.92 before offering an AE reuse proposal: $confidence", async ({ confidence, count }) => {
    mocks.run.mockResolvedValue({ mode: "suggest", outcome: "ok", runId: "run-threshold", suggestionId: "suggest-threshold",
      output: { matches: [{ question: "Can you work evenings?", factId: "fact-evening", globalAnswerId: null,
        sameMeaning: true, confidence, reason: "Same shift availability." }] } });
    const result = await getAnswerMatcherSuggestionsForBatch([task]);
    expect(result.get(task.applicationId) ?? []).toHaveLength(count);
  });

  it("does not expose an auto-mode match as an applied answer or AE reuse proposal", async () => {
    mocks.setting.mockResolvedValue({ automation_id: "ai_apply_answer_matcher", mode: "auto", auto_min_confidence: 0.92, max_calls_per_hour: 60 });
    mocks.run.mockResolvedValue({ mode: "auto", outcome: "ok", runId: "run-auto", suggestionId: "suggest-auto",
      output: { matches: [{ question: "Can you work evenings?", factId: "fact-evening", globalAnswerId: null,
        sameMeaning: true, confidence: 1, reason: "Same shift availability." }] } });
    expect((await getAnswerMatcherSuggestionsForBatch([task])).size).toBe(0);
  });

  it("turns a suggest-mode match into an exact candidate-scoped reuse proposal", async () => {
    const result = await getAnswerMatcherSuggestionsForBatch([task]);
    expect(result.get(task.applicationId)).toEqual([{
      question: "Can you work evenings?", answer: "Yes", valueKind: "option", sourceQuestion: "Available evenings",
      sourceType: "candidate_fact", confidence: 0.99, runId: "run-current", workerRunId: task.runId,
      questionIndex: 0, sourceId: "fact-evening", suggestionId: "suggest-current",
    }]);
    expect(mocks.run).toHaveBeenCalledTimes(1);
  });

  it("reuses a recent proposal on repeated five-second reads instead of calling the model again", async () => {
    mocks.query.mockResolvedValue([{
      application_id: task.applicationId, input_hash: "digest-1", run_id: "run-current", mode: "suggest", outcome: "ok",
      suggestion_id: "suggest-current", suggestion_status: "proposed", payload: { matches: ["0|fact-evening||1|0.99"] },
    }]);
    const result = await getAnswerMatcherSuggestionsForBatch([task]);
    expect(result.get(task.applicationId)?.[0]).toMatchObject({ answer: "Yes", runId: "run-current",
      workerRunId: task.runId, questionIndex: 0, sourceId: "fact-evening", suggestionId: "suggest-current" });
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("reads the cached suggestion identity and suppresses previously decided answers", async () => {
    mocks.query.mockResolvedValue([{ application_id: task.applicationId, input_hash: "digest-1", run_id: "r",
      mode: "suggest", outcome: "ok", suggestion_id: "s", suggestion_status: "proposed",
      payload: { matches: ["0|civil||1|1|convert:months:2"] }, decided_match_indexes: [0] }]);
    expect((await getAnswerMatcherSuggestionsForBatch([duration])).size).toBe(0);
    const sql = mocks.query.mock.calls[0][0];
    expect(sql).toMatch(/s\.payload, s\.decided_match_indexes\s+FROM ai_apply_agent_runs/);
    expect(sql).toMatch(/LEFT JOIN LATERAL \(\s+SELECT s\.id, s\.status, s\.payload/);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("records shadow matches without showing a reuse button proposal", async () => {
    mocks.setting.mockResolvedValue({ automation_id: "ai_apply_answer_matcher", mode: "shadow", auto_min_confidence: 0.92 });
    const result = await getAnswerMatcherSuggestionsForBatch([task]);
    expect(result.size).toBe(0);
    expect(mocks.run).toHaveBeenCalledTimes(1);
  });
});
