// Regression coverage for processWorkflowStage's Hiring Panel branch.
//
// Context: the Hiring Panel stage used to hard-block the pipeline (status
// 'failed') for a genuine hard-fail-grade review (fabricated content,
// disqualifying scores). That's no longer correct: Hiring Panel is a review
// step, not a gate — whatever it finds must always reach Final Polish, which
// is the stage responsible for actually applying the fixes (stripping
// unsupported claims, trimming for length) and producing an export-ready
// resume. These tests guard against a hard-fail-before-Final-Polish path
// being reintroduced.

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/server/db/neon", () => ({
  query: vi.fn().mockResolvedValue([]),
  queryOne: vi.fn().mockResolvedValue(null),
  execute: vi.fn().mockResolvedValue({ rowCount: 1 }),
}));

vi.mock("@/server/repositories/applicationAiWorkflowRepository", () => ({
  findWorkflowById: vi.fn(),
  updateWorkflowStatus: vi.fn().mockResolvedValue(true),
  createStageRun: vi.fn().mockResolvedValue({ id: "stage-run-1" }),
  updateStageRun: vi.fn().mockResolvedValue(true),
  createArtifact: vi.fn().mockResolvedValue({ id: "stage-input-1" }),
  commitStageResult: vi.fn().mockImplementation(async (input: any) => [{
    id: "artifact-1",
    workflow_id: input.workflowId,
    automation_id: input.output.automationId,
    sequence_number: input.sequence,
    schema_version: input.output.schemaVersion,
    content_hash: input.output.digest,
    data: input.output.data,
    created_at: new Date().toISOString(),
  }]),
  listStageRuns: vi.fn().mockResolvedValue([]),
  listArtifacts: vi.fn().mockResolvedValue([]),
  claimWorkflowById: vi.fn().mockResolvedValue({
    id: "wf-1",
    application_id: "app-1",
    status: "running",
    current_stage: 1, // index 1 = application_hiring_panel (0=resume_forge, 1=hiring_panel, 2=final_polish)
    config_snapshot: { candidateId: "cand-1", job: {}, baseResume: {}, evidence: [], routingStateId: "state-1" },
    started_by: null,
    claimed_by: "dispatcher",
    lock_version: 1,
    stage_retry_count: 0,
  }),
  claimNextPendingWorkflow: vi.fn().mockResolvedValue(null),
  updateWorkflowHeartbeat: vi.fn().mockResolvedValue(true),
  assertWorkflowClaim: vi.fn().mockResolvedValue(true),
  closeOrphanedStageRuns: vi.fn().mockResolvedValue(0),
}));

vi.mock("@/server/repositories/aiAgentConfigRepository", () => ({
  findAgentConfigByAutomationId: vi.fn().mockResolvedValue(null),
}));

// @opennextjs/cloudflare's entry imports "server-only", which isn't
// resolvable outside a real Next.js server build - mock it out rather than
// let applicationAiWorkflowService.ts's static import of backgroundDispatch
// drag it in at module-load time.
vi.mock("@/server/lib/waitUntil", () => ({
  backgroundDispatch: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/ai/application-agents/finalizationService", () => ({
  finalizeWorkflow: vi.fn().mockResolvedValue("resume-version-1"),
}));

vi.mock("@/lib/ai/routing", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ai/routing")>("@/lib/ai/routing");
  return {
    ...actual,
    callWithUsageTracking: vi.fn(),
  };
});

import { processWorkflowStage } from "@/server/services/applicationAiWorkflowService";
import {
  findWorkflowById,
  commitStageResult,
  createStageRun,
  listStageRuns,
  listArtifacts,
  updateStageRun,
  updateWorkflowStatus,
} from "@/server/repositories/applicationAiWorkflowRepository";
import { callWithUsageTracking, AiRouteCallError } from "@/lib/ai/routing";
import { EVIDENCE_TAILORING_VERSION } from "@/lib/ai/application-agents/resumeTailoring";
import { RESUME_EVIDENCE_VARIANT } from "@/lib/ai/application-agents/workflowStages";

function hiringPanelWorkflow() {
  return {
    id: "wf-1",
    application_id: "app-1",
    status: "queued",
    current_stage: 1, // index 1 = application_hiring_panel (0=resume_forge, 1=hiring_panel, 2=final_polish)
    config_snapshot: { candidateId: "cand-1", job: {}, baseResume: {}, evidence: [], routingStateId: "state-1" },
    started_by: null,
  } as any;
}

function mockCallResult(reviewOutput: Record<string, unknown>) {
  return {
    result: reviewOutput,
    providerName: "google",
    aiKeyId: "key-1",
    model: "gemini",
    routeRank: 1,
  };
}

const forgeArtifact = { id: "forge-draft", automation_id: "application_resume_forge" };
const forgeRun = {
  automation_id: "application_resume_forge",
  sequence_number: 1,
  attempt_number: 1,
  status: "success",
  output_artifact_id: forgeArtifact.id,
};

function mockCompletedForge() {
  vi.mocked(listStageRuns).mockResolvedValue([forgeRun] as any);
  vi.mocked(listArtifacts).mockResolvedValue([forgeArtifact] as any);
}

it("uses verified local Opportunity edits during provider cooldown and advances without re-running Forge", async () => {
  vi.clearAllMocks();
  const workflow = {
    ...hiringPanelWorkflow(),
    status: "running", current_stage: 3, lock_version: 1,
    config_snapshot: {
      ...hiringPanelWorkflow().config_snapshot,
      pipelineVariant: RESUME_EVIDENCE_VARIANT, evidenceTailoringVersion: EVIDENCE_TAILORING_VERSION,
      evidenceConfigs: { application_opportunity_reviewer: { is_active: true, max_attempts: 2, timeout_ms: 5000 } },
      job: { title: "CAD Technician", description: "AutoCAD drawings." },
      baseResume: { content: {
        skills: [{ name: "Tools", skills: ["AutoCAD"] }],
        experience: [{ title: "Technician", company: "Previous employer", bullets: ["Drafted 12 drawings using AutoCAD."] }],
      } },
    },
  };
  vi.mocked(findWorkflowById).mockResolvedValue(workflow);
  const previous = [
    forgeArtifact,
    { id: "panel-review", automation_id: "application_hiring_panel", data: { risk: "clear", evidenceIssues: [] } },
    { id: "polished", automation_id: "application_final_polish", data: { prioritizedIds: [], tailoringEdits: [] } },
  ];
  vi.mocked(listArtifacts).mockResolvedValue(previous as any);
  vi.mocked(listStageRuns).mockResolvedValue(previous.map((entry, i) => ({
    ...forgeRun, automation_id: entry.automation_id, sequence_number: i + 1, output_artifact_id: entry.id,
  })) as any);
  vi.mocked(callWithUsageTracking).mockRejectedValue(new AiRouteCallError("Provider cooling down", {
    aiKeyId: null, provider: "opencode", model: "glm-5.3-flash", routeRank: 1, errorCode: "quota_exhausted",
  }));

  await processWorkflowStage("wf-1", 1);

  expect(callWithUsageTracking).toHaveBeenCalledTimes(1);
  expect(callWithUsageTracking).toHaveBeenCalledWith("application_opportunity_reviewer", expect.anything(), expect.any(Function));
  expect(commitStageResult).toHaveBeenCalledWith(expect.objectContaining({
    provider: "deterministic", inputTokens: 0, outputTokens: 0,
    output: expect.objectContaining({
      automationId: "application_opportunity_reviewer",
      data: { selected: [], skillCategories: [], tailoringEditIds: ["edit-b0.0"], providerFallback: "quota_exhausted" },
    }),
  }));
  expect(updateWorkflowStatus).toHaveBeenCalledWith("wf-1", "queued", expect.objectContaining({ current_stage: 4 }), 1);
});

describe("processWorkflowStage — Hiring Panel gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (findWorkflowById as any).mockResolvedValue(hiringPanelWorkflow());
    mockCompletedForge();
    vi.mocked(updateStageRun).mockResolvedValue(true);
    (callWithUsageTracking as any).mockResolvedValue(mockCallResult({
      atsScore: 9,
      recruiterScore: 9,
      roleFitScore: 9,
      truthfulnessRisk: 1,
      passFail: "pass",
    }));
  });

  it("hard-fail-grade score does NOT stop the pipeline — still reaches Final Polish", async () => {
    const hardFailGradeReview = {
      atsScore: 2, // would have been below the old MIN_ATS_SCORE (4) hard-fail threshold
      recruiterScore: 8,
      roleFitScore: 8,
      truthfulnessRisk: 9, // would have exceeded the old MAX_TRUTH_RISK (7) threshold
      passFail: "fail",
      requiredEdits: [{ issueId: "x", severity: "critical", description: "fabricated PE license" }],
    };
    (callWithUsageTracking as any).mockResolvedValue(
      mockCallResult(hardFailGradeReview)
    );

    await processWorkflowStage("wf-1");

    // Must NOT be marked failed — Hiring Panel's findings (however severe)
    // are Final Polish's job to fix, not a reason to stop the pipeline.
    const failedCall = (updateWorkflowStatus as any).mock.calls.find(
      (c: any[]) => c[1] === "failed"
    );
    expect(failedCall).toBeFalsy();

    // Must have advanced past Hiring Panel (queued for Final Polish).
    const queuedCall = (updateWorkflowStatus as any).mock.calls.find(
      (c: any[]) => c[1] === "queued" && c[2]?.current_stage === 2
    );
    expect(queuedCall).toBeTruthy();
  });

  it("borderline ('review') score does NOT stop the pipeline — continues past Hiring Panel", async () => {
    const borderlineReview = {
      atsScore: 5, // below REVIEW_ATS_THRESHOLD (6) -> action: "review", not "fail"
      recruiterScore: 6,
      roleFitScore: 6,
      truthfulnessRisk: 2,
      passFail: "pass",
    };
    (callWithUsageTracking as any).mockResolvedValue(
      mockCallResult(borderlineReview)
    );

    await processWorkflowStage("wf-1");

    // Must NOT be marked failed or left in a blocking "waiting" state.
    const failedCall = (updateWorkflowStatus as any).mock.calls.find(
      (c: any[]) => c[1] === "failed" || c[1] === "waiting"
    );
    expect(failedCall).toBeFalsy();

    // Must have advanced past Hiring Panel (queued for next stage).
    const queuedCall = (updateWorkflowStatus as any).mock.calls.find(
      (c: any[]) => c[1] === "queued" && c[2]?.current_stage === 2
    );
    expect(queuedCall).toBeTruthy();
  });

  it("clean auto-pass score does not stop the pipeline", async () => {
    const cleanReview = {
      atsScore: 9,
      recruiterScore: 9,
      roleFitScore: 9,
      truthfulnessRisk: 1,
      passFail: "pass",
    };
    (callWithUsageTracking as any).mockResolvedValue(
      mockCallResult(cleanReview)
    );

    await processWorkflowStage("wf-1");

    const failedCall = (updateWorkflowStatus as any).mock.calls.find(
      (c: any[]) => c[1] === "failed"
    );
    expect(failedCall).toBeFalsy();
    expect(updateWorkflowStatus).toHaveBeenCalledWith("wf-1", "queued", expect.objectContaining({ current_stage: 2 }), 1);
  });

  it("persists Hiring Panel's attached .qa onto the stage run as qa_facts, in a SEPARATE update from the success write (Phase 2 consumption point c)", async () => {
    // Deliberately a separate call from the success write: a schema drift on
    // this purely-observational column must never take the whole stage
    // completion down with it - confirmed live (2026-09-29), see this
    // service's own comment at the qa_facts write site.
    const qa = { ok: true, hardFailures: [], warnings: [], facts: { pageFit: null, bulletCounts: [], duplicateSkills: [], skillsOutsidePool: [], identityDrift: [], coverage: [], wordCount: 120 } };
    (callWithUsageTracking as any).mockResolvedValue(
      mockCallResult({ atsScore: 9, recruiterScore: 9, roleFitScore: 9, truthfulnessRisk: 1, passFail: "pass", qa })
    );

    await processWorkflowStage("wf-1");

    expect(commitStageResult).toHaveBeenCalledWith(expect.objectContaining({
      sequence: 2,
      output: expect.objectContaining({ automationId: "application_hiring_panel" }),
    }));

    const qaFactsCall = (updateStageRun as any).mock.calls.find((c: any[]) => c[1]?.qa_facts !== undefined);
    expect(qaFactsCall).toBeTruthy();
    expect(qaFactsCall[1].qa_facts).toBe(JSON.stringify(qa));
  });

  it("never even attempts a qa_facts write when the stage output carries no .qa (e.g. Resume Forge)", async () => {
    (callWithUsageTracking as any).mockResolvedValue(
      mockCallResult({ atsScore: 9, recruiterScore: 9, roleFitScore: 9, truthfulnessRisk: 1, passFail: "pass" })
    );

    await processWorkflowStage("wf-1");

    const qaFactsCall = (updateStageRun as any).mock.calls.find((c: any[]) => c[1]?.qa_facts !== undefined);
    expect(qaFactsCall).toBeFalsy();
  });

  it("does not fail the stage when persisting qa_facts throws (e.g. the column doesn't exist yet on production)", async () => {
    const qa = { ok: true, hardFailures: [], warnings: [], facts: { pageFit: null, bulletCounts: [], duplicateSkills: [], skillsOutsidePool: [], identityDrift: [], coverage: [], wordCount: 50 } };
    (callWithUsageTracking as any).mockResolvedValue(
      mockCallResult({ atsScore: 9, recruiterScore: 9, roleFitScore: 9, truthfulnessRisk: 1, passFail: "pass", qa })
    );
    (updateStageRun as any).mockImplementation(async (_id: string, updates: any) => {
      if (updates?.qa_facts !== undefined) {
        throw new Error('column "qa_facts" of relation "application_ai_stage_runs" does not exist');
      }
      return true;
    });

    await processWorkflowStage("wf-1");

    // The workflow still advances when the optional QA write fails.
    const failedCall = (updateWorkflowStatus as any).mock.calls.find((c: any[]) => c[1] === "failed");
    expect(failedCall).toBeFalsy();
    const queuedCall = (updateWorkflowStatus as any).mock.calls.find((c: any[]) => c[1] === "queued" && c[2]?.current_stage === 2);
    expect(queuedCall).toBeTruthy();
  });

  it("allocates a new stage-run identity after a stale attempt already exists", async () => {
    (listStageRuns as any).mockResolvedValue([forgeRun, {
      automation_id: "application_hiring_panel",
      sequence_number: 2,
      attempt_number: 1,
    }]);

    await processWorkflowStage("wf-1");

    expect(createStageRun).toHaveBeenCalledWith(expect.objectContaining({
      workflowId: "wf-1",
      sequenceNumber: 2,
      attemptNumber: 2,
    }));
  });

  it("advances the stage-run identity when two dispatchers race on INSERT", async () => {
    (createStageRun as any)
      .mockRejectedValueOnce({
        code: "23505",
        constraint: "application_ai_stage_runs_workflow_id_sequence_number_attem_key",
      })
      .mockResolvedValueOnce({ id: "stage-run-2" });

    await processWorkflowStage("wf-1");

    expect((createStageRun as any).mock.calls.slice(-2)).toEqual([
      [expect.objectContaining({ attemptNumber: 1 })],
      [expect.objectContaining({ attemptNumber: 2 })],
    ]);
  });

  it("persists the normalized invalid_output code for malformed provider output", async () => {
    (callWithUsageTracking as any).mockRejectedValue(new AiRouteCallError(
      "Provider returned malformed JSON",
      {
        aiKeyId: null,
        provider: "google_vertex_proxy",
        model: "gemini-2.5-flash-lite",
        routeRank: 1,
        errorCode: "invalid_output",
      },
    ));

    await processWorkflowStage("wf-1");

    const failedStageCall = (updateStageRun as any).mock.calls.find(
      (c: any[]) => c[1]?.status === "failed",
    );
    expect(failedStageCall?.[1]?.error_code).toBe("invalid_output");
  });

  it("uses a fresh artifact read when recovering at the finalization boundary", async () => {
    const completedStageWorkflow = {
      ...hiringPanelWorkflow(),
      status: "running",
      current_stage: 3,
      lock_version: 7,
    };
    (findWorkflowById as any).mockResolvedValue(completedStageWorkflow);
    const artifacts = [
      "application_job_lens",
      "application_resume_forge",
      "application_hiring_panel",
      "application_final_polish",
    ].map((automation_id, index) => ({
      id: `artifact-${index + 1}`,
      workflow_id: "wf-1",
      automation_id,
      sequence_number: Math.max(1, index),
      schema_version: "v1",
      content_hash: `hash-${index + 1}`,
      data: { exportReady: true },
      created_at: new Date().toISOString(),
    }));
    (listArtifacts as any).mockResolvedValue(artifacts);
    (listStageRuns as any).mockResolvedValue(artifacts.slice(1).map(artifact => ({
      sequence_number: artifact.sequence_number,
      attempt_number: 1,
      status: "success",
      output_artifact_id: artifact.id,
    })));

    await processWorkflowStage("wf-1", 7);

    expect(listArtifacts).toHaveBeenCalledWith("wf-1", { fresh: true });
    const { finalizeWorkflow } = await import("@/lib/ai/application-agents/finalizationService");
    expect(finalizeWorkflow).toHaveBeenCalledWith("wf-1", 7, artifacts);
  });

  it("rewinds final polish to the first missing required agent artifact", async () => {
    // current_stage: 2 = application_final_polish under the 3-stage
    // numbering (0=resume_forge, 1=hiring_panel, 2=final_polish). The
    // artifacts fixture below (job_lens + resume_forge only, both written
    // together by Resume Forge's merged stage - see resumeForge.ts's
    // analyzeJob()) represents "Resume Forge done, Hiring Panel not yet
    // run", so the rewind should land one stage back, at hiring_panel (1).
    const finalPolishWorkflow = {
      ...hiringPanelWorkflow(),
      status: "running",
      current_stage: 2,
      lock_version: 9,
    };
    (findWorkflowById as any).mockResolvedValue(finalPolishWorkflow);
    (listArtifacts as any).mockResolvedValue([
      { automation_id: "application_job_lens" },
      forgeArtifact,
    ]);

    await processWorkflowStage("wf-1", 9);

    const rewind = (updateWorkflowStatus as any).mock.calls.find(
      (c: any[]) => c[1] === "queued" && c[2]?.current_stage === 1,
    );
    expect(rewind?.[2]?.last_error).toContain("application_hiring_panel");
    const { finalizeWorkflow } = await import("@/lib/ai/application-agents/finalizationService");
    expect(finalizeWorkflow).not.toHaveBeenCalled();
  });
});

// Phase 5 (2026-09-28): a provider-capacity cooldown (rate_limit /
// quota_exhausted) used to requeue every 15 minutes forever - it never
// incremented stage_retry_count (provider capacity isn't a content/agent
// attempt), so it could never reach max_attempts on its own. These tests
// pin the new cooldown_retry_count bound.
describe("processWorkflowStage — provider-capacity cooldown bound", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCompletedForge();
  });

  function rateLimitError() {
    return new AiRouteCallError("Provider rate limited", {
      aiKeyId: "key-1",
      provider: "opencode",
      model: "glm-5.3",
      routeRank: 1,
      errorCode: "rate_limit",
    });
  }

  it("requeues (not fails) and increments cooldown_retry_count while under the bound", async () => {
    // processWorkflowStage re-claims via claimWorkflowById (overwriting `wf`)
    // whenever status==="queued" AND no explicit lock version is passed -
    // pass one here so findWorkflowById's mock shape (with cooldown_retry_count
    // set) is what the function actually uses, matching the pattern the other
    // stage-boundary tests in this file already use (processWorkflowStage("wf-1", 7)).
    (findWorkflowById as any).mockResolvedValue({ ...hiringPanelWorkflow(), status: "running", lock_version: 1, cooldown_retry_count: 3 });
    (callWithUsageTracking as any).mockRejectedValue(rateLimitError());

    await processWorkflowStage("wf-1", 1);

    const queuedCall = (updateWorkflowStatus as any).mock.calls.find((c: any[]) => c[1] === "queued");
    expect(queuedCall).toBeDefined();
    expect(queuedCall?.[2]?.cooldown_retry_count).toBe(4);
    expect(queuedCall?.[2]?.next_retry_at).toBeTruthy();
    const failedCall = (updateWorkflowStatus as any).mock.calls.find((c: any[]) => c[1] === "failed");
    expect(failedCall).toBeUndefined();
  });

  it("converts to a real failure once the cooldown budget (8 cycles) is exhausted", async () => {
    (findWorkflowById as any).mockResolvedValue({ ...hiringPanelWorkflow(), status: "running", lock_version: 1, cooldown_retry_count: 8 });
    (callWithUsageTracking as any).mockRejectedValue(rateLimitError());

    await processWorkflowStage("wf-1", 1);

    const failedCall = (updateWorkflowStatus as any).mock.calls.find((c: any[]) => c[1] === "failed");
    expect(failedCall).toBeDefined();
    expect(failedCall?.[2]?.last_error).toContain("gave up after 8 provider-capacity cooldown cycles");
    const queuedCall = (updateWorkflowStatus as any).mock.calls.find((c: any[]) => c[1] === "queued");
    expect(queuedCall).toBeUndefined();
  });

  it("resets cooldown_retry_count to 0 once a stage succeeds", async () => {
    (findWorkflowById as any).mockResolvedValue({ ...hiringPanelWorkflow(), status: "running", lock_version: 1, cooldown_retry_count: 5 });
    (callWithUsageTracking as any).mockResolvedValue(
      mockCallResult({ atsScore: 9, recruiterScore: 9, roleFitScore: 9, truthfulnessRisk: 1, passFail: "pass" }),
    );

    await processWorkflowStage("wf-1", 1);

    const advanceCall = (updateWorkflowStatus as any).mock.calls.find(
      (c: any[]) => c[1] === "queued" && c[2]?.current_stage === 2,
    );
    expect(advanceCall?.[2]?.cooldown_retry_count).toBe(0);
  });
});
