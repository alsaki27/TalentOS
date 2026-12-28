// src/app/api/applications/route.ts
// POST -> log that a candidate applied to a job (with which resume + status)
// PATCH is handled in [id]/route.ts for status updates

import { NextRequest, NextResponse } from "next/server";
import { ASSIGNMENT_MANAGER_ROLES, getCurrentUserContext, hasRole } from "@/lib/auth";
import { applicationAutomation } from "@/lib/applicationAutomation";
import { logActivity } from "@/lib/activity";
import { triggerWebhooks } from "@/lib/webhookEngine";
import { execute, queryOne } from "@/server/db/neon";
import {
  listApplications,
  findExistingCandidateIdsForJob,
  createApplications,
} from "@/server/repositories/applicationsRepository";
import {
  assertTicketAllowed, ticketSigner, TicketWarningError, recordTicketOverride,
} from "@/server/services/ticketGate";
import { recordAuditEvent } from "@/server/repositories/auditLogRepository";
import { triggerAiWorkflowForApplication } from "@/server/services/applicationAiWorkflowService";
import { backgroundDispatch } from "@/server/lib/waitUntil";
import { getSourceOfTruth, parseSourceOfTruth } from "@/server/services/sourceOfTruthService";
import { callWithUsageTracking } from "@/lib/ai/routing";
import { recordExtensionActivity } from "@/server/services/extensionActivityService";

export async function GET(req: NextRequest) {
  const currentUser = await getCurrentUserContext();
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const url = new URL(req.url);
  const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
  const pageSize = Math.min(200, Math.max(1, parseInt(url.searchParams.get("pageSize") || "50", 10) || 50));
  const search = (url.searchParams.get("search") || "").trim().replace(/[,()]/g, "");

  try {
    const result = await listApplications({ page, pageSize, search });
    return NextResponse.json({ items: result.items, total: result.total, page, pageSize });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const currentUser = await getCurrentUserContext();
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const candidateIds: string[] = Array.isArray(body.candidate_ids)
    ? body.candidate_ids.filter(Boolean)
    : body.candidate_id
      ? [body.candidate_id]
      : [];

  const hasJobId = !!body.job_id;
  const hasAdhocJobData = !!body.adhoc_job_data || !!body.adhoc_job_raw_text;

  if (candidateIds.length === 0 || (!hasJobId && !hasAdhocJobData)) {
    return NextResponse.json({ error: "candidate_id/candidate_ids and either job_id or adhoc_job_data/adhoc_job_raw_text are required" }, { status: 400 });
  }

  const status = body.status ?? "applied";
  const automated = applicationAutomation({
    status,
    explicitFollowUp: "follow_up_at" in body,
    explicitNextAction: "next_action" in body,
    explicitAssignmentDue: "assignment_due_at" in body,
  });
  const followUpAt = "follow_up_at" in body ? body.follow_up_at : automated.follow_up_at ?? null;
  const nextAction = "next_action" in body ? body.next_action : automated.next_action ?? null;
  const assignmentDueAt = "assignment_due_at" in body ? body.assignment_due_at : automated.assignment_due_at ?? null;
  const followUpSource = "follow_up_at" in body
    ? (body.follow_up_at ? "manual" : null)
    : automated.follow_up_source ?? null;
  const isAssignmentTicket = ["assigned", "stacked"].includes(status) || Boolean(body.assigned_to_user_id);
  if (isAssignmentTicket && !hasRole(currentUser.profile, ASSIGNMENT_MANAGER_ROLES)) {
    return NextResponse.json({ error: "Only admins, managers, and recruiters can assign application tickets." }, { status: 403 });
  }

  if (body.pipeline_review === true || body.pipeline_batch === true) {
    if (status !== "assigned" || body.assigned_to_user_id !== currentUser.profile.user_id ||
        !body.job_id || !body.base_resume_id || candidateIds.length !== 1 ||
        body.candidate_resumes || body.source_type !== "base_resume" ||
        !await queryOne(`SELECT 1 FROM jobs j CROSS JOIN base_resumes r
          WHERE j.id=$1 AND j.is_active AND coalesce(j.source,'') <> 'custom_interview'
            AND r.id=$2 AND r.candidate_id=$3
            AND (NOT $4::boolean OR (r.status='approved' AND EXISTS (
              SELECT 1 FROM candidates c WHERE c.id=r.candidate_id AND c.status='active'
            )))`, [body.job_id, body.base_resume_id, candidateIds[0], body.pipeline_batch === true])) {
      return NextResponse.json({ error: "Review selection changed." }, { status: 409 });
    }
  }

  let newCandidateIds = candidateIds;
  if (hasJobId) {
    const existingCandidateIds = await findExistingCandidateIdsForJob(body.job_id, candidateIds);
    newCandidateIds = candidateIds.filter((id) => !existingCandidateIds.has(id));

    if (newCandidateIds.length === 0) {
      return NextResponse.json({ error: "All selected candidates already have applications for this job." }, { status: 409 });
    }
  }

  // Per-candidate resume overrides (candidate_id -> { base_resume_id, resume_id,
  // resume_url, resume_filename }). When logging multiple candidates for the
  // same job in one request, each candidate's OWN base resume/uploaded file
  // must be used - a single shared resume_url/base_resume_id previously got
  // applied identically to every candidate in the batch (i.e. effectively to
  // nobody but whichever one candidate it actually belonged to). Falls back
  // to the flat singular fields below for existing single-candidate callers.
  const candidateResumes: Record<string, { base_resume_id?: string | null; resume_id?: string | null; resume_url?: string | null; resume_filename?: string | null }> =
    body.candidate_resumes && typeof body.candidate_resumes === "object" ? body.candidate_resumes : {};

  try {
    const signedFor = await assertTicketAllowed({
      candidateIds: newCandidateIds,
      jobId: body.job_id,
      signer: ticketSigner(currentUser.profile),
      signature: body.warning_signature,
    });
    const data = await createApplications(newCandidateIds.map((candidateId) => ({
      candidate_id: candidateId,
      job_id: body.job_id ?? null,
      status,
      resume_url: candidateResumes[candidateId]?.resume_url ?? body.resume_url ?? null,
      resume_filename: candidateResumes[candidateId]?.resume_filename ?? body.resume_filename ?? null,
      resume_id: candidateResumes[candidateId]?.resume_id ?? body.resume_id ?? null,
      base_resume_id: candidateResumes[candidateId]?.base_resume_id ?? body.base_resume_id ?? null,
      follow_up_at: followUpAt,
      next_action: nextAction,
      follow_up_source: followUpSource,
      follow_up_created_at: followUpAt ? (automated.follow_up_created_at ?? new Date().toISOString()) : null,
      notes: body.notes ?? null,
      assigned_by: body.assigned_by ?? null,
      assigned_to: body.assigned_to ?? null,
      assigned_by_user_id: body.assigned_by_user_id ?? currentUser?.profile.user_id ?? null,
      assigned_to_user_id: body.assigned_to_user_id ?? null,
      assignment_note: body.assignment_note ?? null,
      assignment_due_at: assignmentDueAt,
      priority: body.priority ?? "normal",
      review_status: body.review_status ?? "not_required",
      adhoc_job_data: body.adhoc_job_data ?? null,
      adhoc_job_raw_text: body.adhoc_job_raw_text ?? null,
      source_type: body.source_type ?? "base_resume",
    })));

    for (const application of data) {
      await recordTicketOverride({
        warnings: signedFor, candidateId: application.candidate_id, jobId: body.job_id, applicationId: application.id,
        actor: { userId: currentUser.profile.user_id, email: currentUser.profile.email },
        signature: String(body.warning_signature ?? ""), via: "applications",
      });
    }

    if (hasJobId) {
      for (const application of data) {
        const baseResumeId = candidateResumes[application.candidate_id]?.base_resume_id ?? body.base_resume_id ?? null;
        await recordExtensionActivity({
          actorUserId: currentUser.profile.user_id,
          eventType: "candidate_logged",
          jobId: body.job_id,
          applicationId: application.id,
          candidateId: application.candidate_id,
          baseResumeId,
          metadata: { source: "talentos_application_form", initialStatus: status },
        }).catch((error) => console.error("[extension-activity] Could not record team candidate log", error));
        if (status === "applied") {
          await recordExtensionActivity({
            actorUserId: currentUser.profile.user_id,
            eventType: "application_applied",
            jobId: body.job_id,
            applicationId: application.id,
            candidateId: application.candidate_id,
            baseResumeId,
            metadata: { source: "talentos_application_form", initialStatus: status },
          }).catch((error) => console.error("[extension-activity] Could not record team application submission", error));
        }
      }
    }

    for (const application of data) {
      await execute(
        'INSERT INTO application_events (application_id, from_status, to_status, note) VALUES ($1, $2, $3, $4)',
        [application.id, null, status, body.event_note ?? body.assignment_note ?? null]
      );
    }

    if (currentUser && data?.length) {
      for (const application of data) {
        await recordAuditEvent({
          actor_user_id: currentUser.profile.user_id,
          actor_email: currentUser.profile.email,
          action: "application.created",
          entity_type: "application",
          entity_id: application.id,
          metadata: { job_id: body.job_id, candidate_id: application.candidate_id, status },
        });
      }

      for (const application of data) {
        await logActivity({
          userId: currentUser.profile.user_id,
          actorName: currentUser.profile.display_name || currentUser.profile.email || undefined,
          type: "create",
          description: `Created application for candidate ${application.candidate_id}`,
          entityType: "application",
          entityId: application.id,
          entityName: `Job ${body.job_id}`,
          metadata: { job_id: body.job_id, candidate_id: application.candidate_id, status },
        });
      }

      for (const application of data) {
        void triggerWebhooks("application.created", {
          application_id: application.id,
          job_id: body.job_id,
          candidate_id: application.candidate_id,
          status,
          created_by: currentUser.profile.user_id,
        });
      }
    }

    if (body.job_id) {
      for (const application of data ?? []) {
        const preferredBaseResumeId = candidateResumes[application.candidate_id]?.base_resume_id ?? body.base_resume_id ?? undefined;
        
        // 1. Auto-trigger AI resume tailoring workflow
        await backgroundDispatch(
          triggerAiWorkflowForApplication(application.id, currentUser?.profile.user_id, preferredBaseResumeId ?? undefined).catch(async (err) => {
            console.error(`[Application ${application.id}] Auto-trigger AI workflow failed:`, err);
            // Previously silent: a failure here (transient DB/provider error,
            // bad data, anything) left the ticket at resume_generation_status
            // 'not_started' forever - indistinguishable from "never attempted"
            // - with no error visible anywhere and no way to retry short of
            // recognizing the missing resume and clicking Generate manually.
            // Persisting the real error puts it in the same 'failed' state a
            // manual Generate failure already produces, which the Application
            // Queue already renders with a visible error and a Retry button -
            // no new UI, no new status value, nothing hardcoded to this one
            // error. Guarded to only touch a still-'not_started' row so a
            // concurrent manual click that already succeeded (or is still
            // running) is never clobbered.
            await execute(
              `UPDATE applications SET resume_generation_status = 'failed', resume_generation_error = $2
               WHERE id = $1 AND resume_generation_status = 'not_started'`,
              [application.id, err?.message ?? String(err)]
            ).catch((updateErr) => {
              console.error(`[Application ${application.id}] Failed to persist auto-trigger error:`, updateErr);
            });
          })
        );
        
        // 2. Auto-parse Source of Truth if not parsed yet (per plan: auto-trigger on ticket creation)
        await backgroundDispatch(
          (async () => {
            try {
              const existingSoT = await getSourceOfTruth(application.candidate_id);
              if (!existingSoT || !existingSoT.lastParsedAt) {
                // SoT has never been parsed — auto-parse now
                console.log(`[SoT Auto-Parse] Starting for candidate ${application.candidate_id}`);
                await callWithUsageTracking(
                  "candidate_source_of_truth",
                  { userId: currentUser?.profile.user_id, applicationId: application.id },
                  provider => parseSourceOfTruth(application.candidate_id, undefined, provider)
                );
                console.log(`[SoT Auto-Parse] Completed for candidate ${application.candidate_id}`);
              } else {
                console.log(`[SoT Auto-Parse] Skipped for candidate ${application.candidate_id} — already parsed at ${existingSoT.lastParsedAt}`);
              }
            } catch (err) {
              console.error(`[SoT Auto-Parse] Failed for candidate ${application.candidate_id}:`, err);
            }
          })()
        );
      }
    }

    return NextResponse.json({
      created: data ?? [],
      imported: data?.length ?? 0,
      skipped: candidateIds.length - newCandidateIds.length,
    }, { status: 201 });
  } catch (error: any) {
    if (error instanceof TicketWarningError) return NextResponse.json(error.body(), { status: 409 });
    if (error?.code === "23505" || error?.message?.includes("unique constraint") || error?.message?.includes("23505")) {
      return NextResponse.json({ error: "Candidate already has an application for this job." }, { status: 409 });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
