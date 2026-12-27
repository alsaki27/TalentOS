import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ withLease: vi.fn(), query: vi.fn(), queryOne: vi.fn(), runAgent: vi.fn(), record: vi.fn(),
  paused: vi.fn(), contract: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query, queryOne: mocks.queryOne }));
vi.mock("@/server/services/automationControls", () => ({ isAiApplyPaused: mocks.paused, refreshAutomationSnapshot: vi.fn() }));
vi.mock("@/server/services/aiApplyAgents/aiApplyAgentSettings", () => ({ getAiApplyStuckStepContract: mocks.contract }));
vi.mock("@/server/services/aiApplyAgents/aiApplySuggestions", () => ({ recordAiApplyAgentRun: mocks.record }));
vi.mock("@/server/services/browserWorkerQueueService", () => ({
  BrowserWorkerQueueError: class BrowserWorkerQueueError extends Error { constructor(public status: number, message: string) { super(message); } },
  withQueueLease: mocks.withLease,
}));
vi.mock("@/lib/ai/ai-apply-agents/runAiApplyAgent", () => ({ runAiApplyAgent: mocks.runAgent }));

import { guardStuckOutput, parseStuckOutput, parseStuckRequest, provenUseless, type StuckInput } from "@/lib/ai/ai-apply-agents/stuckStep";
import { reconcileOpinions, verificationTrigger } from "@/lib/ai/ai-apply-agents/secondOpinion";
import { handleStuckStep } from "@/server/services/aiApplyAgents/stuckStepService";

const stop = { reason: "unsupported_question_control", phase: "filling", control: "checkbox", position: 4, count: 12, busy: false, popup: false, rendered: false };
const ask = { step: "advise", stop, choices: ["restart", "stop"] };
const report = { step: "report", stop, remedy: "restart", source: "agent", outcome: "cleared" };
const job = { id: "request-1", queue_lane: "ai_apply", application_id: "app-1", candidate_id: "candidate-1",
  browser_policy: { kind: "ats_preparation", portal: "greenhouse" } };
const request = new Request("https://localhost");
const spent = { advice: 0, reports: 0, hour: 0, cap: 60 };

describe("stuck step contract", () => {
  it("accepts only fixed codes, positions and offered recoveries", () => {
    expect(parseStuckRequest(ask)).toEqual(ask);
    expect(parseStuckRequest({ ...report, next: "step_controls_changed" })).toMatchObject({ next: "step_controls_changed" });
    for (const bad of [null, [], { ...ask, question: "Synthetic question" }, { ...ask, stop: { ...stop, value: "Synthetic answer" } },
      { ...ask, stop: { ...stop, reason: "captcha_required" } }, { ...ask, stop: { ...stop, control: "What is your name?" } },
      { ...ask, stop: { ...stop, position: -1 } }, { ...ask, choices: ["restart", "submit"] }, { ...ask, choices: ["restart"] },
      { ...ask, choices: ["wait", "restart"] }, { ...report, outcome: "submitted" }, { ...report, next: "Synthetic text" }])
      expect(parseStuckRequest(bad)).toBeNull();
  });
  it("keeps the model inside the offered recoveries", () => {
    const input = { portal: "greenhouse", stop, choices: ["restart", "stop"], history: [] } as StuckInput;
    expect(parseStuckOutput('{"remedy":"restart","confidence":0.9}')).toEqual({ remedy: "restart", confidence: 0.9 });
    expect(parseStuckOutput('{"remedy":"submit","confidence":0.9}')).toHaveProperty("error");
    expect(parseStuckOutput('{"remedy":"restart","confidence":0.9,"value":"x"}')).toHaveProperty("error");
    expect(guardStuckOutput({ remedy: "wait", confidence: 1 }, input)).toHaveProperty("reject");
    expect(guardStuckOutput({ remedy: "restart", confidence: 0.3 }, input)).toHaveProperty("reject");
  });
  it("asks Qwen about an unsure recovery and needs the same answer", () => {
    const plan = { remedy: "restart", confidence: 0.7 } as const;
    expect(verificationTrigger("ai_apply_freefall", {}, plan, plan)).toBe("uncertain");
    expect(verificationTrigger("ai_apply_freefall", {}, plan, { ...plan, confidence: 0.9 })).toBeNull();
    expect(reconcileOpinions("ai_apply_freefall", plan, { remedy: "restart", confidence: 0.8 }).output).toEqual(plan);
    expect(reconcileOpinions("ai_apply_freefall", plan, { remedy: "stop", confidence: 0.8 }).output).toBeNull();
    expect(reconcileOpinions("ai_apply_freefall", plan, null).output).toBeNull();
  });
  it("treats a recovery as useless only after five failures and no success", () => {
    expect(provenUseless([{ remedy: "restart", cleared: 0, failed: 5 }], ["restart", "stop"])).toBe(true);
    expect(provenUseless([{ remedy: "restart", cleared: 1, failed: 20 }], ["restart", "stop"])).toBe(false);
    expect(provenUseless([{ remedy: "restart", cleared: 0, failed: 9 }], ["wait", "restart", "stop"])).toBe(false);
  });
});

describe("leased stuck step service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.paused.mockResolvedValue(false);
    mocks.contract.mockResolvedValue({ mode: "suggest", maxRestarts: 2 });
    mocks.withLease.mockImplementation(async (_request: Request, _id: unknown, run: (value: typeof job) => Promise<unknown>) => run(job));
    mocks.queryOne.mockResolvedValue(spent);
    mocks.query.mockResolvedValue([]);
    mocks.runAgent.mockResolvedValue({ mode: "suggest", outcome: "ok", output: { remedy: "restart", confidence: 0.9 } });
  });

  it("asks the model with past results and returns only the recovery", async () => {
    mocks.query.mockResolvedValue([{ remedy: "restart", cleared: 3, failed: 1 }]);
    expect(await handleStuckStep(request, job.id, ask)).toEqual({ remedy: "restart" });
    const options = mocks.runAgent.mock.calls[0][0];
    expect(options).toMatchObject({ automationId: "ai_apply_freefall", actsInLease: true, autoAllowed: false,
      input: { portal: "greenhouse", stop, choices: ["restart", "stop"], history: [{ remedy: "restart", cleared: 3, failed: 1 }] } });
    expect(options.buildUserText(options.input)).not.toContain("candidate-1");
  });
  it("answers from a proven rule without the model, only once it is switched on", async () => {
    const proven = { remedy: "restart", cleared: 20, failed: 0, decided: 20, boardCleared: 0, boardDecided: 0, failedHere: 0 };
    mocks.query.mockResolvedValue([proven]);
    await handleStuckStep(request, job.id, ask);
    expect(mocks.runAgent).toHaveBeenCalledTimes(1);
    mocks.runAgent.mockClear();
    vi.stubEnv("AI_APPLY_FREEFALL_LEARNED", "on");
    expect(await handleStuckStep(request, job.id, ask)).toEqual({ remedy: "restart" });
    expect(mocks.runAgent).not.toHaveBeenCalled();
    expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ model: "freefall-learned-v1", provider: "learned" }));
    // It just failed on this ticket.
    mocks.query.mockResolvedValue([{ ...proven, failedHere: 1 }]);
    await handleStuckStep(request, job.id, ask);
    expect(mocks.runAgent).toHaveBeenCalledTimes(1);
    vi.unstubAllEnvs();
  });
  it("never lets a Workday form be refilled or opened again, whatever is offered", async () => {
    mocks.withLease.mockImplementation(async (_request: Request, _id: unknown, run: (row: unknown) => unknown) =>
      run({ ...job, browser_policy: { kind: "ats_preparation", portal: "workday" } }));
    const offered = { step: "advise", stop, choices: ["wait", "refill", "restart", "stop"] };
    mocks.runAgent.mockResolvedValue({ outcome: "ok", output: { remedy: "wait" } });
    expect(await handleStuckStep(request, job.id, offered)).toEqual({ remedy: "wait" });
    expect(mocks.runAgent.mock.calls[0][0]).toMatchObject({ input: { portal: "workday", choices: ["wait", "stop"] } });
    mocks.runAgent.mockClear();
    expect(await handleStuckStep(request, job.id, ask)).toEqual({ remedy: "stop" });
    expect(mocks.runAgent).not.toHaveBeenCalled();
  });
  it("skips the model when this recovery has only ever failed", async () => {
    mocks.query.mockResolvedValue([{ remedy: "restart", cleared: 0, failed: 6 }]);
    expect(await handleStuckStep(request, job.id, ask)).toEqual({ remedy: "stop" });
    expect(mocks.runAgent).not.toHaveBeenCalled();
  });
  it.each([
    ["off or paused", () => mocks.contract.mockResolvedValue(null)],
    ["shadow", () => mocks.contract.mockResolvedValue({ mode: "shadow", maxRestarts: 2 })],
    ["out of ticket budget", () => mocks.queryOne.mockResolvedValue({ ...spent, advice: 2 })],
    ["over the hourly cap", () => mocks.queryOne.mockResolvedValue({ ...spent, hour: 60 })],
  ])("leaves the stop to staff when %s", async (_name, arrange) => {
    arrange();
    expect(await handleStuckStep(request, job.id, ask)).toEqual({ remedy: "stop" });
    expect(mocks.runAgent).not.toHaveBeenCalled();
  });
  it("leaves the stop to staff when the model fails", async () => {
    mocks.runAgent.mockResolvedValue({ mode: "suggest", outcome: "guard_rejected", output: { remedy: "restart", confidence: 0.2 }, rejected: "insufficient_confidence" });
    expect(await handleStuckStep(request, job.id, ask)).toEqual({ remedy: "stop" });
  });
  it("records what happened under the leased ticket, up to a limit", async () => {
    expect(await handleStuckStep(request, job.id, report)).toEqual({ recorded: true });
    expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ automationId: "ai_apply_freefall", applicationId: "app-1",
      candidateId: "candidate-1", provider: "deterministic", summary: { portal: "greenhouse", ...stop, remedy: "restart", source: "agent", result: "cleared" } }));
    mocks.queryOne.mockResolvedValue({ ...spent, reports: 6 });
    expect(await handleStuckStep(request, job.id, report)).toEqual({ recorded: false });
    expect(mocks.record).toHaveBeenCalledTimes(1);
  });
  const site = { reason: "missing_required_answers", phase: "filling", control: "select", position: 4, count: 12,
    line: 2410, worker: "0.0.1", asked: ["select:4", "radio:9"] };
  it("stores one stop record per claim, with Freefall off and on any ATS portal", async () => {
    mocks.contract.mockResolvedValue(null);
    mocks.withLease.mockImplementation(async (_request: Request, _id: unknown, run: (value: unknown) => Promise<unknown>) =>
      run({ ...job, browser_policy: { kind: "ats_preparation", portal: "workday" } }));
    mocks.queryOne.mockResolvedValueOnce({ seen: false }).mockResolvedValueOnce({ seen: true });
    expect(await handleStuckStep(request, job.id, { step: "observe", stop: site })).toEqual({ recorded: true });
    expect(await handleStuckStep(request, job.id, { step: "observe", stop: site })).toEqual({ recorded: false });
    expect(mocks.record).toHaveBeenCalledTimes(1);
    expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ provider: "deterministic", applicationId: "app-1",
      summary: { portal: "workday", ...site } }));
    expect(mocks.runAgent).not.toHaveBeenCalled();
  });
  it.each([
    ["an extra key", { ...site, question: "Synthetic question" }],
    ["free text as a reason", { ...site, reason: "Please tell us why" }],
    ["free text as a control", { ...site, control: "Your name" }],
    ["free text among the asked controls", { ...site, asked: ["select:4", "Do you need sponsorship?"] }],
    ["free text as a worker version", { ...site, worker: "Jordan Example" }],
    ["text where a line number belongs", { ...site, line: "2410" }],
  ])("refuses a stop record with %s", async (_name, stop) => {
    await expect(handleStuckStep(request, job.id, { step: "observe", stop })).rejects.toThrow("Invalid stuck step");
    expect(mocks.withLease).not.toHaveBeenCalled();
  });
  const v2Request = new Request("https://localhost", { headers: { "X-TalentOS-Stuck-Steps": "2" } });
  it("limits a second-contract worker to the offered recoveries, on the live prompt", async () => {
    mocks.runAgent.mockResolvedValue({ mode: "suggest", outcome: "ok", output: { remedy: "refill", confidence: 0.9 } });
    const body = { step: "advise", stop: { ...stop, reason: "filled_value_not_verified" }, choices: ["refill", "restart", "stop"] };
    expect(await handleStuckStep(v2Request, job.id, body)).toEqual({ remedy: "refill" });
    const options = mocks.runAgent.mock.calls[0][0];
    expect(options.promptVersion).toBe("freefall-stuck-step-v2");
    expect(options.responseSchema.properties.remedy.enum).toEqual(["refill", "restart", "stop"]);
    expect(mocks.query.mock.calls[0][1].at(-2)).toEqual(["refill", "restart"]);
  });
  it("leaves a first-contract worker on the first prompt and schema", async () => {
    await handleStuckStep(request, job.id, ask);
    const options = mocks.runAgent.mock.calls[0][0];
    expect(options.promptVersion).toBe("freefall-stuck-step-v1");
    expect(options.responseSchema.properties.remedy.enum).toEqual(["wait", "restart", "stop"]);
  });
  it("accepts a posting that did not open, and still refuses text", () => {
    const opening = { ...stop, reason: "posting_unavailable", phase: "opening", control: "none" };
    expect(parseStuckRequest({ step: "advise", stop: opening, choices: ["reload", "stop"] })).not.toBeNull();
    expect(parseStuckRequest({ step: "advise", stop: { ...opening, detail: "Synthetic page text" }, choices: ["reload", "stop"] })).toBeNull();
    expect(parseStuckRequest({ step: "advise", stop: opening, choices: ["press_submit", "stop"] })).toBeNull();
  });
  it("rejects anything outside the contract before touching the lease", async () => {
    await expect(handleStuckStep(request, job.id, { ...ask, page: "Synthetic" })).rejects.toThrow("Invalid stuck step");
    expect(mocks.withLease).not.toHaveBeenCalled();
  });
});

describe("stop records", () => {
  const stop = { reason: "filled_value_not_verified", phase: "filling", control: "text", position: 2, count: 5,
    line: 120, worker: "0.0.1+abc", asked: ["text:2"] };

  it("takes the file and job site newer workers name, and nothing else", () => {
    for (const sent of [stop, { ...stop, file: "page-form", site: "pinpoint" }]) {
      expect(parseStuckRequest({ step: "observe", stop: sent })).toEqual({ step: "observe", stop: sent });
    }
    for (const extra of [{ file: "C:\\Users\\Someone" }, { site: "Jane Doe" }, { site: 3 }, { question: "Name" }]) {
      expect(parseStuckRequest({ step: "observe", stop: { ...stop, ...extra } })).toBeNull();
    }
  });
});
