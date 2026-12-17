import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAutomationControlCache } from "@/server/services/automationControls";
import { getBrowserQueueFacts } from "@/server/services/browserWorkerQueueService";

const db = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn() }));
const approved = vi.hoisted(() => vi.fn());
const accountEmail = vi.hoisted(() => vi.fn());
vi.mock("@/server/db/neon", () => db);
vi.mock("@/server/services/candidateApplicationFactsService", () => ({ getApprovedApplicationAnswers: approved }));
vi.mock("@/server/services/candidateAccountEmail", () => ({ approvedLoginEmail: accountEmail }));

const requestId = "10000000-0000-4000-8000-000000000001";
const candidateId = "10000000-0000-4000-8000-000000000002";
const applicationId = "10000000-0000-4000-8000-000000000003";
const origin = "https://job-boards.greenhouse.io";
const jobUrl = origin + "/fixture/jobs/123";
const site = { origin, portal: "greenhouse" };
const job = {
  queue_lane: "ai_apply", candidate_id: candidateId, application_id: applicationId,
  job_id: "10000000-0000-4000-8000-000000000004", job_url: jobUrl,
  browser_policy: { kind: "ats_preparation", ...site, jobUrl },
};
const facts = { answers: {}, evidence: {}, blocked: [] };

function readFacts() {
  return getBrowserQueueFacts(new Request("https://talentos.test/api/browser-worker/v3/jobs/" + requestId + "/facts", {
    headers: { Authorization: "Bearer tbwq_" + "a".repeat(64), "X-Browser-Worker-Lease": "tblq_" + "b".repeat(64) },
  }), requestId);
}

function controls(enabled: boolean, paused: boolean) {
  db.query.mockImplementation(async (text: string) => {
    if (text.includes("to_regclass")) return [{ controls: "automation_controls", pilots: null }];
    if (text.includes("FROM automation_controls")) return [
      { key: "ats_preparation", enabled }, { key: "ai_apply_pause_all", enabled: paused },
    ];
    throw new Error("Unexpected control query");
  });
}

describe("ATS worker facts on a fresh server instance", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    clearAutomationControlCache();
    for (const [key, value] of Object.entries({
      BROWSER_WORKER_QUEUE_ENABLED: "true", AI_APPLY_QUEUE_ENABLED: "true", AI_APPLY_ROLLOUT: "pilot",
      AI_APPLY_PILOT_CANDIDATE_IDS: candidateId, AI_APPLY_PILOT_APPLICATION_IDS: applicationId,
      AI_APPLY_ATS_PREPARATION_ENABLED: "true", AI_APPLY_ATS_PREPARATION_SITES: JSON.stringify([site]),
    })) vi.stubEnv(key, value);
    controls(true, false);
    db.queryOne.mockResolvedValue(job);
    approved.mockResolvedValue(facts);
    accountEmail.mockResolvedValue("candidate@example.test");
  });
  afterEach(() => {
    clearAutomationControlCache();
    vi.unstubAllEnvs();
  });

  it("waits for the enabled controls before evaluating a pinned route and rechecks the lease", async () => {
    await expect(readFacts()).resolves.toEqual({ ...facts, accountEmail: "candidate@example.test" });
    expect(approved).toHaveBeenCalledWith(candidateId, job.job_id);
    expect(accountEmail).toHaveBeenCalledWith(candidateId);
    expect(db.queryOne).toHaveBeenCalledTimes(2);
    expect(db.queryOne.mock.calls[0][0]).toContain(applicationId);
    expect(db.query).toHaveBeenCalledTimes(2);
  });

  it("omits accountEmail when the active candidate has no valid profile email", async () => {
    accountEmail.mockResolvedValue(null);
    await expect(readFacts()).resolves.toEqual(facts);
  });

  it("does not expose accountEmail on non-AI-Apply leases", async () => {
    db.queryOne.mockResolvedValue({ ...job, queue_lane: "linkedin", browser_policy: null });
    await expect(readFacts()).resolves.toEqual(facts);
    expect(accountEmail).not.toHaveBeenCalled();
  });

  it.each([[true, true], [false, false]])("rejects an inactive route (enabled=%s, paused=%s)", async (enabled, paused) => {
    controls(enabled, paused);
    await expect(readFacts()).rejects.toMatchObject({ status: 409 });
    expect(approved).not.toHaveBeenCalled();
  });

  it("withholds the answers if the lease expires during the read", async () => {
    db.queryOne.mockResolvedValueOnce(job).mockResolvedValueOnce(null);
    await expect(readFacts()).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Lease expired") });
    expect(approved).toHaveBeenCalledOnce();
  });
});
