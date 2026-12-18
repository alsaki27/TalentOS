import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ withLease: vi.fn(), query: vi.fn(), queryOne: vi.fn(), runAgent: vi.fn(),
  paused: vi.fn(), facts: vi.fn(), policy: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query, queryOne: mocks.queryOne }));
vi.mock("@/server/services/automationControls", () => ({ isAiApplyPaused: mocks.paused, refreshAutomationSnapshot: vi.fn() }));
vi.mock("@/server/services/aiApplyAgents/aiApplyAgentSettings", () => ({ getAiApplyNavigatorClaimContract: mocks.policy }));
vi.mock("@/server/services/browserWorkerQueueService", () => ({
  getPreparationAnswers: mocks.facts,
  BrowserWorkerQueueError: class BrowserWorkerQueueError extends Error { constructor(public status: number, message: string) { super(message); } },
  withQueueLease: mocks.withLease,
}));
vi.mock("@/lib/ai/ai-apply-agents/runAiApplyAgent", () => ({ runAiApplyAgent: mocks.runAgent }));

import { proposeAiApplyFormNavigation } from "@/server/services/aiApplyAgents/formNavigatorService";

const FACT = "11111111-1111-4111-8111-111111111111";
const job = { queue_lane: "ai_apply", job_url: "https://jobs.example.invalid/posting", application_id: "app-1", candidate_id: "candidate-1",
  id: "request-1", job_id: "job-1", browser_policy: { kind: "ats_preparation", portal: "greenhouse" } };
const body = { pageModel: {
  stepHeadings: ["Experience"],
  controls: [{ controlId: "continue", role: "button", label: "Continue", required: false,
    currentValueKind: "empty", nearText: "", options: [] }],
  approvedFacts: [{ factId: FACT, question: "Untrusted worker wording" }],
} };

describe("lease-bound form navigator service", () => {
  const oldFlag = process.env.TALENTOS_FORM_NAVIGATOR_ENABLED;
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.paused.mockResolvedValue(false);
    mocks.policy.mockResolvedValue({ navigatorMode: "shadow", navigatorBudget: { maxRounds: 0, maxMinutes: 0, minConfidence: null } });
    mocks.queryOne.mockResolvedValue({ allowed: true });
    mocks.withLease.mockImplementation(async (_request: Request, _id: unknown, callback: (value: typeof job) => Promise<unknown>) => callback(job));
    mocks.query.mockResolvedValue([{ factId: FACT, question: "Approved stored fact question" }]);
    mocks.runAgent.mockResolvedValue({ mode: "shadow", outcome: "ok", runId: "11111111-1111-4111-8111-111111111112",
      output: { actions: [{ type: "click_continue", controlId: "continue" }], reason: "known_controls", confidence: 0.9 } });
  });
  afterEach(() => {
    if (oldFlag === undefined) delete process.env.TALENTOS_FORM_NAVIGATOR_ENABLED;
    else process.env.TALENTOS_FORM_NAVIGATOR_ENABLED = oldFlag;
  });

  it("returns the worker proposal contract and uses stored fact labels instead of worker wording", async () => {
    process.env.TALENTOS_FORM_NAVIGATOR_ENABLED = "true";
    const result = await proposeAiApplyFormNavigation(new Request("https://localhost"), "request-1", body);
    expect(result).toEqual({ mode: "shadow", actions: [{ type: "click_continue", controlId: "continue" }],
      reason: "known_controls", confidence: 0.9, runId: "11111111-1111-4111-8111-111111111112" });
    expect(mocks.runAgent).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({ approvedFacts: [{ factId: FACT, question: "Approved stored fact question" }] }),
      autoAllowed: false,
    }));
  });

  it("keeps the endpoint off by default and rejects LinkedIn/Indeed origins", async () => {
    delete process.env.TALENTOS_FORM_NAVIGATOR_ENABLED;
    expect(await proposeAiApplyFormNavigation(new Request("https://localhost"), "request-1", body))
      .toEqual({ mode: "off", actions: [], reason: "feature_disabled", confidence: 0 });
    mocks.withLease.mockImplementationOnce(async (_request: Request, _id: unknown, callback: (value: typeof job) => Promise<unknown>) => callback({ ...job, job_url: "https://www.linkedin.com/jobs/view/1" }));
    await expect(proposeAiApplyFormNavigation(new Request("https://localhost"), "request-1", body))
      .rejects.toThrow("outside the current navigator pilot");
    mocks.withLease.mockImplementationOnce(async (_request: Request, _id: unknown, callback: (value: typeof job) => Promise<unknown>) => callback({ ...job, job_url: "https://jobs.indeed.co.uk/view/1" }));
    await expect(proposeAiApplyFormNavigation(new Request("https://localhost"), "request-1", body))
      .rejects.toThrow("outside the current navigator pilot");
    expect(mocks.runAgent).not.toHaveBeenCalled();
  });

  it("rejects page values and unknown fact fields", async () => {
    const invalid = { pageModel: { ...body.pageModel, controls: [{ ...body.pageModel.controls[0], value: "private" }] } };
    await expect(proposeAiApplyFormNavigation(new Request("https://localhost"), "request-1", invalid))
      .rejects.toThrow("Invalid control model");
  });
  describe("real-time candidate fact matching", () => {
    const policy = { navigatorMode: "suggest", navigatorBudget: { maxRounds: 2, maxMinutes: 2, minConfidence: 0.95 } };
    const fixture = (revision = 1, sourceRef = "candidate") => ({
      answers: { "Current city": "PrivateValue" }, evidence: { "Current city": { factId: FACT, revision, sourceRef } },
    });
    const action = { type: "fill_fact", controlId: "city", factId: FACT };
    const call = (role = "combobox") => proposeAiApplyFormNavigation(new Request("https://localhost"), job.id,
      { pageModel: { ...body.pageModel, controls: [{ ...body.pageModel.controls[0], role, controlId: "city", label: "Location (City)", required: true }] } });
    beforeEach(() => {
      process.env.TALENTOS_FORM_NAVIGATOR_ENABLED = "true";
      mocks.policy.mockResolvedValue(policy);
      mocks.facts.mockResolvedValue(fixture());
      mocks.runAgent.mockImplementation(async options => {
        const output = options.guard({ actions: [action], confidence: 0.98, reason: "match" }, options.input);
        return { mode: "suggest", outcome: "ok", output };
      });
    });
    it.each(["select", "combobox", "checkbox", "radio", "text", "month"])("matches only IDs with no values exposed (%s)", async role => {
      expect(await call(role)).toMatchObject({ mode: "suggest", actions: [action] });
      expect(mocks.facts).toHaveBeenCalledWith(job);
      const options = mocks.runAgent.mock.calls[0][0];
      expect(JSON.stringify(options)).not.toMatch(/PrivateValue|Untrusted worker wording/);
      expect(options.input.approvedFacts).toEqual([{ factId: FACT, question: "Current city" }]);
      expect(options.autoAllowed).toBe(false);
      for (const bad of [{ ...action, type: "select_option", option: "x" }, { ...action, type: "upload_resume" },
        { ...action, type: "click_continue" }, { ...action, factId: "unknown" }]) {
        expect(options.guard({ actions: [bad], confidence: 1, reason: "match" }, options.input)).toHaveProperty("reject");
      }
      expect(options.guard({ actions: [action], confidence: 0.94, reason: "match" }, options.input)).toHaveProperty("reject");
    });
    it("resolves the leased résumé evidence twice without disclosing the answer or the document", async () => {
      const source = { answers: { School: "Private Institute" }, evidence: {
        School: { factId: FACT, revision: 2, sourceRef: "document:tailored.school" },
      } };
      mocks.facts.mockResolvedValue(source);
      const ask = () => proposeAiApplyFormNavigation(new Request("https://localhost"), job.id, {
        pageModel: { ...body.pageModel, controls: [{ ...body.pageModel.controls[0], role: "text",
          controlId: "city", label: "Educational institution", required: true }] },
      });
      expect(await ask()).toMatchObject({ mode: "suggest", actions: [action] });
      expect(mocks.facts.mock.calls).toEqual([[job], [job]]);
      const args = mocks.runAgent.mock.calls[0][0];
      expect(args.input.approvedFacts).toEqual([{ factId: FACT, question: "School" }]);
      expect(args.buildUserText(args.input)).not.toMatch(/Private Institute|document:tailored|Untrusted/);
      mocks.facts.mockResolvedValueOnce(source).mockResolvedValueOnce({ answers: {}, evidence: {} });
      await expect(ask()).rejects.toThrow(/facts changed/);
    });
    it("makes no model call when disabled or over budget", async () => {
      mocks.policy.mockResolvedValueOnce({ navigatorMode: "off" });
      expect(await call()).toMatchObject({ mode: "off", actions: [] });
      mocks.queryOne.mockResolvedValueOnce({ allowed: false });
      expect(await call()).toMatchObject({ mode: "off", actions: [] });
      expect(mocks.runAgent).not.toHaveBeenCalled();
    });
    it("binds pre- and post-inference permission to the leased ATS policy and fresh pause state", async () => {
      mocks.paused.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      mocks.policy.mockResolvedValueOnce(policy).mockResolvedValueOnce({ navigatorMode: "off" });
      expect(await call()).toMatchObject({ mode: "off", actions: [] });
      expect(mocks.policy.mock.calls.map(args => args[0])).toEqual([
        { eligible: true, paused: false, portal: "greenhouse" },
        { eligible: true, paused: true, portal: "greenhouse" },
      ]);
    });
    it("rejects global facts and revision changes during inference", async () => {
      mocks.facts.mockResolvedValueOnce(fixture(1, "global_application_answer"));
      await expect(call()).rejects.toThrow(/facts changed/i);
      expect(mocks.runAgent).not.toHaveBeenCalled();
      mocks.facts.mockResolvedValueOnce(fixture()).mockResolvedValueOnce(fixture(2));
      await expect(call()).rejects.toThrow(/facts changed/i);
    });
    it("drops the result if permission changes during inference", async () => {
      mocks.policy.mockResolvedValueOnce(policy).mockResolvedValueOnce({ navigatorMode: "off" });
      expect(await call()).toMatchObject({ mode: "off", actions: [] });
    });
  });
});
