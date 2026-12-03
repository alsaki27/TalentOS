// Shared agent contracts for the multi-agent application pipeline.
// Every agent input/output has a runtime-validated schema.

import type { AiProvider } from "@/lib/ai/provider";

// ── Agent identifiers ──

export type ApplicationAgentId =
  | "application_job_lens"
  | "application_resume_forge"
  | "application_hiring_panel"
  | "application_final_polish"
  | "application_opportunity_reviewer"
  | "application_release_editor"
  | "copilot_fill_planner"
  | "copilot_question_answerer"
  | "copilot_ceo"
  | "copilot_form_analyst"
  | "copilot_compliance"
  | "copilot_correction_reviewer"
  | "copilot_cover_letter";

export const APPLICATION_AGENT_IDS: ApplicationAgentId[] = [
  "application_resume_forge",
  "application_hiring_panel",
  "application_final_polish",
  "copilot_fill_planner",
  "copilot_question_answerer",
  "copilot_ceo",
  "copilot_form_analyst",
  "copilot_compliance",
  "copilot_correction_reviewer",
  "copilot_cover_letter"
];

export interface ApplicationAgentMeta {
  id: ApplicationAgentId;
  displayName: string;
  sequenceNumber: number;
  description: string;
}

export const APPLICATION_AGENT_METAS: Record<ApplicationAgentId, ApplicationAgentMeta> = {
  // No longer its own pipeline stage (folded into Resume Forge - see
  // resumeForge.ts's analyzeJob()) but kept here, at Resume Forge's own
  // sequenceNumber, so historical stage_runs/artifacts written before the
  // merge (automation_id = 'application_job_lens') still render a real
  // label instead of falling through to an "unknown automation" display.
  application_job_lens: {
    id: "application_job_lens",
    displayName: "Job Lens",
    sequenceNumber: 1,
    description: "Analyze the JD and extract requirements (folded into Resume Forge)",
  },
  application_resume_forge: {
    id: "application_resume_forge",
    displayName: "Resume Forge",
    sequenceNumber: 1,
    description: "Analyze the job, then produce an evidence-supported tailored draft",
  },
  application_hiring_panel: {
    id: "application_hiring_panel",
    displayName: "Hiring Panel",
    sequenceNumber: 2,
    description: "Grade as recruiter, HR manager, and ATS",
  },
  application_final_polish: {
    id: "application_final_polish",
    displayName: "Final Polish",
    sequenceNumber: 3,
    description: "Apply approved feedback and run final QA",
  },
  application_opportunity_reviewer: {
    id: "application_opportunity_reviewer", displayName: "Opportunity Reviewer",
    sequenceNumber: 4, description: "Identify material gaps with supporting evidence",
  },
  application_release_editor: {
    id: "application_release_editor", displayName: "Release Editor",
    sequenceNumber: 5, description: "Resolve remaining evidence placement and validate the document",
  },
  copilot_fill_planner: {
    id: "copilot_fill_planner",
    displayName: "Copilot Fill Planner",
    sequenceNumber: 5,
    description: "Plan auto-fill for extension",
  },
  copilot_question_answerer: {
    id: "copilot_question_answerer",
    displayName: "Copilot Question Answerer",
    sequenceNumber: 6,
    description: "Answer custom application questions",
  },
  copilot_ceo: {
    id: "copilot_ceo",
    displayName: "Copilot CEO",
    sequenceNumber: 7,
    description: "Reviews sub-agent performance, proposes prompt upgrades, files tickets for unresolved questions",
  },
  copilot_form_analyst: {
    id: "copilot_form_analyst",
    displayName: "Copilot Form Analyst",
    sequenceNumber: 8,
    description: "Classifies ATS platform/form structure per domain (cached)",
  },
  copilot_compliance: {
    id: "copilot_compliance",
    displayName: "Copilot Compliance",
    sequenceNumber: 9,
    description: "Resolves standing-default policy fields (veteran, disability, sponsorship, relocation, rehire)",
  },
  copilot_correction_reviewer: {
    id: "copilot_correction_reviewer",
    displayName: "Copilot Correction Reviewer",
    sequenceNumber: 10,
    description: "Judges whether a recorded fill-plan correction is genuine and worth replaying",
  },
  copilot_cover_letter: {
    id: "copilot_cover_letter",
    displayName: "Copilot Cover Letter",
    sequenceNumber: 11,
    description: "Drafts a 1-page cover letter from the tailored resume, candidate info, and job description",
  },
};

// ── Workflow status ──

export type WorkflowStatus = "queued" | "running" | "waiting" | "failed" | "cancelled" | "completed";
export type StageRunStatus = "pending" | "running" | "success" | "failed" | "skipped" | "cancelled";

// ── Provider snapshot ──

export interface ProviderSnapshot {
  providerName: string;
  aiKeyId: string | null;
  model: string | null;
  routeRank: number | null;
}

// ── Agent context (passed into every agent) ──

export interface AgentContext {
  applicationId: string;
  candidateId: string;
  job: AgentJobData;
  baseResume: AgentResumeData;
  evidence: AgentEvidenceItem[];
  // Candidate Truth Ledger: recruiter-confirmed skills (candidates.verified_skills)
  // that supplement candidate_evidence's narrative entries - a fast-path source
  // of truth for skills that are real but weren't written into the base resume
  // text or documented as a full evidence entry.
  verifiedSkills: string[];
  previousOutputs: Record<string, ArtifactRecord>;
  sourceOfTruth: SourceOfTruthData | null;
  // Resume Forge only (set by processWorkflowStage, never serialized into the
  // stage input artifact). The merged stage can make up to 4 sequential
  // provider calls; these let the job-analysis half survive a provider
  // fallover (in-memory memo) or a timed-out attempt (persisted checkpoint)
  // instead of being recomputed from scratch each time.
  jobAnalysisMemo?: unknown;
  onJobAnalysis?: (analysis: unknown) => Promise<void>;
  // Resume Forge only (set by processWorkflowStage). Phase 5 (2026-09-29):
  // checked immediately before the OPTIONAL coverage-retry provider call (the
  // one call in this stage whose loss is fully recoverable - skipping it just
  // means a requirement stays reported as missing, the same outcome as a
  // failed retry today) so a lost workflow claim stops paying for a second AI
  // call whose output is already guaranteed to be discarded. Not applied to
  // the stage's primary calls, which are the stage's unavoidable core work.
  isClaimStillValid?: () => Promise<boolean>;
  // Set only by scripts/replay-pipeline-sample.ts (the offline A/B replay
  // harness). Suppresses every write an agent would otherwise make against
  // live data - today just Resume Forge's jobs.job_analysis cache write-back
  // - so replaying a historical workflow can never mutate the row it read.
  // Never set by any real pipeline run.
  benchmarkMode?: boolean;
  // Phase 0 A/B seam: this workflow's config_snapshot.pipelineVariant, pinned
  // at startWorkflow() time. null for the overwhelming majority of workflows.
  // See startWorkflow's own doc comment for how/why this gets set.
  pipelineVariant?: string | null;
  evidenceTailoringVersion?: string;
  // Phase 5 Regenerate reuse: a prior run's requirementAnalysis, reused by
  // resumeForge.ts's analyzeJob() when present - see startWorkflow's doc
  // comment for how this gets populated.
  cachedRequirementAnalysis?: unknown[] | null;
}

export interface AgentJobData {
  id: string;
  title: string;
  company: string | null;
  location: string | null;
  description: string | null;
  rawDescription: string | null;
  employmentType: string | null;
  seniorityLevel: string | null;
  salaryRange: string | null;
  // Job Lens's cached job-only analysis (093_job_analysis_cache.sql) - named
  // to match the real jobs table columns, since ctx.job is actually the raw
  // DB row (snake_case) at runtime despite this interface's otherwise-
  // camelCase fields; every consumer already treats ctx.job as `any` rather
  // than trusting this shape, so matching the real column names here is more
  // useful than staying consistent with the rest of the interface.
  job_analysis?: unknown;
  job_analysis_schema_version?: string | null;
}

export interface AgentResumeData {
  id: string;
  title: string | null;
  content: unknown;
  skills: string[];
  experience: {
    title: string;
    company: string;
    startDate: string | null;
    endDate: string | null;
    bullets: string[];
  }[];
  education: {
    degree: string;
    school: string;
    field: string | null;
    graduationDate: string | null;
  }[];
  certifications: string[];
}

export interface AgentEvidenceItem {
  id: string;
  title: string;
  description: string;
  relatedSkills: string[];
  confidenceScore: number;
  source: string;
}

// ── Source of Truth ── (fetched live at pipeline trigger, not from cache)
export interface SourceOfTruthData {
  // All confirmed skills: base resume skills + all accepted SoT suggestions.
  // Fetched live from candidate_source_of_truth + candidates.notes at trigger time.
  confirmedSkills: string[];
  // Snapshot of candidates.notes at the moment the pipeline was triggered.
  // Internal AI context only — never appears in resume output.
  notesContext: string | null;
}

// ── Artifact record (immutable, versioned output) ──

export interface ArtifactRecord {
  id: string;
  automationId: string;
  sequenceNumber: number;
  schemaVersion: string;
  contentHash: string;
  data: unknown;
  createdAt: string;
}

// ── Stage run record ──

export interface StageRunRecord {
  id: string;
  workflowId: string;
  automationId: string;
  sequenceNumber: number;
  attemptNumber: number;
  status: StageRunStatus;
  providerSnapshot: ProviderSnapshot | null;
  promptVersion: string | null;
  inputArtifactId: string | null;
  outputArtifactId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: number | null;
  latencyMs: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

// ── Agent function signature ──

export interface AgentOptions {
  system_prompt?: string;
  temperature?: number;
  max_output_tokens?: number;
  timeout_ms?: number;
}

export type AgentFunction<I, O> = (
  input: I,
  provider: AiProvider,
  context: AgentContext
) => Promise<O>;
