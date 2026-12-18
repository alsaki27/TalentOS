// Finalization service — creates a proper application_resume_versions row
// linked explicitly to the workflow, target_job, application, job, and candidate.
// Persists the Final Polish output as a draft resume version regardless of its
// exportReady flag (see comment below) — only a missing artifact blocks this.
// Idempotent: calling twice returns the existing result.
//
// Atomicity boundary:
//   The CTE+workflow update+packet upsert run inside a single Neon
//   sql.transaction(). If any query fails, the entire transaction rolls back,
//   preventing partial finalization (a stale workflow marked completed without
//   a version row, or a version row without a packet). The activity log is
//   best-effort — failure there does not roll back the core finalization.

import { updateWorkflowStatus, listArtifacts, type ArtifactRow } from "@/server/repositories/applicationAiWorkflowRepository";
import { query, queryOne, sql as getSql } from "@/server/db/neon";
import { logActivity } from "@/lib/activity";
import { finalResumeToStudioDocument } from "./finalResumeToStudioDocument";
import type { FinalResumeV1, ReviewScoreV1 } from "./schemas";
import { enforceEducationIntegrity, enforceExperienceIntegrity, readBaseSummary } from "./resumeIntegrity";
import { auditAndRepairResumeVersionIdentity } from "./postFinalizeIdentityAudit";
import { normalizeResumeContentForExport } from "@/lib/falood/resumeDocumentAdapters";
import { renderResumePdfDoc } from "@/lib/falood/skarionPdfDocument";
import { archiveResumeToSharePoint } from "@/server/services/resumeSharePointArchiveService";
import { computeFinalScores, resumeDocumentText } from "./finalResumeScoring";
import type { JobAnalysisV1 } from "./schemas";
import {
  computeQualificationFit,
  evidenceQualificationRequirements,
  QUALIFICATION_FIT_RUBRIC_VERSION,
  resolveQualificationJobDescription,
  type QualificationFitResult,
} from "./qualificationFit";
import { RESUME_EVIDENCE_VARIANT } from "./workflowStages";
import { EVIDENCE_TAILORING_VERSION, readTailoringPosting } from "./resumeTailoring";
import { sha256Hex } from "@/lib/sha256";

export async function finalizeWorkflow(
  workflowId: string,
  expectedLockVersion?: number,
  preloadedArtifacts?: ArtifactRow[],
): Promise<string | null> {
  // Cloudflare Hyperdrive caches SELECT results (query-shape + params) for a
  // short TTL. processWorkflowStage already ran this exact listArtifacts
  // query moments earlier, before Final Polish's own artifact existed
  // (previousArtifacts, fetched pre-stage). Calling listArtifacts() again
  // here - right after creating that artifact, well inside the cache window
  // - can replay that same stale pre-artifact result and make a genuinely
  // successful Final Polish run look like "no artifact found." Confirmed
  // live 2026-09-22: workflow marked failed ~1s after its own final_polish
  // artifact row committed, moments after the VPS/Hyperdrive migration
  // introduced caching that didn't exist against the old Neon endpoint. The
  // caller already has the authoritative post-write artifact list in hand,
  // so prefer that over re-querying through the cache.
  // If the caller did not already hold the authoritative post-write list,
  // force a locking read. A plain SELECT can be served from Hyperdrive's
  // read cache immediately after Final Polish commits its artifact.
  const artifacts = preloadedArtifacts ?? (await listArtifacts(workflowId, { fresh: true }));

  const wf = await queryOne<{
    id: string; application_id: string; candidate_id: string; job_id: string | null; base_resume_id: string | null;
    config_snapshot: any; created_at: string;
  }>(
    `SELECT w.id, w.application_id, w.base_resume_id, w.config_snapshot, w.created_at,
            a.candidate_id, a.job_id
     FROM application_ai_workflows w
     JOIN applications a ON w.application_id = a.id
     WHERE w.id = $1`,
    [workflowId]
  );
  if (!wf) throw new Error(`Workflow not found: ${workflowId}`);

  // application_ai_workflows.base_resume_id's FK references base_resumes(id)
  // directly (confirmed live via pg_constraint) - startWorkflow() now stores
  // the real base_resumes.id there, so no extra indirection is needed here.
  // An earlier version of this comment/code assumed the opposite (that the
  // FK referenced application_resume_versions(id)) and resolved it via a
  // second lookup that - now that startWorkflow is fixed - would look up
  // application_resume_versions using a base_resumes id, finding nothing.
  const realBaseResumeId = wf.base_resume_id ?? null;

  const evidenceVersion = wf.config_snapshot?.pipelineVariant === RESUME_EVIDENCE_VARIANT;
  const finalArtifact = artifacts.find(a => a.automation_id === (evidenceVersion ? "application_release_editor" : "application_final_polish"));
  const finalData = finalArtifact?.data;

  if (!finalData) {
    const errMsg = "No Final Polish artifact found — pipeline incomplete.";
    await updateWorkflowStatus(workflowId, "failed", { last_error: errMsg }, expectedLockVersion);
    await query("UPDATE applications SET resume_generation_status = 'failed', resume_generation_error = $1 WHERE id = $2",
      [errMsg, wf.application_id]);
    return null;
  }

  // exportReady is a quality signal (single-page fit, no empty experience
  // section — see prompts/finalPolish.ts), not a safety gate: fabricated
  // claims are handled separately via requiredEdits/rejectedIssueIds, which
  // Final Polish is instructed to always resolve regardless of exportReady.
  // Previously exportReady !== true hard-failed the whole workflow with NO
  // resume saved anywhere, discarding three real (billed) agent calls' worth
  // of work and leaving the AE with nothing to open in Studio — worse than a
  // resume that needs a manual once-over. exportReady/unresolvedWarnings are
  // already surfaced as a "not ready" badge + warning list on the AI
  // findings page, so persisting it as a draft loses no visibility.
  const exportReady = (finalData as any)?.exportReady === true;

  const tj = await queryOne<{ id: string }>(
    `SELECT id FROM target_jobs
     WHERE candidate_id = $1 AND job_id = (SELECT job_id FROM applications WHERE id = $2)
     ORDER BY created_at DESC LIMIT 1`,
    [wf.candidate_id, wf.application_id]
  );
  if (!tj) throw new Error(`No target_job found for candidate ${wf.candidate_id}`);

  // ATS score comes from the Hiring Panel review (ReviewScoreV1.atsScore, 0-10),
  // not the Final Polish QA score — that's the recruiter/HR/ATS-blend the studio
  // and queue surface to the applicant worker. Fall back to finalQaScore only
  // if the review artifact is somehow missing.
  const reviewArtifact = artifacts.find((a) => a.automation_id === "application_hiring_panel");
  const reviewData = reviewArtifact?.data as ReviewScoreV1 | undefined;
  // Some older hiring-panel artifacts contain a placeholder 0 even when Final
  // Polish produced a valid QA score. Prefer a positive, finite panel score;
  // otherwise use the final QA score instead of persisting a misleading zero.
  const panelAts = typeof reviewData?.atsScore === "number" && Number.isFinite(reviewData.atsScore)
    ? reviewData.atsScore : null;
  const finalQa = typeof (finalData as any).finalQaScore === "number" && Number.isFinite((finalData as any).finalQaScore)
    ? (finalData as any).finalQaScore : null;
  const atsScore = panelAts !== null && panelAts > 0 ? panelAts : finalQa ?? panelAts;
  const truthScore =
    typeof reviewData?.truthfulnessRisk === "number" ? Math.max(0, 10 - reviewData.truthfulnessRisk) : null;

  // pageFit is Final Polish's own measured (never LLM-guessed) page-fit
  // result - see hiringPanel.ts/finalPolish.ts/pageFitThresholds.ts.
  // one_page_fit_score is a simple 0-100 convenience number for quick
  // sorting/badges; page_fit_metrics carries the full detail.
  const finalPolishPageFit = (finalData as FinalResumeV1)?.pageFit ?? null;
  const onePageFitScore = finalPolishPageFit ? Math.round(finalPolishPageFit.contentUtilization * 1000) / 10 : null;
  const pageFitMetricsJson = finalPolishPageFit ? JSON.stringify(finalPolishPageFit) : null;

  // The agent schema (FinalResumeV1) carries no contact/identity data; the
  // studio's ResumeDocument shape needs the candidate's header, which lives on
  // the base resume content. Prefer the freshest base_resumes.content via
  // base_resume_id, falling back to the immutable workflow snapshot.
  let baseContent: any = null;
  if (realBaseResumeId && !evidenceVersion) {
    const baseRow = await queryOne<{ content: any }>(
      "SELECT content FROM base_resumes WHERE id = $1",
      [realBaseResumeId]
    );
    baseContent = baseRow?.content ?? null;
  }
  if (!baseContent) {
    baseContent = (wf.config_snapshot?.baseResume as any)?.content ?? null;
  }

  // Finalization is the last safety boundary. Never persist an AI document that
  // silently dropped the candidate's employment or education. Final Polish has
  // its own integrity guard, but this protects production when an older worker,
  // partial artifact, or malformed provider response reaches finalization.
  const safeFinalData = { ...(finalData as FinalResumeV1) };
  const baseExperience = Array.isArray(baseContent?.experience) ? baseContent.experience : [];
  const baseEducation = Array.isArray(baseContent?.education) ? baseContent.education : [];
  if (!evidenceVersion && baseExperience.length > 0) {
    safeFinalData.experience = enforceExperienceIntegrity(
      Array.isArray(safeFinalData.experience) ? safeFinalData.experience : [],
      baseExperience,
    ) as any;
  }
  if (baseEducation.length > 0) {
    safeFinalData.education = enforceEducationIntegrity(
      Array.isArray(safeFinalData.education) ? safeFinalData.education : [],
      baseEducation,
    ) as any;
  }
  // Last-line summary guard: same base-driven rule as Resume Forge and Final
  // Polish. Restore the base summary verbatim if the pipeline lost it; force
  // null when the base resume has no summary (nothing may ever be invented).
  const baseSummaryFinal = readBaseSummary(baseContent);
  if (baseSummaryFinal) {
    if (!safeFinalData.summary || !String(safeFinalData.summary).trim()) {
      safeFinalData.summary = baseSummaryFinal;
      console.warn("[finalizeWorkflow] SUMMARY GUARD: restored base professional summary (pipeline returned none)");
    }
  } else {
    safeFinalData.summary = null;
  }
  if (baseExperience.length > 0 && safeFinalData.experience.length === 0) {
    throw new Error("Final resume safety check failed: employment section is empty");
  }
  if (baseEducation.length > 0 && safeFinalData.education.length === 0) {
    throw new Error("Final resume safety check failed: education section is empty");
  }
  const studioDocument = evidenceVersion ? (finalData as { studioDocument: ReturnType<typeof finalResumeToStudioDocument> }).studioDocument
    : finalResumeToStudioDocument(safeFinalData, baseContent);
  if (!studioDocument) throw new Error("Verified release-stage document is missing");

  // ── FINAL SCORE PASS (after ALL agents + integrity guards) ───────────────
  // Scores persisted here describe the SHIPPED resume, not the mid-pipeline
  // draft Hiring Panel reviewed. Deterministic, no AI call — the reviewer
  // scores are priors, then coverage/disposition/chronology evidence adjusts
  // them (see finalResumeScoring.ts). Falls back to the previous
  // reviewer-based ATS logic only when Job Lens produced no classified
  // requirements (older artifacts).
  const qualificationJobAnalysisArtifact = artifacts
    .filter((a) => a.automation_id === "application_job_lens")
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];
  const qualificationJobAnalysis = qualificationJobAnalysisArtifact?.data as JobAnalysisV1 | undefined;
  const jobLensData = qualificationJobAnalysis;
  const resumeForgeInputArtifact = artifacts
    .filter((a) => a.automation_id === "application_resume_forge:input")
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];
  const resumeForgeContext = evidenceVersion ? wf.config_snapshot : (resumeForgeInputArtifact?.data as any)?.context ?? {};
  const jobSnapshot = resumeForgeContext.job ?? {};
  const sourceOfTruthSnapshot = resumeForgeContext.sourceOfTruth ?? {};
  const groundedTailoring = wf.config_snapshot?.evidenceTailoringVersion === EVIDENCE_TAILORING_VERSION;
  const qualificationJobDescription = groundedTailoring
    ? readTailoringPosting(jobSnapshot).description || null
    : resolveQualificationJobDescription(jobSnapshot, evidenceVersion);
  const qualificationCandidateSnapshot = {
    // Use the exact candidate snapshot Resume Forge analyzed. Falling back to
    // a current base-resume row could make citations resolve against content
    // that was not present when the workflow ran.
    baseResume: resumeForgeContext.baseResume ?? null,
    verifiedSkills: Array.isArray(resumeForgeContext.verifiedSkills) ? resumeForgeContext.verifiedSkills : [],
    sourceOfTruthSkills: Array.isArray(sourceOfTruthSnapshot.confirmedSkills) ? sourceOfTruthSnapshot.confirmedSkills : [],
    evidence: Array.isArray(resumeForgeContext.evidence) ? resumeForgeContext.evidence : [],
  };
  let qualificationFit: QualificationFitResult | null = null;
  let qualificationFitJson: string | null = null;
  let qualificationFitHash: string | null = null;
  try {
    const sourceRequirements = evidenceVersion ? evidenceQualificationRequirements(qualificationJobDescription) : undefined;
    qualificationFit = computeQualificationFit({
      jobDescription: qualificationJobDescription,
      jobTitle: jobSnapshot.title ?? qualificationJobAnalysis?.title ?? null,
      jobAnalysis: qualificationJobAnalysis,
      sourceRequirements,
      ...qualificationCandidateSnapshot,
      evaluatedAt: wf.created_at,
    });
    const qualificationFitArtifactData = {
      ...qualificationFit,
      evaluatedAt: wf.created_at,
      ...(evidenceVersion ? { requirementSource: "frozen_job_description" } : {}),
      sourceHashes: {
        jobDescription: await sha256Hex(qualificationJobDescription ?? ""),
        candidateEvidence: await sha256Hex(JSON.stringify(qualificationCandidateSnapshot)),
        requirementAnalysis: await sha256Hex(JSON.stringify(sourceRequirements ?? qualificationJobAnalysis?.requirementAnalysis ?? [])),
      },
    };
    qualificationFitJson = JSON.stringify(qualificationFitArtifactData);
    qualificationFitHash = await sha256Hex(qualificationFitJson);
  } catch (err: any) {
    // This is an advisory score. An unexpected legacy artifact shape or hash
    // issue must not block the resume that the pipeline just completed.
    console.error(`[finalizeWorkflow] Could not calculate Qualification fit for workflow ${workflowId}:`, err?.message || err);
  }
  const qualificationFitSequence = Math.max(0, ...artifacts.map((artifact) => artifact.sequence_number)) + 1;
  const normalizedFinal = normalizeResumeContentForExport(studioDocument);
  const finalScores = computeFinalScores({
    finalText: resumeDocumentText(normalizedFinal, groundedTailoring),
    requirementAnalysis: jobLensData?.requirementAnalysis ?? null,
    review: reviewData
      ? {
          atsScore: reviewData.atsScore,
          recruiterScore: reviewData.recruiterScore,
          roleFitScore: reviewData.roleFitScore,
          truthfulnessRisk: reviewData.truthfulnessRisk,
          disposition: (reviewData as any)?.disposition ?? null,
          passFail: reviewData.passFail,
        }
      : null,
    finalQaScore: finalQa,
    pageFit: finalPolishPageFit,
    unresolvedWarningCount: Array.isArray((finalData as any)?.unresolvedWarnings)
      ? (finalData as any).unresolvedWarnings.length
      : 0,
  });
  // Legacy fallback (older artifacts without requirementAnalysis): reviewer
  // ATS wins, else final QA. The final score pass already mirrors this inside
  // computeFinalScores when no classified requirements exist, so this only
  // keeps the pre-existing behavior visible for the activity log.
  const legacyAtsScore = panelAts !== null && panelAts > 0 ? panelAts : finalQa ?? panelAts;
  const finalAtsScore = finalScores.atsScore ?? legacyAtsScore ?? null;
  const finalTruthScore = finalScores.truthScore ?? truthScore;
  console.log(
    `[finalizeWorkflow] FINAL SCORES workflow=${workflowId}:`,
    JSON.stringify({ ...finalScores, coverage: finalScores.supportedCoverage })
  );

  // ATOMICITY BOUNDARY (critical path): all three operations run inside a single
  // database transaction via Neon's sql.transaction(). If any query fails, the
  // entire transaction rolls back, preventing partial finalization.
  const jobInfo = await queryOne<{ job_title: string | null }>(
    "SELECT title AS job_title FROM jobs WHERE id = $1",
    [wf.job_id]
  );
  const jobTitle = evidenceVersion ? wf.config_snapshot?.job?.title?.trim() : jobInfo?.job_title?.trim();
  const title = jobTitle ? `${jobTitle} — Tailored Resume` : "AI-Generated Tailored Resume";
  const contentJson = JSON.stringify(studioDocument);
  const dbSql = getSql();
  let versionId: string | null = null;
  try {
    const rows = await dbSql<{ id: string }[]>`
      WITH claim AS MATERIALIZED (
        SELECT w.id, w.application_id, a.ae_stage FROM application_ai_workflows w
        JOIN applications a ON a.id = w.application_id
        WHERE w.id = ${workflowId}::uuid AND w.status = 'running'
          AND (${expectedLockVersion ?? null}::integer IS NULL OR w.lock_version = ${expectedLockVersion ?? null}::integer)
          AND w.claim_expires_at >= NOW()
          AND a.applied_at IS NULL
          AND (a.ai_workflow_id IS NULL OR a.ai_workflow_id = w.id)
        FOR UPDATE OF w, a
      ), inserted AS (
        INSERT INTO application_resume_versions
           (candidate_id, target_job_id, application_id, job_id, workflow_id, base_resume_id,
            title, content, source_type, status, ats_score, truth_score, recruiter_score, role_fit_score,
            one_page_fit_score, page_fit_metrics, updated_by_user_id, updated_source, created_at)
        SELECT ${wf.candidate_id}::uuid, ${tj.id}::uuid, claim.application_id, ${wf.job_id ?? null}::uuid, claim.id, ${realBaseResumeId}::uuid,
               ${title}::text, ${contentJson}::jsonb, 'ai_agent', 'draft', ${finalAtsScore}::double precision, ${finalTruthScore}::double precision,
               ${finalScores.recruiterScore}::double precision, ${finalScores.roleFitScore}::double precision, ${onePageFitScore}::numeric, ${pageFitMetricsJson}::jsonb,
               NULL, 'ai_pipeline_finalization', NOW()
        FROM claim
        ON CONFLICT (workflow_id) WHERE source_type = 'ai_agent'
        DO UPDATE SET content = EXCLUDED.content, ats_score = EXCLUDED.ats_score, truth_score = EXCLUDED.truth_score,
          recruiter_score = EXCLUDED.recruiter_score, role_fit_score = EXCLUDED.role_fit_score,
          one_page_fit_score = EXCLUDED.one_page_fit_score, page_fit_metrics = EXCLUDED.page_fit_metrics, updated_at = NOW()
        WHERE application_resume_versions.status = 'draft'
          AND application_resume_versions.updated_by_user_id IS NULL
        RETURNING id, application_id, workflow_id
      ), version_attached AS (
        UPDATE applications a SET tailored_resume_version_id = inserted.id,
          ai_workflow_id = inserted.workflow_id,
          resume_generation_status = 'ready', resume_generation_completed_at = NOW(), resume_generation_error = NULL,
          ae_stage = CASE WHEN a.ae_stage = 'in_ai_pipeline' THEN 'ready_for_review' ELSE a.ae_stage END,
          application_stage = CASE WHEN COALESCE(a.application_stage,a.ae_stage) = 'in_ai_pipeline' THEN 'ready_for_review' ELSE a.application_stage END,
          ae_stage_updated_at = CASE WHEN a.ae_stage = 'in_ai_pipeline' THEN NOW() ELSE a.ae_stage_updated_at END,
          ae_stage_updated_by_name = CASE WHEN a.ae_stage = 'in_ai_pipeline' THEN 'AI Pipeline (auto)' ELSE a.ae_stage_updated_by_name END,
          application_stage_changed_at = CASE WHEN COALESCE(a.application_stage,a.ae_stage) = 'in_ai_pipeline' THEN NOW() ELSE a.application_stage_changed_at END,
          application_stage_changed_by_name = CASE WHEN COALESCE(a.application_stage,a.ae_stage) = 'in_ai_pipeline' THEN 'AI Pipeline (auto)' ELSE a.application_stage_changed_by_name END
        FROM inserted WHERE a.id = inserted.application_id
        RETURNING a.id AS application_id, inserted.id, inserted.workflow_id
      ), completed AS (
        UPDATE application_ai_workflows w SET status = 'completed', completed_at = NOW(), last_error = NULL,
          claim_expires_at = NULL, claimed_at = NULL, claimed_by = NULL, heartbeat_at = NULL
        FROM version_attached WHERE w.id = version_attached.workflow_id
        RETURNING version_attached.id
      ), history AS (
        INSERT INTO application_stage_history (application_id, from_stage, to_stage, changed_by_name, reason, source)
        SELECT claim.application_id, claim.ae_stage, 'ready_for_review', 'AI Pipeline (auto)', 'AI resume finalization completed', 'ai_pipeline'
        FROM claim JOIN version_attached v ON v.workflow_id = claim.id WHERE claim.ae_stage = 'in_ai_pipeline'
      ), packet AS (
        INSERT INTO application_packets (application_id, base_resume_id, target_job_id, final_resume_version_id, created_by)
        SELECT v.application_id, ${realBaseResumeId}::uuid, ${tj.id}::uuid, v.id, NULL FROM version_attached v
        ON CONFLICT (application_id) DO UPDATE SET final_resume_version_id = EXCLUDED.final_resume_version_id,
          base_resume_id = COALESCE(application_packets.base_resume_id, EXCLUDED.base_resume_id),
          target_job_id = COALESCE(application_packets.target_job_id, EXCLUDED.target_job_id)
      ) SELECT id FROM completed`;
    versionId = rows[0]?.id ?? null;
    if (!versionId) throw new Error("Workflow claim or selected application changed before finalization");
  } catch (err: any) {
    throw new Error(`Finalization failed for workflow ${workflowId}: ${err.message || err}`);
  }

  // Qualification fit is advisory and must never prevent a completed resume
  // from being saved. Persist its artifact after the core finalization commit,
  // in its own transaction, and report any issue without failing the workflow.
  if (qualificationFit && qualificationFitJson && qualificationFitHash) {
    try {
      await dbSql.transaction([
        dbSql`DELETE FROM application_ai_artifacts
          WHERE workflow_id = ${workflowId}::uuid AND automation_id = 'application_qualification_fit'`,
        dbSql`INSERT INTO application_ai_artifacts
          (workflow_id, automation_id, sequence_number, schema_version, content_hash, data)
          VALUES (${workflowId}::uuid, 'application_qualification_fit', ${qualificationFitSequence},
            ${qualificationFit.rubricVersion}, ${qualificationFitHash}, ${qualificationFitJson}::jsonb)`,
      ]);
    } catch (err: any) {
      console.error(`[finalizeWorkflow] Could not persist Qualification fit for workflow ${workflowId}:`, err?.message || err);
    }
  }

  if (!exportReady) {
    console.warn(`[finalizeWorkflow] Workflow ${workflowId} completed with exportReady=false — resume saved as draft, needs manual review (see unresolvedWarnings).`);
  }

  // Auto-archive to SharePoint (best-effort — the resume version row above is
  // already committed regardless of what happens here). Renders the exact
  // same studioDocument that was just persisted, through the same renderer
  // Studio's manual Export button uses, so the archived PDF is never out of
  // sync with what a reviewer sees on screen. A render/upload failure here
  // must never fail workflow finalization — see resumeSharePointArchiveService,
  // which also records the failure on application_resume_exports so the
  // candidate profile's "Sharepoint" button can report "not archived" instead
  // of silently claiming success.
  if (!evidenceVersion) try {
    const info = await queryOne<{ candidate_name: string; company_name: string | null; job_title: string | null }>(
      `SELECT c.name AS candidate_name, j.company AS company_name, j.title AS job_title
       FROM candidates c
       LEFT JOIN jobs j ON j.id = $2
       WHERE c.id = $1`,
      [wf.candidate_id, wf.job_id]
    );
    const doc = renderResumePdfDoc(normalizeResumeContentForExport(studioDocument));
    const pdfBuffer = new Uint8Array(doc.output("arraybuffer") as ArrayBuffer);
    const archiveResult = await archiveResumeToSharePoint({
      applicationId: wf.application_id,
      resumeVersionId: versionId!,
      exportType: "pdf",
      candidateId: wf.candidate_id,
      candidateName: info?.candidate_name ?? null,
      companyName: info?.company_name ?? null,
      jobTitle: info?.job_title ?? null,
      jobId: wf.job_id,
      buffer: pdfBuffer,
      createdByUserId: null,
    });
    if (!archiveResult.ok) {
      console.warn(`[finalizeWorkflow] SharePoint auto-archive failed for workflow ${workflowId} (resume version ${versionId}): ${archiveResult.error}`);
    }
  } catch (err: any) {
    console.warn(`[finalizeWorkflow] SharePoint auto-archive threw for workflow ${workflowId} (resume version ${versionId}):`, err?.message || err);
  }

  // Log activity (best-effort — failure here does not roll back)
  await logActivity({
    userId: undefined,
    actorName: "AI Agent Pipeline",
    type: "update",
    description: exportReady
      ? `Multi-agent workflow completed. Resume version: ${versionId}`
      : `Multi-agent workflow completed with quality warnings (not export-ready — needs review). Resume version: ${versionId}`,
    entityType: "application",
    entityId: wf.application_id,
    entityName: `Workflow ${workflowId}`,
    metadata: {
      workflowId,
      versionId,
      artifactCount: artifacts.length,
      atsScore: finalAtsScore,
      finalScores: {
        atsScore: finalScores.atsScore,
        recruiterScore: finalScores.recruiterScore,
        roleFitScore: finalScores.roleFitScore,
        truthScore: finalScores.truthScore,
        supportedCoverage: finalScores.supportedCoverage,
      },
      qualificationFit: qualificationFit
        ? {
            score: qualificationFit.score,
            status: qualificationFit.status,
            evidenceCoverage: qualificationFit.evidenceCoverage,
            rubricVersion: qualificationFit.rubricVersion,
          }
        : { score: null, status: "unavailable", rubricVersion: QUALIFICATION_FIT_RUBRIC_VERSION },
      exportReady,
    },
  }).catch((err: any) => {
    console.error("[finalizeWorkflow] Activity log failed (non-critical):", err.message || err);
  });

  // Independent final identity check, deliberately re-reading and
  // re-comparing rather than trusting the enforceExperienceIntegrity/
  // enforceEducationIntegrity calls above by construction - see
  // postFinalizeIdentityAudit.ts. Must never block/fail finalization: the
  // version row above is already committed regardless of what happens here.
  try {
    const auditResult = evidenceVersion ? null : await auditAndRepairResumeVersionIdentity(versionId!);
    if (auditResult?.changed) {
      console.warn(
        `[finalizeWorkflow] POST-FINALIZE IDENTITY AUDIT repaired ${auditResult.mismatches.length} mismatch(es) on resume version ${versionId}:`,
        auditResult.mismatches
      );
    } else if (auditResult && auditResult.mismatches.length > 0) {
      console.warn(
        `[finalizeWorkflow] POST-FINALIZE IDENTITY AUDIT found unrepairable issue(s) on resume version ${versionId} (needs human review):`,
        auditResult.mismatches
      );
    }
  } catch (err: any) {
    console.error(`[finalizeWorkflow] Post-finalize identity audit threw for resume version ${versionId}:`, err?.message || err);
  }

  return versionId;
}
