// src/app/api/applications/[id]/route.ts
// PATCH  -> update an application's status/notes
// DELETE -> remove an application (and its status-change history)

import { NextRequest, NextResponse } from "next/server";
import { INTERVIEW_ROUND_TYPES, type InterviewRoundType } from "@/lib/applicationInterviewPreparation";
import { ASSIGNMENT_MANAGER_ROLES, getCurrentUserContext, hasRole } from "@/lib/auth";
import { applicationAutomation } from "@/lib/applicationAutomation";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { logActivity } from "@/lib/activity";
import { EASTERN_TIME_ZONE, isInterviewTimeZone } from "@/lib/easternTime";
import { triggerWebhooks } from "@/lib/webhookEngine";
import { queryOne, execute } from "@/server/db/neon";
import { backgroundDispatch } from "@/server/lib/waitUntil";
import {
  ApplicationStageChangedError,
  assertManualApplyAvailable,
  findApplicationById,
  updateApplication,
  deleteApplication,
} from "@/server/repositories/applicationsRepository";
import { APPLICATION_STAGES } from "@/lib/applicationStages";
import { isMuseStage, MUSE_PROOF_REQUIRED, MUSE_STAGE } from "@/lib/museQueue";
import { assertMuseCanAct, autoSendToMuse, moveMuseStage, MuseQueueError } from "@/server/services/museQueueService";
import { museNumberFromName } from "@/lib/museQueue";
import { recordExtensionActivity } from "@/server/services/extensionActivityService";
import {
  approveEvidenceResumeForApplication, findResumeApprovalDetails, isResumeReleaseGateError, resumePdfRefreshError,
  RESUME_RELEASE_REQUIRED_MESSAGE, ResumeReleaseChangedError, ResumeReleaseError, ResumeReleaseUpdatingError,
} from "@/server/services/resumeEvidenceReleaseService";
import { buildAppliedApplicationUpdates } from "@/server/services/applicationAppliedStage";
import { dispatchReviewedAiTicket, resumePdfHandoff } from "@/server/services/aiApplyRoutingService";
import { refreshAutomationSnapshot } from "@/server/services/automationControls";

const AE_STAGES = ["in_ai_pipeline", "ready_for_review", "ready_for_application", "ready_for_muse", "grunter_apply", "applied"] as const;
type CustomInterviewStatusTransition = {
  applicationStage: (typeof APPLICATION_STAGES)[number];
  aeStage: (typeof AE_STAGES)[number];
};

const CUSTOM_INTERVIEW_STATUS_TRANSITIONS: Record<string, CustomInterviewStatusTransition> = {
  assigned: { applicationStage: "ready_for_review", aeStage: "ready_for_review" },
  stacked: { applicationStage: "ready_for_review", aeStage: "ready_for_review" },
  in_progress: { applicationStage: "ready_for_review", aeStage: "ready_for_review" },
  applied: { applicationStage: "applied", aeStage: "applied" },
  replied: { applicationStage: "screening", aeStage: "applied" },
  interview: { applicationStage: "interview", aeStage: "applied" },
  offer: { applicationStage: "offer", aeStage: "applied" },
  rejected: { applicationStage: "rejected", aeStage: "applied" },
  withdrawn: { applicationStage: "withdrawn", aeStage: "applied" },
};

// Had no GET handler at all (only PATCH/DELETE) - same missing-method pattern
// already found and fixed on the workflow status route. Confirmed live via
// the E2E test's status-poll: "SyntaxError: Unexpected end of JSON input" on
// r.json(), from Next.js's default empty-body 405 for an unmatched method.
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const currentUser = await getCurrentUserContext();
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const application = await findApplicationById(params.id);
  if (!application) {
    return NextResponse.json({ error: "Application not found" }, { status: 404 });
  }

  return NextResponse.json(application);
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const body = await req.json();
  // The auth lookup and the pre-update read are independent, so run them in
  // parallel. Each is a full round trip to the VPS through Hyperdrive; doing
  // them back to back added a whole extra round trip to every status change.
  const needsCurrentApplication = "status" in body || "ae_stage" in body || "application_stage" in body;
  const [currentUser, prefetchedApplication] = await Promise.all([
    getCurrentUserContext(),
    needsCurrentApplication ? findApplicationById(params.id) : Promise.resolve(null),
  ]);
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  if (needsCurrentApplication && !prefetchedApplication) {
    return NextResponse.json({ error: "Application not found" }, { status: 404 });
  }

  const allowedFields = [
    "status", "notes", "resume_url", "resume_filename", "resume_id",
    "follow_up_at", "follow_up_source", "follow_up_completed_at", "next_action", "assigned_by", "assigned_to",
    "assigned_by_user_id", "assigned_to_user_id",
    "assignment_note", "assignment_due_at", "completed_at",
    "priority", "review_status", "review_note", "reviewed_by_user_id", "reviewed_at",
    "adhoc_job_data", "adhoc_job_raw_text", "source_type",
    "proof_url", "proof_filename", "proof_uploaded_at", "proof_uploaded_by_user_id",
    // ae_stage is deliberately NOT in assignmentFields below - both AEs and
    // managers can move it, unlike the assignment/review fields it sits next to.
    "ae_stage", "application_stage",
  ];
  const updates: Record<string, unknown> = {};
  for (const f of allowedFields) {
    if (f in body) updates[f] = body[f];
  }

  // Custom Interview Hub applications participate in the normal candidate
  // lifecycle, but do not use the AI hand-off stage. Keep status, canonical
  // stage, and audit timestamps aligned without applying the AE hand-off
  // compatibility behavior below (which maps non-AE stages to `in_progress`).
  const customInterviewTransition =
    prefetchedApplication?.source_type === "custom_interview" && typeof updates.status === "string"
      ? CUSTOM_INTERVIEW_STATUS_TRANSITIONS[updates.status]
      : undefined;
  const isCustomInterviewStatusUpdate = Boolean(customInterviewTransition);
  if (customInterviewTransition) {
    const changedAt = new Date().toISOString();
    const actorName = currentUser.profile.display_name || currentUser.profile.email;
    const currentApplicationStage = prefetchedApplication?.application_stage ?? prefetchedApplication?.ae_stage;
    if (currentApplicationStage !== customInterviewTransition.applicationStage) {
      updates.application_stage = customInterviewTransition.applicationStage;
      updates.application_stage_changed_at = changedAt;
      updates.application_stage_changed_by_user_id = currentUser.profile.user_id;
      updates.application_stage_changed_by_name = actorName;
    }
    // `ae_stage` is constrained to the four AE queue values. The actual
    // candidate lifecycle belongs in `application_stage`; later lifecycle
    // states stay at the allowed `applied` AE marker after leaving that queue.
    if (prefetchedApplication?.ae_stage !== customInterviewTransition.aeStage) {
      updates.ae_stage = customInterviewTransition.aeStage;
      updates.ae_stage_updated_at = changedAt;
      updates.ae_stage_updated_by_user_id = currentUser.profile.user_id;
      updates.ae_stage_updated_by_name = actorName;
    }
    updates.updated_at = changedAt;
    if (updates.status === "applied") {
      updates.applied_at = prefetchedApplication?.applied_at ?? changedAt;
      updates.completed_at = prefetchedApplication?.completed_at ?? changedAt;
    }
  }

  if ("ae_stage" in updates && !AE_STAGES.includes(updates.ae_stage as typeof AE_STAGES[number])) {
    return NextResponse.json({ error: "Invalid AE stage." }, { status: 400 });
  }
  if ("application_stage" in updates && !APPLICATION_STAGES.includes(updates.application_stage as typeof APPLICATION_STAGES[number])) {
    return NextResponse.json({ error: "Invalid application stage." }, { status: 400 });
  }
  if (!isCustomInterviewStatusUpdate && "ae_stage" in updates && "application_stage" in updates &&
      AE_STAGES.includes(updates.application_stage as typeof AE_STAGES[number]) && updates.ae_stage !== updates.application_stage) {
    return NextResponse.json({ error: "ae_stage and application_stage must name the same queue stage.", code: "application_stage_conflict" }, { status: 400 });
  }

  // application_stage is the canonical lifecycle field. ae_stage remains a
  // compatibility mirror until the queue and old clients are fully migrated.
  if ("application_stage" in updates && !("ae_stage" in updates) && !isCustomInterviewStatusUpdate) {
    updates.ae_stage = updates.application_stage;
  }

  if ("follow_up_at" in updates) {
    if (updates.follow_up_at) {
      updates.follow_up_source = body.follow_up_source ?? "manual";
      updates.follow_up_created_at = new Date().toISOString();
      updates.follow_up_completed_at = null;
    } else {
      updates.follow_up_source = null;
      updates.follow_up_completed_at = new Date().toISOString();
    }
  }

  const assignmentFields = [
    "assigned_by", "assigned_to", "assigned_by_user_id", "assigned_to_user_id",
    "assignment_note", "assignment_due_at", "priority", "reviewed_by_user_id", "reviewed_at",
  ];
  const managerReviewDecision = updates.review_status === "approved" || updates.review_status === "changes_requested";
  const touchesAssignment = assignmentFields.some((field) => field in updates) || managerReviewDecision;
  if (touchesAssignment && !hasRole(currentUser.profile, ASSIGNMENT_MANAGER_ROLES)) {
    return NextResponse.json({ error: "Only admins, managers, and recruiters can edit assignments." }, { status: 403 });
  }

  if (updates.review_status === "approved" || updates.review_status === "changes_requested") {
    updates.reviewed_by_user_id = currentUser.profile.user_id;
    updates.reviewed_at = new Date().toISOString();
  }

  if ("proof_url" in updates) {
    updates.proof_uploaded_at = updates.proof_url ? new Date().toISOString() : null;
    updates.proof_uploaded_by_user_id = updates.proof_url ? currentUser.profile.user_id : null;
  }

  let previousStatus: string | null = null;
  let previousReviewStatus: string | null = null;
  let previousAeStage: string | null = null;
  let previousApplicationStage: string | null = null;
  let currentApplication: Awaited<ReturnType<typeof findApplicationById>> = null;
  
  if ("status" in updates || "ae_stage" in updates) {
    currentApplication = prefetchedApplication;
    previousStatus = currentApplication?.status ?? null;
    previousReviewStatus = currentApplication?.review_status ?? null;
    previousAeStage = currentApplication?.ae_stage ?? null;
    previousApplicationStage = currentApplication?.application_stage ?? null;
  }

  const effectiveStage = previousApplicationStage ?? previousAeStage;

  // AEs finish a review by picking Muse directly. That is the same as finishing it into Ready for
  // AE Application, which approves the résumé and then sends the ticket to Muse if Muse may take it.
  const reviewedForMuse = effectiveStage === "ready_for_review" && updates.ae_stage === MUSE_STAGE &&
    Object.keys(updates).every(key => key === "ae_stage");
  if (reviewedForMuse) updates.ae_stage = "ready_for_application";

  // Moves into, out of, or between the Muse and Grunter queues have their own checks.
  // Marking applied from either queue continues through the normal applied path.
  const requestedStage = (updates.ae_stage ?? updates.application_stage) as string | undefined;
  if (requestedStage && requestedStage !== effectiveStage && requestedStage !== "applied" &&
      (isMuseStage(requestedStage) || isMuseStage(effectiveStage))) {
    if (Object.keys(updates).some(key => key !== "ae_stage" && key !== "application_stage")) {
      return NextResponse.json({ error: "Change the Muse stage separately from other updates." }, { status: 400 });
    }
    const actor = {
      userId: currentUser.profile.user_id,
      name: currentUser.profile.display_name || currentUser.profile.email || "Staff",
    };
    try {
      // The AE confirmed the saved résumé: approve its PDF first, then move. Nothing is marked applied.
      if (body.approve_resume === true) {
        if (museNumberFromName(actor.name)) {
          return NextResponse.json({ error: "A staff member has to approve the edited résumé." }, { status: 403 });
        }
        if (typeof body.resume_approval_revision !== "string") {
          return NextResponse.json({ error: "Confirm the current saved résumé before moving the ticket." }, { status: 400 });
        }
        await approveEvidenceResumeForApplication(params.id, actor.userId, effectiveStage, body.resume_approval_revision);
      }
      await moveMuseStage(params.id, requestedStage, actor,
        typeof body.event_note === "string" ? body.event_note : undefined);
      return NextResponse.json(await findApplicationById(params.id));
    } catch (error) {
      if (error instanceof ResumeReleaseChangedError) {
        return NextResponse.json({ error: error.message, code: "resume_release_changed" }, { status: 409 });
      }
      if (error instanceof ResumeReleaseError) return NextResponse.json({ error: error.message }, { status: 409 });
      const gate = isResumeReleaseGateError(error);
      if (gate || (error instanceof MuseQueueError && error.needsResumeApproval)) {
        const revision = (await findResumeApprovalDetails(params.id).catch(() => null))?.revision;
        return NextResponse.json({
          error: gate ? RESUME_RELEASE_REQUIRED_MESSAGE : (error as Error).message,
          ...(revision ? { code: "resume_release_required", resume_approval_revision: revision } : {}),
        }, { status: 409 });
      }
      if (error instanceof MuseQueueError) return NextResponse.json({ error: error.message }, { status: error.status });
      throw error;
    }
  }

  if (updates.status === "applied" && !("ae_stage" in updates) &&
      (effectiveStage === "ready_for_application" || isMuseStage(effectiveStage))) {
    updates.ae_stage = "applied";
  }
  const marksAeApplied = updates.ae_stage === "applied" && !isCustomInterviewStatusUpdate;
  if (marksAeApplied && effectiveStage === MUSE_STAGE) {
    try {
      await assertMuseCanAct(params.id, currentUser.profile.display_name || currentUser.profile.email || "Staff");
    } catch (error) {
      if (error instanceof MuseQueueError) return NextResponse.json({ error: error.message }, { status: error.status });
      throw error;
    }
  }
  if (MUSE_PROOF_REQUIRED && marksAeApplied && effectiveStage === MUSE_STAGE && !prefetchedApplication?.proof_url) {
    return NextResponse.json({ error: "Upload the proof of submission first, then mark it applied." }, { status: 409 });
  }
  const reapproveResume = body.approve_resume === true;
  const approveAndApply = reapproveResume && body.ae_stage === "applied";
  const approvalRevision = typeof body.resume_approval_revision === "string" ? body.resume_approval_revision : undefined;
  if (reapproveResume && ((!approveAndApply && body.ae_stage !== "ready_for_application") || Object.keys(updates).length !== 1)) {
    return NextResponse.json({ error: "Résumé approval must be requested separately from other updates." }, { status: 400 });
  }
  if (approveAndApply && !approvalRevision) {
    return NextResponse.json({ error: "Confirm the current saved résumé before marking the application applied." }, { status: 400 });
  }
  if (approveAndApply && effectiveStage === "applied" && currentApplication?.applied_at) {
    return NextResponse.json(currentApplication);
  }
  // An AE can edit a reviewed résumé while the ticket sits in a queue, and confirms it when applying.
  const approvingFromQueue = approveAndApply && isMuseStage(effectiveStage);
  if (approvingFromQueue && museNumberFromName(currentUser.profile.display_name || currentUser.profile.email)) {
    return NextResponse.json({ error: "A staff member has to approve the edited résumé." }, { status: 403 });
  }
  if (reapproveResume && ((effectiveStage !== "ready_for_application" && !approvingFromQueue) || currentApplication?.applied_at)) {
    return NextResponse.json({ error: "The application changed. Reload the queue before approving the résumé." }, { status: 409 });
  }

  // AE hand-off stage: In AI Pipeline -> Ready for AE Review -> Ready for AE
  // Application -> AE Applied. Anyone touching it (AE or manager - no role
  // gate here, unlike assignmentFields above) gets stamped as the last editor.
  // The reviewer identity is captured separately and persists even after the
  // ticket moves on to "applied", so whoever applies can see who reviewed it.
  if (marksAeApplied && currentApplication) {
    Object.assign(updates, buildAppliedApplicationUpdates(currentApplication, {
      userId: currentUser.profile.user_id,
      name: currentUser.profile.display_name || currentUser.profile.email,
    }, new Date().toISOString()));
  } else if ("ae_stage" in updates && updates.ae_stage !== effectiveStage && !isCustomInterviewStatusUpdate) {
    if (updates.ae_stage === "in_ai_pipeline" && currentApplication?.resume_generation_status === "ready") {
      return NextResponse.json(
        { error: "Cannot move back to AI Pipeline when a resume is already generated. Please use 'Regenerate' if you need a new draft." },
        { status: 400 }
      );
    }

    updates.application_stage = updates.ae_stage;
    const changedAt = new Date().toISOString();
    updates.ae_stage_updated_at = changedAt;
    updates.ae_stage_updated_by_user_id = currentUser.profile.user_id;
    updates.ae_stage_updated_by_name = currentUser.profile.display_name || currentUser.profile.email;
    updates.application_stage_changed_at = changedAt;
    updates.application_stage_changed_by_user_id = updates.ae_stage_updated_by_user_id;
    updates.application_stage_changed_by_name = updates.ae_stage_updated_by_name;

    if (effectiveStage === "ready_for_review" && updates.ae_stage === "ready_for_application") {
      updates.ae_reviewed_by_user_id = currentUser.profile.user_id;
      updates.ae_reviewed_by_name = currentUser.profile.display_name || currentUser.profile.email;
      updates.ae_reviewed_at = new Date().toISOString();
    }

    updates.status = "in_progress";
    if (effectiveStage === "applied") {
      updates.applied_at = null;
      updates.completed_at = null;
    }

  }

  if (updates.status === "applied") {
    const reviewStatus = (updates.review_status ?? previousReviewStatus) as string | null;
    const reviewBlocksApply = reviewStatus === "pending" || reviewStatus === "changes_requested";
    const canOverrideReview = hasRole(currentUser.profile, ASSIGNMENT_MANAGER_ROLES);
    if (reviewBlocksApply && !canOverrideReview) {
      return NextResponse.json(
        { error: "Manager review must be approved before marking this application applied." },
        { status: 409 },
      );
    }
    if (reviewBlocksApply && canOverrideReview) {
      updates.review_status = "approved";
      updates.reviewed_by_user_id = currentUser.profile.user_id;
      updates.reviewed_at = new Date().toISOString();
    }
  }

  if ("status" in updates && !(marksAeApplied && previousStatus === "applied")) {
    const automated = applicationAutomation({
      status: String(updates.status),
      explicitFollowUp: "follow_up_at" in body,
      explicitNextAction: "next_action" in body,
      explicitAssignmentDue: "assignment_due_at" in body,
    });
    for (const [key, value] of Object.entries(automated)) {
      if (!(key in updates)) updates[key] = value;
    }
  }

  // Optional: bundled with status -> "interview" from the candidate dashboard
  // and candidate profile Applications tab quick-status flow (the
  // ScheduleInterviewModal), so the date/time/format save atomically with the
  // status change instead of racing a second request. Deliberately NOT
  // required here - other status='interview' writers (e.g. email-detected
  // interview approvals) must keep working without ever sending this field;
  // the UI enforces "required" by gating the status write behind the modal.
  let interviewToCreate: { scheduledAt: string; format: "online" | "onsite"; timeZone: string; roundType: InterviewRoundType } | null = null;
  if (updates.status === "interview" && body.interview) {
    const scheduledAt = body.interview.scheduledAt;
    const format = body.interview.format;
    const roundType = body.interview.roundType ?? "interview";
    if (!Object.hasOwn(INTERVIEW_ROUND_TYPES, roundType)) return NextResponse.json({ error: "Choose a valid round type." }, { status: 400 });
    const timeZone = body.interview.timeZone ?? body.interview.time_zone ?? EASTERN_TIME_ZONE;
    const validDate = typeof scheduledAt === "string" && !Number.isNaN(new Date(scheduledAt).getTime());
    const validFormat = format === "online" || format === "onsite";
    if (!validDate || !validFormat || !isInterviewTimeZone(timeZone)) {
      return NextResponse.json(
        { error: "interview.scheduledAt, interview.timeZone, and interview.format must be valid." },
        { status: 400 }
      );
    }
    interviewToCreate = { scheduledAt, format, timeZone, roundType };
  }

  try {
    let resumeRelease: Awaited<ReturnType<typeof approveEvidenceResumeForApplication>>;
    // A queue ticket has its own, atomic check: a run that is only waiting does not hold it.
    if (approveAndApply && !approvingFromQueue && isAiApplyQueueEnabled()) await assertManualApplyAvailable(params.id);
    const entersReadyStage = updates.ae_stage === "ready_for_application" && effectiveStage !== "ready_for_application";
    // The stage write builds its enrollment predicate from the control snapshot.
    // This must also work on a cold instance with ticket events disabled.
    if (isAiApplyQueueEnabled() && (entersReadyStage || reapproveResume || updates.review_status === "approved")) {
      await refreshAutomationSnapshot();
    }
    // The database refuses Ready or Applied until this exact résumé has an
    // approved stored PDF, so approve it before (and with) the stage write.
    if (entersReadyStage || reapproveResume) {
      try {
        resumeRelease = await approveEvidenceResumeForApplication(
          params.id, currentUser.profile.user_id, effectiveStage, approveAndApply ? approvalRevision : undefined,
          entersReadyStage || approveAndApply ? { advance: { updates, previousReviewStatus } } : undefined,
        );
      } catch (error) {
        if (error instanceof ResumeReleaseChangedError) {
          return NextResponse.json({ error: error.message, code: "resume_release_changed" }, { status: 409 });
        }
        if (error instanceof ResumeReleaseUpdatingError) {
          return NextResponse.json({ error: error.message, code: "resume_pdf_updating" }, { status: 409 });
        }
        if (error instanceof ResumeReleaseError) return NextResponse.json({ error: error.message }, { status: 409 });
        throw error;
      }
    }
    if (reapproveResume && !approveAndApply) {
      if (isAiApplyQueueEnabled() && resumeRelease) {
        backgroundDispatch(resumePdfHandoff(params.id).catch(() => console.error("[AI Apply] PDF handoff pending", params.id)));
      }
      return NextResponse.json({
        ...currentApplication,
        ...(resumeRelease ? { resume_release: { pageCount: resumeRelease.pageCount } } : {}),
      });
    }
    const stageWriteStarted = performance.now();
    const data = resumeRelease?.application ?? await updateApplication(params.id, updates,
      marksAeApplied && (effectiveStage === "ready_for_application" || isMuseStage(effectiveStage))
      ? { stage: effectiveStage, reviewStatus: previousReviewStatus }
      : undefined);
    const stageWriteMs = Math.round(performance.now() - stageWriteStarted);
    // A finished review goes straight into the Muse queue when Muse may take it.
    let reviewRecorded = false;
    let museHeldReason: string | undefined;
    const sentToMuse = effectiveStage === "ready_for_review" && updates.ae_stage === "ready_for_application" &&
      !isCustomInterviewStatusUpdate && await autoSendToMuse(params.id, {
        userId: currentUser.profile.user_id,
        name: currentUser.profile.display_name || currentUser.profile.email || "Staff",
      }, async () => {
        // Record the review first, so the stage history reads in order.
        await execute(
          'INSERT INTO application_stage_history (application_id, from_stage, to_stage, changed_by_user_id, changed_by_name, reason, source) VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [params.id, effectiveStage, "ready_for_application", currentUser.profile.user_id,
            currentUser.profile.display_name || currentUser.profile.email, body.event_note ?? null, "queue"],
        );
        reviewRecorded = true;
      }, why => { museHeldReason = why; });
    if (sentToMuse) Object.assign(data, { ae_stage: MUSE_STAGE, application_stage: MUSE_STAGE });

    let aiHandoff = false;
    if (!sentToMuse && (updates.ae_reviewed_by_user_id || updates.review_status === "approved")) {
      // The review and its handoff row have committed. An idle authorized worker
      // can pick up the durable handoff if this request ends before dispatch.
      // The application write has committed and the durable handoff row is
      // available to an idle worker. Dispatch must not hold the stage response.
      try {
        const handoff = await queryOne<{ pending: boolean }>(
          "SELECT EXISTS (SELECT 1 FROM browser_worker_queue_handoffs WHERE application_id=$1 AND reason='review_handoff_pending') AS pending",
          [params.id],
        );
        aiHandoff = handoff?.pending === true;
      } catch (error) {
        console.warn("[AI Apply] Could not confirm the durable review handoff yet", params.id, error instanceof Error ? error.message : String(error));
      }
      backgroundDispatch(dispatchReviewedAiTicket(params.id).then((routed) => {
        if (routed && routed.status !== "queued" && routed.status !== "routing_blocked") {
          console.warn("[AI Apply] Reviewed ticket remains in its durable handoff state", params.id, routed.status);
        }
      }).catch(() => console.error("[AI Apply] Reviewed ticket still pending dispatch", params.id)));
    }

    // Team reports count completed workflow actions, not page views or repeated
    // saves. These events are written only when the application crosses the
    // review hand-off or applied stage. Telemetry failures must not undo a
    // successful application update.
    if (currentUser.profile.is_active) {
      const reachedReviewComplete =
        !isCustomInterviewStatusUpdate && effectiveStage === "ready_for_review" && updates.ae_stage === "ready_for_application";
      const reachedApplied =
        (!isCustomInterviewStatusUpdate && updates.ae_stage === "applied" && effectiveStage !== "applied") ||
        (updates.status === "applied" && previousStatus !== "applied");

      const activityWrites: Promise<unknown>[] = [];
      if (reachedReviewComplete) {
        activityWrites.push(recordExtensionActivity({
          actorUserId: currentUser.profile.user_id,
          eventType: "application_reviewed",
          applicationId: params.id,
          jobId: currentApplication?.job_id,
          candidateId: currentApplication?.candidate_id,
          metadata: { fromStage: previousAeStage, toStage: updates.ae_stage },
        }));
      }
      if (reachedApplied) {
        activityWrites.push(recordExtensionActivity({
          actorUserId: currentUser.profile.user_id,
          eventType: "application_applied",
          applicationId: params.id,
          jobId: currentApplication?.job_id,
          candidateId: currentApplication?.candidate_id,
          metadata: {
            fromStatus: previousStatus,
            toStatus: updates.status,
            fromStage: previousAeStage,
            toStage: updates.ae_stage ?? null,
          },
        }));
      }
      for (const activityWrite of activityWrites) {
        try { await activityWrite; }
        catch (error) { console.error("[extension-activity] Could not record team application action", error); }
      }
    }

    let createdInterview: unknown = null;
    if (interviewToCreate) {
      createdInterview = await queryOne(
        `INSERT INTO interview_schedules
           (application_id, round_number, round_name, scheduled_at, time_zone, interview_format, created_by, round_type)
         VALUES (
           $1,
           COALESCE((SELECT MAX(round_number) + 1 FROM interview_schedules WHERE application_id = $1), 1),
           $7, $2, $3, $4, $5, $6
         )
         RETURNING id, application_id, round_number, round_name, scheduled_at, time_zone, interview_format`,
        [params.id, interviewToCreate.scheduledAt, interviewToCreate.timeZone, interviewToCreate.format, currentUser.profile.display_name || currentUser.profile.email,
          interviewToCreate.roundType, INTERVIEW_ROUND_TYPES[interviewToCreate.roundType]]
      );
    }

    const backgroundTasks: Promise<unknown>[] = [];

    const historyTargetStage = customInterviewTransition?.applicationStage ??
      ("ae_stage" in updates ? String(updates.ae_stage) : null);
    if (!reviewRecorded && historyTargetStage && historyTargetStage !== effectiveStage) {
      backgroundTasks.push(execute(
        'INSERT INTO application_stage_history (application_id, from_stage, to_stage, changed_by_user_id, changed_by_name, reason, source) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [params.id, effectiveStage, historyTargetStage, currentUser.profile.user_id,
          currentUser.profile.display_name || currentUser.profile.email,
          body.event_note ?? (isCustomInterviewStatusUpdate ? "Custom interview status changed." : null),
          isCustomInterviewStatusUpdate ? 'manual' : 'queue']
      ));
    }

    if ("status" in updates && updates.status !== previousStatus) {
      backgroundTasks.push(execute(
        'INSERT INTO application_events (application_id, from_status, to_status, note) VALUES ($1, $2, $3, $4)',
        [params.id, previousStatus, updates.status, body.event_note ?? (isCustomInterviewStatusUpdate
          ? `Custom interview status changed to ${customInterviewTransition?.applicationStage}.`
          : "ae_stage" in updates ? `AE stage moved to ${updates.ae_stage}.` : null)]
      ));
    }

    if (currentUser) {
      backgroundTasks.push(execute(
        'INSERT INTO audit_logs (actor_user_id, actor_email, action, entity_type, entity_id, metadata) VALUES ($1, $2, $3, $4, $5, $6)',
        [
          currentUser.profile.user_id,
          currentUser.profile.email,
          'application.updated',
          'application',
          params.id,
          JSON.stringify({ fields: Object.keys(updates) }),
        ]
      ));

      backgroundTasks.push(logActivity({
        userId: currentUser.profile.user_id,
        actorName: currentUser.profile.display_name || currentUser.profile.email || undefined,
        type: "update",
        description: `Updated application ${params.id}`,
        entityType: "application",
        entityId: params.id,
        metadata: { fields: Object.keys(updates) },
      }));
      if (createdInterview) {
        backgroundTasks.push(execute(
          'INSERT INTO audit_logs (actor_user_id, actor_email, action, entity_type, entity_id, metadata) VALUES ($1, $2, $3, $4, $5, $6)',
          [
            currentUser.profile.user_id,
            currentUser.profile.email,
            'application.interview_scheduled',
            'application',
            params.id,
            JSON.stringify(createdInterview),
          ]
        ));
      }
      backgroundDispatch(Promise.all(backgroundTasks));
      void triggerWebhooks("application.updated", {
        application_id: params.id,
        updates: Object.keys(updates),
        updated_by: currentUser.profile.user_id,
      });
    } else if (backgroundTasks.length > 0) {
      backgroundDispatch(Promise.all(backgroundTasks));
    }

    const museHeld = reviewedForMuse && !sentToMuse ? museHeldReason : undefined;
    if (!createdInterview && !resumeRelease && !aiHandoff && !museHeld) return NextResponse.json(data);
    const headers = new Headers();
    if (resumeRelease) {
      const timings = { ...resumeRelease.timings, stage_write: stageWriteMs };
      const timing = Object.entries(timings)
        .filter(([, ms]) => typeof ms === "number")
        .map(([name, ms]) => `${name};dur=${ms}`)
        .join(", ");
      headers.set("Server-Timing", timing);
      console.info("[resume-approval] completed", { prepared: resumeRelease.prepared, ...timings });
    }
    return NextResponse.json({
      ...data,
      ...(aiHandoff ? { ai_apply_handoff: true } : {}),
      ...(museHeld ? { muse_held_reason: museHeld } : {}),
      ...(createdInterview ? { interview: createdInterview } : {}),
      ...(resumeRelease ? { resume_release: { pageCount: resumeRelease.pageCount } } : {}),
    }, { headers });
  } catch (error: any) {
    if (isResumeReleaseGateError(error)) {
      const details = marksAeApplied && (effectiveStage === "ready_for_application" || isMuseStage(effectiveStage))
        ? await findResumeApprovalDetails(params.id).catch(() => null) : null;
      const pending = resumePdfRefreshError(details);
      if (pending) return NextResponse.json({ error: pending, code: "resume_pdf_updating" }, { status: 409 });
      const revision = details?.revision;
      return NextResponse.json({
        error: revision ? RESUME_RELEASE_REQUIRED_MESSAGE : "Review and approve the current résumé PDF before moving this application forward.",
        code: "resume_release_required",
        ...(revision ? { resume_approval_revision: revision } : {}),
      }, { status: 409 });
    }
    if (error instanceof ApplicationStageChangedError) {
      return NextResponse.json({ error: error.message, code: "application_stage_changed" }, { status: 409 });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const currentUser = await getCurrentUserContext();
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  if (!hasRole(currentUser.profile, ASSIGNMENT_MANAGER_ROLES)) {
    return NextResponse.json({ error: "Only admins, managers, and recruiters can remove assignments." }, { status: 403 });
  }

  try {
    await deleteApplication(params.id);

    if (currentUser) {
      await execute(
        'INSERT INTO audit_logs (actor_user_id, actor_email, action, entity_type, entity_id) VALUES ($1, $2, $3, $4, $5)',
        [
          currentUser.profile.user_id,
          currentUser.profile.email,
          'application.deleted',
          'application',
          params.id,
        ]
      );

      await logActivity({
        userId: currentUser.profile.user_id,
        actorName: currentUser.profile.display_name || currentUser.profile.email || undefined,
        type: "delete",
        description: `Deleted application ${params.id}`,
        entityType: "application",
        entityId: params.id,
      });
      void triggerWebhooks("application.deleted", {
        application_id: params.id,
        deleted_by: currentUser.profile.user_id,
      });
    }
    return NextResponse.json({ ok: true });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
