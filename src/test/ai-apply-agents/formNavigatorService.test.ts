import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ withLease: vi.fn(), query: vi.fn(), runAgent: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query }));
vi.mock("@/server/services/browserWorkerQueueService", () => ({
  BrowserWorkerQueueError: class BrowserWorkerQueueError extends Error { constructor(public status: number, message: string) { super(message); } },
  withQueueLease: mocks.withLease,
}));
vi.mock("@/lib/ai/ai-apply-agents/runAiApplyAgent", () => ({ runAiApplyAgent: mocks.runAgent }));

import { proposeAiApplyFormNavigation } from "@/server/services/aiApplyAgents/formNavigatorService";

const FACT = "11111111-1111-4111-8111-111111111111";
const job = { queue_lane: "ai_apply", job_url: "https://jobs.example.invalid/posting", application_id: "app-1", candidate_id: "candidate-1" };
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
});
