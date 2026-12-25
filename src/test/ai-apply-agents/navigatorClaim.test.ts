import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ queryOne: vi.fn(), paused: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ queryOne: mocks.queryOne, query: vi.fn(),
  sql: () => ({
    query: (text: string) => text,
    transaction: async ([lock, claim]: string[]) => {
      expect(lock).toContain("UPDATE browser_worker_queue_workers");
      return [[], [await mocks.queryOne(claim)]];
    },
  }),
}));
vi.mock("@/server/services/automationControls", () => ({
  refreshAutomationSnapshot: vi.fn(), isAiApplyPaused: mocks.paused, isAutomationEffectiveCached: () => true,
}));
import { claimBrowserQueueJob } from "@/server/services/browserWorkerQueueService";
import { getAiApplyStuckStepContract } from "@/server/services/aiApplyAgents/aiApplyAgentSettings";

const candidateId = "10000000-0000-4000-8000-000000000001";
const jobUrl = "https://jobs.ashbyhq.com/sample/example-role";
const policy = { kind: "ats_preparation", origin: "https://jobs.ashbyhq.com", portal: "ashby", jobUrl };
const job = { id: "10000000-0000-4000-8000-000000000002", application_id: "10000000-0000-4000-8000-000000000003",
  candidate_id: candidateId, job_id: "10000000-0000-4000-8000-000000000004", attempt: 1,
  lease_expires_at: "2026-12-14T12:00:00.000Z", job_url: jobUrl, expected_dialog_heading: "Apply to Example",
  queue_lane: "ai_apply", browser_policy: policy, profile_version: "profile-v1", job_version: "job-v1",
  export_id: "10000000-0000-4000-8000-000000000005", resume_version_id: "10000000-0000-4000-8000-000000000006",
  content_sha256: "a".repeat(64), byte_length: 64,
};
const off = { navigatorMode: "off", navigatorBudget: { maxRounds: 0, maxMinutes: 0, minConfidence: null } };
const claim = () => claimBrowserQueueJob(new Request("https://talentos.test", { headers: { Authorization: `Bearer tbwq_${"a".repeat(64)}` } }),
  { profiles: [{ candidateId, profileRef: candidateId, profileVersion: "profile-v1" }] });
const isSettings = (statement: string) => statement.includes("FROM ai_apply_agent_settings");

beforeEach(() => {
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
  vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "true");
  vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", JSON.stringify([{ origin: policy.origin, portal: policy.portal }]));
  vi.stubEnv("TALENTOS_FORM_NAVIGATOR_ENABLED", "true");
  mocks.queryOne.mockReset();
  mocks.paused.mockResolvedValue(false);
  mocks.queryOne.mockImplementation(async (statement: string) => isSettings(statement)
    ? { automation_id: "ai_apply_form_navigator", mode: "shadow", auto_min_confidence: 0.9, max_calls_per_hour: 60 }
    : { authorized: true, job });
});
afterEach(() => vi.unstubAllEnvs());

describe("claim-bound navigator contract", () => {
  it("advertises an explicit real-time fact matching budget on an eligible claim", async () => {
    vi.stubEnv("TALENTOS_FORM_NAVIGATOR_MAX_ROUNDS", "2");
    vi.stubEnv("TALENTOS_FORM_NAVIGATOR_MAX_MINUTES", "1");
    mocks.queryOne.mockImplementation(async (statement: string) => isSettings(statement)
      ? { automation_id: "ai_apply_form_navigator", mode: "suggest", auto_min_confidence: 0.98, max_calls_per_hour: 60 }
      : { authorized: true, job });
    expect(await claim()).toMatchObject({ requestId: job.id, navigatorMode: "suggest",
      navigatorBudget: { maxRounds: 2, maxMinutes: 1, minConfidence: 0.98 } });
  });
  it("offers stuck-step recovery only to preparation workers on the native forms and Workday", async () => {
    const offered = async (mode: string, input = {}) => {
      mocks.queryOne.mockImplementation(async (statement: string) => isSettings(statement)
        ? { automation_id: "any", mode, auto_min_confidence: null, max_calls_per_hour: 60 } : { authorized: true, job });
      return (await claimBrowserQueueJob(new Request("https://talentos.test", { headers: { Authorization: `Bearer tbwq_${"a".repeat(64)}` } }),
        { atsPreparationOnly: true, atsPreparationOrigins: [policy.origin],
          profiles: [{ candidateId, profileRef: candidateId, profileVersion: "profile-v1" }], ...input }) as { stuckSteps?: unknown }).stuckSteps;
    };
    expect(await offered("suggest")).toEqual({ mode: "suggest", maxRestarts: 2 });
    expect(await offered("shadow")).toEqual({ mode: "shadow", maxRestarts: 2 });
    expect(await offered("off")).toBeUndefined();
    expect(await offered("suggest", { atsPreparationOnly: false })).toBeUndefined();
    mocks.paused.mockResolvedValue(true);
    expect(await getAiApplyStuckStepContract({ eligible: true, paused: true, portal: "ashby" })).toBeNull();
    expect(await getAiApplyStuckStepContract({ eligible: true, paused: false, portal: "paycom" })).toBeNull();
    mocks.queryOne.mockImplementation(async () => ({ automation_id: "any", mode: "suggest", auto_min_confidence: null, max_calls_per_hour: 60 }));
    expect(await getAiApplyStuckStepContract({ eligible: true, paused: false, portal: "workday" })).toEqual({ mode: "suggest", maxRestarts: 0 });
  });
  it("attaches a disabled shadow budget only to a current supported ATS AI claim", async () => {
    expect(await claim()).toMatchObject({ requestId: job.id, navigatorMode: "shadow",
      navigatorBudget: { maxRounds: 0, maxMinutes: 0, minConfidence: 0.9 } });
  });
  it.each([
    { ...job, queue_lane: "manual" },
    { ...job, browser_policy: null },
    { ...job, browser_policy: { ...policy, portal: "lever" } },
    { ...job, job_url: "https://www.linkedin.com/jobs/view/1", browser_policy: null },
  ])("keeps manual, unbound or excluded claims off", async (ineligible) => {
    mocks.queryOne.mockResolvedValue({ authorized: true, job: ineligible });
    expect(await claim()).toMatchObject({ ...off, requestId: job.id });
    expect(mocks.queryOne).toHaveBeenCalledTimes(1);
  });
  it("keeps a returned legacy claim off while Pause all is effective", async () => {
    mocks.paused.mockResolvedValue(true);
    expect(await claim()).toMatchObject(off);
    expect(mocks.queryOne).toHaveBeenCalledTimes(1);
  });
  it("keeps preparation usable when only the navigator settings read fails", async () => {
    mocks.queryOne.mockImplementation(async (statement: string) => {
      if (isSettings(statement)) throw new Error("settings unavailable");
      return { authorized: true, job };
    });
    expect(await claim()).toMatchObject({ ...off, manifest: { candidateId, effectiveStage: "ready_for_application" } });
  });
  it("does not swallow an unrelated queue failure", async () => {
    const error = new Error("queue unavailable");
    mocks.queryOne.mockRejectedValue(error);
    await expect(claim()).rejects.toBe(error);
  });
});
