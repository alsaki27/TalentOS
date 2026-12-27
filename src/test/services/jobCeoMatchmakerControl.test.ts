// The Job CEO Matchmaker has two responsibilities in the legacy flow:
// candidate matching and promotion of a staged job into `jobs`.
// Disabling the agent must remove only the first responsibility.
//
// Regression coverage: processMatchmakerBatch used to decide "duplicate" by
// checking title-match and company-match as two INDEPENDENT sets across all
// existing jobs (existingTitles.has(x) && existingCompanies.has(y)) - which
// finds "some job shares this title AND some possibly-different job shares
// this company," not "the same job has both," and never checked a URL at
// all. That logic is now deleted entirely; the only duplicate signal is
// whatever createJob() (the apply-link-fingerprint guard) reports.

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  claimNextStagedBatch: vi.fn(),
  updateStaged: vi.fn().mockResolvedValue(undefined),
  bumpRunCounts: vi.fn().mockResolvedValue(undefined),
  loadCandidateSummaries: vi.fn(),
  findAgentConfigByAutomationId: vi.fn(),
  createJob: vi.fn(),
  syncCompanyDirectoryFromJobs: vi.fn().mockResolvedValue(undefined),
  logActivity: vi.fn().mockResolvedValue(undefined),
  callWithUsageTracking: vi.fn(),
  runMatchmaker: vi.fn(),
  notifyBatchDuplicateSummary: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/server/repositories/jobCeoStagingRepository", () => ({
  claimNextStagedBatch: mocks.claimNextStagedBatch,
  updateStaged: mocks.updateStaged,
  countByStage: vi.fn(),
  insertStaged: vi.fn(),
  removeDedupSignature: vi.fn(),
}));

vi.mock("@/server/repositories/jobCeoRunRepository", () => ({
  bumpRunCounts: mocks.bumpRunCounts,
  createRun: vi.fn(),
  findRunById: vi.fn(),
  updateRunStatus: vi.fn(),
  findEarliestActiveRun: vi.fn(),
}));

vi.mock("@/server/repositories/aiAgentConfigRepository", () => ({
  findAgentConfigByAutomationId: mocks.findAgentConfigByAutomationId,
}));

vi.mock("@/server/repositories/jobsRepository", () => ({
  createJob: mocks.createJob,
}));

vi.mock("@/lib/companyDirectory", () => ({
  syncCompanyDirectoryFromJobs: mocks.syncCompanyDirectoryFromJobs,
}));

vi.mock("@/lib/activity", () => ({
  logActivity: mocks.logActivity,
}));

vi.mock("@/lib/jobDuplicateNotify", () => ({
  notifyBatchDuplicateSummary: mocks.notifyBatchDuplicateSummary,
}));

vi.mock("@/lib/ai/routing", () => ({
  callWithUsageTracking: mocks.callWithUsageTracking,
}));

vi.mock("@/lib/ai/job-agents/matchmaker", () => ({
  runMatchmaker: mocks.runMatchmaker,
}));

vi.mock("@/lib/ai/job-agents/queryScout", () => ({ runQueryScout: vi.fn() }));
vi.mock("@/lib/ai/job-agents/qaBouncer", () => ({ runQaBouncer: vi.fn() }));
vi.mock("@/lib/ai/job-agents/deepFetch", () => ({ runDeepFetch: vi.fn() }));
vi.mock("@/lib/ai/job-agents/ceoOrchestrator", () => ({ runCeoOrchestrator: vi.fn() }));
vi.mock("@/lib/ai/job-agents/loadCandidateSummaries", () => ({
  loadCandidateSummaries: mocks.loadCandidateSummaries,
}));
vi.mock("@/lib/ai/job-agents/constants", () => ({
  JOB_CEO_CONFIG_DEFAULTS: {
    job_ceo_matchmaker: { temperature: 0.2 },
  },
}));
vi.mock("@/server/repositories/agentConfigProposalRepository", () => ({
  createProposal: vi.fn(),
  supersedePendingFor: vi.fn(),
}));
vi.mock("@/server/lib/waitUntil", () => ({ backgroundDispatch: vi.fn() }));

import { processMatchmakerBatch } from "@/server/services/jobCeoService";

const stagedJob = {
  id: "staged-1",
  title: "Senior GIS Analyst",
  company: "Example Maps",
  location: "Remote",
  source_url: "https://example.test/job/1",
  description_text: "A sufficiently detailed job description.",
  external_job_id: "external-1",
  raw: { source: "openjobdata" },
  requirements: { techStack: ["GIS"] },
};

const activeConfig = { is_active: true, timeout_ms: 8000 };
const disabledConfig = { is_active: false, timeout_ms: 8000 };

describe("Job CEO Matchmaker control", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.claimNextStagedBatch.mockResolvedValue([stagedJob]);
    mocks.loadCandidateSummaries.mockResolvedValue([{ id: "candidate-1", name: "Candidate" }]);
    mocks.createJob.mockResolvedValue({ status: "created", job: { id: "job-1", title: stagedJob.title, company: stagedJob.company } });
    mocks.callWithUsageTracking.mockResolvedValue({
      result: { matches: [{ candidateId: "candidate-1", score: 95, reasons: ["fit"], outreachDraft: "draft" }] },
      providerName: "test",
      aiKeyId: "key-1",
      model: "test-model",
    });
  });

  it("preserves candidate matching when Matchmaker is enabled", async () => {
    mocks.findAgentConfigByAutomationId.mockResolvedValue(activeConfig);

    const result = await processMatchmakerBatch("run-1");

    expect(mocks.loadCandidateSummaries).toHaveBeenCalledWith(50);
    expect(mocks.callWithUsageTracking).toHaveBeenCalledTimes(1);
    expect(mocks.createJob).toHaveBeenCalledTimes(1);
    expect(mocks.logActivity).toHaveBeenCalledWith(expect.objectContaining({ type: "job_ceo_match" }));
    expect(result).toMatchObject({ processed: 1, matched: 1, logged: 1, skipped: 0 });
  });

  it("creates a pre-matched job pool posting without paying for a Matchmaker call", async () => {
    mocks.findAgentConfigByAutomationId.mockResolvedValue(activeConfig);
    mocks.claimNextStagedBatch.mockResolvedValue([{ ...stagedJob, raw: { source: "job_pool", prematched: true } }]);

    const result = await processMatchmakerBatch("run-1");

    expect(mocks.callWithUsageTracking).not.toHaveBeenCalled();
    expect(mocks.createJob).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ processed: 1, logged: 1 });
  });

  it("still creates and logs the job while Matchmaker is disabled", async () => {
    mocks.findAgentConfigByAutomationId.mockResolvedValue(disabledConfig);

    const result = await processMatchmakerBatch("run-1");

    expect(mocks.loadCandidateSummaries).not.toHaveBeenCalled();
    expect(mocks.callWithUsageTracking).not.toHaveBeenCalled();
    expect(mocks.createJob).toHaveBeenCalledTimes(1);
    expect(mocks.updateStaged).toHaveBeenCalledWith(
      "staged-1",
      expect.objectContaining({ stage: "logged", logged_job_id: "job-1", match_results: { matches: [] } })
    );
    expect(mocks.logActivity).not.toHaveBeenCalledWith(expect.objectContaining({ type: "job_ceo_match" }));
    expect(result).toMatchObject({ processed: 1, matched: 0, logged: 1, skipped: 0 });
  });

  it("regression: does not block a new job just because createJob() reports it as new, even if the staged row's title/company happens to overlap other unrelated existing jobs", async () => {
    // This is exactly the scenario the old independent-Set bug mishandled:
    // a title match against one job and a company match against a
    // DIFFERENT job would have been flagged as a false-positive duplicate.
    // There is no such cross-referencing logic left in jobCeoService.ts at
    // all now - it defers entirely to createJob()'s real apply-link check,
    // which correctly reports this as new.
    mocks.findAgentConfigByAutomationId.mockResolvedValue(disabledConfig);
    mocks.createJob.mockResolvedValue({ status: "created", job: { id: "job-new", title: stagedJob.title, company: stagedJob.company } });

    const result = await processMatchmakerBatch("run-1");

    expect(mocks.createJob).toHaveBeenCalledTimes(1);
    expect(mocks.updateStaged).toHaveBeenCalledWith(
      "staged-1",
      expect.objectContaining({ stage: "logged", logged_job_id: "job-new" })
    );
    expect(result).toMatchObject({ processed: 1, matched: 0, logged: 1, skipped: 0 });
  });

  it("regression: treats an apply-link duplicate reported by createJob() as skipped (not logged), regardless of title/company wording, and sends one aggregate summary for the run", async () => {
    const existing = { id: "job-existing", title: "Different Wording Entirely", company: "A Totally Different Co", created_at: "2026-01-01T00:00:00Z" };
    mocks.findAgentConfigByAutomationId.mockResolvedValue(disabledConfig);
    mocks.createJob.mockResolvedValue({ status: "duplicate", existing, fingerprint: "example.test/job/1" });

    const result = await processMatchmakerBatch("run-1");

    expect(mocks.createJob).toHaveBeenCalledTimes(1);
    expect(mocks.logActivity).not.toHaveBeenCalledWith(expect.objectContaining({ type: "job_ceo_match" }));
    expect(mocks.updateStaged).toHaveBeenCalledWith(
      "staged-1",
      expect.objectContaining({ stage: "logged", match_results: expect.objectContaining({ duplicate: true, matchedJobId: "job-existing" }) })
    );
    expect(result).toMatchObject({ processed: 1, matched: 0, logged: 0, skipped: 1 });

    expect(mocks.notifyBatchDuplicateSummary).toHaveBeenCalledTimes(1);
    const summaryArg = mocks.notifyBatchDuplicateSummary.mock.calls[0][0];
    expect(summaryArg.duplicates).toHaveLength(1);
    expect(summaryArg.duplicates[0].existing.id).toBe("job-existing");
  });

  it("keeps historical matching behavior when no Matchmaker config exists", async () => {
    mocks.findAgentConfigByAutomationId.mockResolvedValue(null);

    await processMatchmakerBatch("run-1");

    expect(mocks.loadCandidateSummaries).toHaveBeenCalledWith(50);
    expect(mocks.callWithUsageTracking).toHaveBeenCalledTimes(1);
  });

  it("fails closed for candidate assignment when the config read fails", async () => {
    mocks.findAgentConfigByAutomationId.mockRejectedValue(new Error("Neon unavailable"));

    const result = await processMatchmakerBatch("run-1");

    expect(mocks.loadCandidateSummaries).not.toHaveBeenCalled();
    expect(mocks.callWithUsageTracking).not.toHaveBeenCalled();
    expect(mocks.createJob).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ processed: 1, matched: 0, logged: 1, skipped: 0 });
  });

  describe("fresher-roles-only experience gate", () => {
    // Deep Fetch's single AI call already extracts yearsExperience (a free-text
    // string, e.g. "5+ years") onto the staging row's requirements field - these
    // regression-guard that value actually gates the job now instead of being
    // silently discarded before createJob(), and that it's checked BEFORE the
    // Matchmaker AI call so a rejected job doesn't pay for that call either.
    it("drops a job whose extracted experience requirement exceeds the 5-year fresher cap, without calling Matchmaker", async () => {
      mocks.findAgentConfigByAutomationId.mockResolvedValue(activeConfig);
      mocks.claimNextStagedBatch.mockResolvedValue([
        { ...stagedJob, requirements: { yearsExperience: "7+ years" } },
      ]);

      const result = await processMatchmakerBatch("run-1");

      expect(mocks.callWithUsageTracking).not.toHaveBeenCalled();
      expect(mocks.createJob).not.toHaveBeenCalled();
      expect(mocks.updateStaged).toHaveBeenCalledWith(
        "staged-1",
        expect.objectContaining({ stage: "qa_dropped", qa_reason: expect.stringContaining("7 yrs") })
      );
      expect(result).toMatchObject({ processed: 1, matched: 0, logged: 0, skipped: 1 });
    });

    it("takes the highest number in a range like '3-5 years' and keeps a job exactly at the 5-year cap (not over it)", async () => {
      mocks.findAgentConfigByAutomationId.mockResolvedValue(activeConfig);
      mocks.claimNextStagedBatch.mockResolvedValue([
        { ...stagedJob, requirements: { yearsExperience: "3-5 years" } },
      ]);

      const result = await processMatchmakerBatch("run-1");

      expect(mocks.createJob).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ processed: 1, matched: 1, logged: 1, skipped: 0 });
    });

    it("ignores an implausible figure (e.g. '80+ years', an AI extraction glitch picking up unrelated text) rather than treating it as a real requirement", async () => {
      mocks.findAgentConfigByAutomationId.mockResolvedValue(activeConfig);
      mocks.claimNextStagedBatch.mockResolvedValue([
        { ...stagedJob, requirements: { yearsExperience: "80+ years" } },
      ]);

      const result = await processMatchmakerBatch("run-1");

      expect(mocks.createJob).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ processed: 1, matched: 1, logged: 1, skipped: 0 });
    });

    it("does not gate a job whose experience requirement has no stated number (absence isn't evidence it's over the cap)", async () => {
      mocks.findAgentConfigByAutomationId.mockResolvedValue(activeConfig);
      mocks.claimNextStagedBatch.mockResolvedValue([
        { ...stagedJob, requirements: { yearsExperience: "Not specified" } },
      ]);

      const result = await processMatchmakerBatch("run-1");

      expect(mocks.createJob).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ processed: 1, matched: 1, logged: 1, skipped: 0 });
    });

    it("does not gate a job with no requirements at all (the common case for most postings)", async () => {
      mocks.findAgentConfigByAutomationId.mockResolvedValue(activeConfig);
      mocks.claimNextStagedBatch.mockResolvedValue([{ ...stagedJob, requirements: null }]);

      const result = await processMatchmakerBatch("run-1");

      expect(mocks.createJob).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ processed: 1, matched: 1, logged: 1, skipped: 0 });
    });
  });
});
