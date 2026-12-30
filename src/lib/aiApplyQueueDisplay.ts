import type { EasyApplyCheck } from "./easyApply";

// AI-owned applications are intentionally excluded from the manual work list.
export function aiApplyTicketHref(applicationId: string, status: string, applied: boolean) {
  const active = !applied && ["scheduled", "queued", "leased", "prepared", "submitting", "checking_answers"].includes(status);
  return active
    ? `/ai-apply-queue?tab=all-activity&applicationId=${encodeURIComponent(applicationId)}`
    : `/application-queue?applicationId=${encodeURIComponent(applicationId)}`;
}

export interface AiApplyHandoffSummary {
  stage: string;
  owner: string | null;
  caseOwner: string | null;
  caseId: string | null;
  canOpenCase?: boolean;
  round: number | null;
  outcome: string | null;
  questions: number;
  packetHeld: boolean;
  profileCode: string | null;
  reviewAt: string | null;
  reviewUntil: string | null;
  reviewFields: number | null;
}

export function handoffStage(activity: Pick<AiApplyActivity, "handoff">, now = Date.now()) {
  const view = activity.handoff;
  if (view?.stage === "review_ready" && !(Date.parse(view.reviewUntil ?? "") > now)) return "expired";
  return view?.stage;
}

export function handoffHold(activity?: AiApplyActivity | null) {
  if (!activity?.handoff) return null;
  const stage = handoffStage(activity);
  if (stage === "reconcile" || stage === "proof_pending") return "Keep this ticket on hold until staff verify the outcome.";
  if (stage === "candidate_action") return "Keep automation on hold while the candidate completes their step.";
  if (activity.handoff.packetHeld) return "Use the manual packet to release this ticket.";
  if (stage === "review_ready") return "The AE must check the retained Review tab first.";
  if (stage === "portal_review" && activity.handoff.caseId) return "Wait for the portal case to be resolved.";
  return null;
}

export interface AiApplyActivity {
  handoff?: AiApplyHandoffSummary;
  answerPriority?: boolean;
  requestId: string | null;
  routingEventId?: string | null;
  canResetAnswerHandoff?: boolean;
  status: string;
  workerId: string | null;
  workerLabel: string | null;
  workerLastSeenAt: string | null;
  nextPickupAt?: string | null;
  receiptReference?: string | null;
  receiptEvidenceType?: string | null;
  receiptConfirmedAt?: string | null;
  staffVerifiedReceipt?: boolean;
  nativeLinkedInAttempt?: boolean;
  emailVerifiedReceipt?: boolean;
  receiptProviderSentAt?: string | null;
  workerConfirmationImage?: boolean;
  receiptPostingUrl?: string | null;
  receiptProofId?: string | null;
  receiptVerifiedByName?: string | null;
  attemptId?: string | null;
  submissionExpiresAt?: string | null;
  submissionStartedAt?: string | null;
  requestedBy: string | null;
  requestedByName: string | null;
  createdAt: string;
  lastActivityAt?: string | null;
  startedAt: string | null;
  completedAt: string | null;
  attempt: number;
  reason: string | null;
  informationReason?: "account_email_differs_from_answers" | null;
  missingQuestions: string[];
  /** Current authorized subset. null means the lookup could not confirm access or freshness. */
  pendingQuestions?: string[] | null;
}

export interface AiApplyQueueTicket {
  id: string;
  app_number: number | null;
  candidates: { id: string; name: string } | null;
  jobs: { id: string; title: string; company: string | null; easy_apply?: EasyApplyCheck | null;
    source_url?: string | null; apply_url?: string | null; source?: string | null; is_active?: boolean;
    listing_platform_id?: string | null; listing_platform_status?: string | null; listing_platform_source?: string | null;
    application_platform_id?: string | null; application_platform_status?: string | null;
    application_route?: ApplicationRouteProjection | null; application_routes_enabled?: boolean } | null;
  ai_apply: AiApplyActivity;
  effective_application_stage?: string | null;
  applied_at?: string | null;
  ae_applied_at?: string | null;
  ai_apply_enrolled?: boolean;
}

export interface ApplicationRouteProjection {
  routeId?: string | null;
  postingKey?: string | null;
  routeKind: "board_native" | "direct_site" | "external" | "closed" | "unknown";
  destinationPlatform?: string | null;
  destinationUrl?: string | null;
  destinationStatus: "verified" | "unresolved" | "review" | "stale" | "none";
  verifiedAt?: string | null;
  routeVersion?: number | string | null;
  effectiveApplicationUrl?: string | null;
  routeNeedsReview: boolean;
}

export type LinkedAiApplyTicket = AiApplyQueueTicket & { current: boolean; currentRunId: string | null };

export function canVerifyWorkerSubmission(activity: AiApplyActivity, now = Date.now()) {
  const nativeLinkedInProofReason = !activity.nativeLinkedInAttempt ||
    ["browser_confirmation_mismatch", "browser_receipt_unavailable"].includes(activity.reason ?? "");
  return nativeLinkedInProofReason && activity.status === "submission_unknown" && activity.receiptEvidenceType === "worker_browser" &&
    !!activity.requestId && !!activity.attemptId && !!activity.submissionStartedAt &&
    !activity.receiptConfirmedAt && !activity.receiptReference &&
    !!activity.submissionExpiresAt && Date.parse(activity.submissionExpiresAt) <= now;
}

export function aiApplyResetUnavailable(ticket: AiApplyQueueTicket): string | null {
  const activity = ticket.ai_apply;
  if (ticket.applied_at || ticket.ae_applied_at || ticket.effective_application_stage === "applied" || activity.status === "submitted") {
    return "This ticket is already applied.";
  }
  if (activity.submissionStartedAt || activity.receiptConfirmedAt || activity.receiptReference ||
      ["submitting", "submission_unknown", "receipt_sync_pending"].includes(activity.status)) {
    return "Check the existing submission before taking further action.";
  }
  const hold = handoffHold(activity);
  if (hold) return hold;
  if (ticket.effective_application_stage !== "ready_for_application") {
    return "Reset needs a reviewed ticket on the AE Queue. For a Muse stuck one, press Back to AI Apply first.";
  }
  if (!["needs_human", "failed", "routing_blocked"].includes(activity.status) || activity.reason === "review_handoff_pending") {
    return "Reset is available after a worker attempt has stopped.";
  }
  if (ticket.ai_apply_enrolled === false) {
    return "This ticket is outside the current AI Apply enrollment.";
  }
  return null;
}

export const aiApplyRunHref = (runId: string) => `/ai-apply-queue?run=${encodeURIComponent(runId)}`;

const states: Record<string, [string, string]> = {
  pilot_paused: ["Pilot paused", "badge-warning"],
  scheduled: ["Waiting for working hours", "badge-info"],
  queued: ["Waiting for worker", "badge-info"],
  leased: ["Worker preparing application", "badge-accent"],
  checking_answers: ["AI checking answers", "badge-accent"],
  prepared: ["Review reached", "badge-info"],
  submitting: ["Submission in progress", "badge-accent"],
  receipt_sync_pending: ["Submission confirmed · stage update pending", "badge-warning"],
  submitted: ["AE Applied · AI Auto Apply", "badge-success"],
  submission_unknown: ["Submission unconfirmed", "badge-warning"],
  needs_human: ["Staff action needed", "badge-warning"],
  routing_blocked: ["Handoff needs attention", "badge-warning"],
  failed: ["Worker stopped", "badge-danger"],
  manual_takeover: ["Staff took over", "badge-info"],
  staff_reset: ["Reset by staff", "badge-info"],
  staff_reset_waiting_worker: ["Reset requested", "badge-info"],
};

export function aiApplyState(status: string): [string, string] {
  return states[status] ?? [status.replaceAll("_", " "), "badge-info"];
}

const stops: Record<string, [string, string?]> = {
  manual_final_review_ready: ["Ready for manual review"],
  review_draft_unverified: ["Review tab needs verification", "Inspect application draft"],
  review_draft_recovery_unavailable: ["Review draft lost", "Inspect application draft"],
  final_review_ready: ["Review reached"],
  missing_required_answers: ["Answers needed"],
  missing_verified_contact: ["Contact details needed"],
  invalid_approved_answer: ["Answer does not match"],
  approved_answers_changed: ["Answers changed"],
  step_controls_changed: ["Form fields changed", "Check form changes"],
  unsupported_question_control: ["Field needs review", "Check form controls"],
  unsupported_portal_step: ["Unsupported form step", "Check application step"],
  portal_discovery_only: ["Inspection only", "Check portal support"],
  posting_unavailable: ["Posting unavailable"],
  posting_access_denied: ["Site access denied", "Check site access"],
  posting_scope_unverified: ["Job ID unverified"],
  application_route_unresolved: ["Application link unverified", "Check application route"],
  application_route_platform_not_qualified: ["Portal needs approval", "Check portal support"],
  application_route_worker_unavailable: ["No eligible worker"],
  employer_worker_unavailable: ["No eligible worker"],
  worker_not_polling: ["Worker offline"],
  worker_pickup_timed_out: ["Worker pickup timed out"],
  chrome_window_not_ready: ["Browser window unavailable"],
  chrome_profile_not_active: ["Browser profile inactive"],
  approved_pdf_restored_hold: ["Restored résumé on hold"],
  approved_pdf_unavailable: ["Approved résumé unavailable"],
  resume_not_verified: ["Résumé attachment unverified"],
  captcha_required: ["Site challenge", "Review verification steps"],
  employer_site_verification_required: ["Site verification needed", "Review verification steps"],
  human_verification_required: ["Human verification needed", "Review verification steps"],
  challenge_tab_closed_retry_required: ["Verification tab closed", "Review restart options"],
  challenge_handoff_reset_retry_required: ["Verification session changed", "Review restart options"],
  employer_sign_in_required: ["Employer sign-in needed", "Review sign-in steps"],
  linkedin_sign_in_required: ["LinkedIn sign-in needed", "Review sign-in steps"],
  account_creation_required: ["Account needed", "Check employer account"],
  employer_account_unexpected_redirect: ["Account redirect", "Check employer account"],
  employer_signup_pending: ["Account setup pending", "Check employer account"],
  employer_account_sign_in_required: ["Employer sign-in needed", "Check employer account"],
  email_verification_required: ["Verify email", "Review verification steps"],
  mfa_required: ["Two-step verification", "Review verification steps"],
  employer_consent_required: ["Consent needed", "Review consent request"],
};

const stopped = (status: string) => ["needs_human", "failed", "routing_blocked"].includes(status);
export function aiApplyStopLabel(status: string, reason?: string | null, pending?: string[] | null) {
  if (!stopped(status) || !reason) return;
  if (["missing_required_answers","missing_verified_contact"].includes(reason) && pending !== undefined) {
    if (!pending) return "Check question status";
    return pending.length ? `${pending.length} ${pending.length === 1 ? "answer" : "answers"} needed` : "No answers pending";
  }
  return stops[reason]?.[0];
}

export function aiApplyRowAction(activity: AiApplyActivity, candidateId: string, applicationId: string, detailsHref: string, jobId?: string) {
  if (handoffHold(activity) || handoffStage(activity) === "expired") return null;
  if (activity.status === "receipt_sync_pending") return { label: "Update AE stage from receipt", href: detailsHref };
  const run = activity.requestId || activity.routingEventId;
  const reason = activity.reason ?? "";
  if (stopped(activity.status) && !activity.submissionStartedAt && !activity.receiptConfirmedAt && !activity.receiptReference) {
    const questions = activity.pendingQuestions === undefined ? activity.missingQuestions : activity.pendingQuestions;
    if (["missing_required_answers","missing_verified_contact"].includes(reason)) {
      if (questions?.[0]) return {
        label: questions.length === 1 ? "Answer question" : "Answer questions",
        href: aiApplyAnswerHref(candidateId, applicationId, questions[0]),
      };
      if (activity.pendingQuestions === null) return { label: "Check AE assignment", href: "/ae-assist#answer-tickets" };
      if (activity.pendingQuestions?.length === 0) return { label: "Review ticket status", href: detailsHref };
    }
    const label = stops[reason]?.[1];
    if (run && label) return { label, href: detailsHref };
    if (["application_route_worker_unavailable", "employer_worker_unavailable", "worker_not_polling", "worker_pickup_timed_out"].includes(reason))
      return { label: "Check workers", href: "/ai-apply-queue?tab=workers" };
  }
  const action = aiApplyResolutionLink(activity, candidateId, applicationId, jobId);
  return run && action?.href === aiApplyRunHref(run) ? { ...action, href: detailsHref } : action;
}

const aiApplyAttentionHandoffReasons = new Set([
  "application_route_duplicate",
  "application_route_identity_review",
  "application_route_unresolved",
  "application_route_platform_not_qualified",
  "application_route_worker_unavailable",
  "employer_worker_unavailable",
]);

export function isAiApplyAttentionHandoffReason(reason: string | null | undefined): boolean {
  return reason != null && aiApplyAttentionHandoffReasons.has(reason);
}

const reasons: Record<string, string> = {
  staff_reset: "Staff requested a fresh worker check for this ticket.",
  staff_reset_waiting_worker: "Waiting for the first available eligible worker PC to start a fresh check.",
  pilot_enrollment_paused: "This candidate or ticket is outside the active pilot. Queued work is paused.",
  linkedin_browser_submission_unavailable: "LinkedIn submission is unavailable. Check the posting, submission settings and registered worker PC.",
  linkedin_submit_worker_unavailable: "Start the assigned worker with this candidate’s registered profile and LinkedIn submission enabled.",
  employer_worker_unavailable: "Start the assigned worker with this candidate’s registered profile and the employer site enabled.",
  application_route_duplicate: "This candidate already has an attempt for this employer opening. Check its outcome before starting another.",
  application_route_identity_review: "The saved posting and verified destination need review. The portal team must confirm the employer and requisition.",
  application_route_unresolved: "Added to AI Apply attention. TalentOS must identify and verify the application route before a worker can start.",
  application_route_platform_not_qualified: "Added to AI Apply attention. This portal needs route qualification before a worker can start.",
  application_route_worker_unavailable: "Added to AI Apply attention. No online worker currently advertises this portal for this candidate.",
  employer_form_unverified: "The worker could not match one application form to the employer on this ticket. Check the posting and employer.",
  employer_consent_required: "The employer asks for consent. Review the terms with the candidate before continuing.",
  employer_chat_required: "The employer uses a chat application. Continue in the candidate’s registered browser.",
  employer_handoff_unverified: "The worker could not confirm the employer destination. Check the application link for this posting.",
  employer_handoff_entry_required: "The employer page requires another step to open the form. Check the Apply link in the candidate’s browser.",
  employer_site_verification_required: "The employer site needs verification. Check the candidate’s registered browser for instructions.",
  employer_unverified_prefill: "The employer form already contained an answer the worker could not verify. Review that answer in the candidate’s profile.",
  employer_sign_in_required: "The employer site requires sign-in or account creation. Complete that step in this candidate’s registered browser profile, then resume the same ticket.",
  human_verification_required: "The site requested human verification. An AE must complete it in the live browser tab.",
  account_creation_required: "The employer site requested account creation in the candidate’s browser profile.",
  email_verification_required: "The employer site requested email verification in the candidate’s browser profile.",
  mfa_required: "The employer site requested a verification code in the candidate’s browser profile.",
  password_reset_required: "The employer site requested a password reset in the candidate’s browser profile.",
  ae_live_review_unresolved: "The AE live review ended before a verified worker submission. Review the application before another attempt.",
  employer_preparation_failed: "The employer form could not be completed. Inspect the posting in the registered browser before retrying.",
  browser_portal_not_qualified: "This site’s submission and confirmation steps have not been qualified.",
  browser_review_not_verified: "The worker could not verify the posting, résumé or final Submit control on Review. Check the draft before retrying.",
  browser_review_changed: "The verified draft changed before Submit. Check the recorded attempt and compare the draft with the ticket.",
  browser_reservation_unconfirmed: "The worker could not confirm its submission reservation. Check this ticket’s attempt history.",
  browser_grant_unverified: "The worker did not receive a valid submission window. Check the recorded attempt before retrying.",
  browser_delivery_unknown: "The browser lost contact after attempting Submit. Check application history on the job site.",
  browser_receipt_unverified: "The site did not provide a receipt that identifies this job. Check application history on the job site.",
  browser_submit_unconfirmed: "The PC could not verify the result of Submit. Check the candidate’s application history on the job site before taking further action.",
  browser_confirmation_mismatch: "The confirmation did not match the expected posting or receipt page. Check the candidate’s application history on the job site.",
  browser_receipt_unavailable: "The PC could not read an application reference. Check the candidate’s application history on the job site.",
  candidate_profile_not_registered: "Register this candidate’s browser profile on the assigned worker PC.",
  candidate_profile_busy: "The candidate’s browser profile is in use. Finish the other session before making the profile available to this worker.",
  multiple_candidate_workers: "Choose which registered PC should handle this candidate.",
  existing_worker_request: "This ticket already has a worker request. Check the existing run before starting another.",
  ticket_not_eligible: "Check the review, application stage, active posting and approved résumé.",
  ticket_not_ready: "Check the ticket’s current AE stage and whether it was already applied.",
  review_incomplete: "Complete the staff review before sending this ticket.",
  candidate_inactive: "This candidate is inactive.",
  candidate_not_applying: "This candidate’s pipeline has not reached Applying.",
  unsupported_platform: "The posting URL has no enabled application route. Check the employer link and the worker’s supported sites.",
  posting_url_missing: "Add the application URL to the linked job so the worker can identify the destination.",
  reviewer_unavailable: "The worker could not verify the person who reviewed this ticket. Have active staff confirm the review in TalentOS.",
  external_apply_link: "LinkedIn directs applicants to another site. Verify the employer’s application URL on the job and qualify that site separately.",
  external_apply_handshake_sign_in_required: "LinkedIn opens the employer’s Handshake page. Handshake showed “Log in or sign up to apply”. Open the job in the candidate’s registered browser to continue there.",
  external_apply_handshake_account_page: "Brave opened Handshake’s “Log in or sign up” page. Staff must continue this application on Handshake.",
  manual_takeover: "A staff member took over this application. Continue from the application ticket.",
  posting_scope_unverified: "The worker could not match Apply to this exact job. Check that the link includes the full job ID and opens the correct posting.",
  apply_control_missing: "The worker found no visible Apply control for this posting. Check whether the employer is still accepting applications.",
  apply_control_disabled: "The posting’s Apply control was disabled. Check the posting for the employer’s instructions.",
  apply_controls_ambiguous: "The worker found competing Apply controls and could not identify one destination for this posting. Check the linked job.",
  apply_control_unverified: "An Apply control was visible, but the worker could not verify its action or destination. Check where it leads in the candidate’s browser.",
  apply_control_unstable: "The Apply control changed during the attempt. Open the job to confirm the current application route.",
  application_popup_blocked: "The worker could not safely close a popup. Check it in the candidate’s browser and take over manually. Leave submission for human review.",
  unsupported_open_control: "The worker opened the posting but could not verify an application button. Open the job in the candidate’s signed-in browser and check where Apply leads.",
  posting_company_unverified: "Confirm the employer on the linked job before retrying.",
  approved_pdf_unavailable: "TalentOS could not find a usable PDF for the tailored résumé selected on this ticket.",
  approved_pdf_restored_hold: "The approved PDF is saved in SharePoint. Worker pickup is on hold until staff restart this ticket individually.",
  portal_discovery_needed: "Portal Operations must check this employer form. The worker has no access to candidate materials for this investigation.",
  glassdoor_human_only: "This Glassdoor application needs a person. Check the site handling the form before using the approved packet.",
  indeed_human_only: "Indeed Apply needs a person. Use the approved packet on the application ticket and verify the job ID.",
  linkedin_human_only: "LinkedIn Easy Apply needs a person. Open Manual assistance on the application ticket and confirm who may act.",
  portal_permission_required: "The employer posting needs an active permission for this candidate and route. Ask the portal review team.",
  pilot_not_enrolled: "This ticket is outside the current AI Apply enrollment.",
  staff_handoff_changed: "This ticket’s activity changed. Refresh the queue before resetting it.",
  answers_already_resolved: "Pending questions could no longer be confirmed for this ticket. Refresh the queue.",
  submission_already_reserved: "An attempt already exists. Check the submission record before another action.",
  review_handoff_pending: "The reviewed ticket is awaiting routing to a candidate worker.",
  missing_required_answers: "The application has required questions that need approved answers.",
  checking_answers: "TalentOS is checking available evidence. Questions that still need approval will appear here within two minutes.",
  missing_verified_contact: "The worker needs approved contact details for this candidate.",
  linkedin_missing_verified_contact: "The worker needs approved contact details for this candidate.",
  invalid_approved_answer: "An approved answer does not match the input or choices on the application.",
  posting_closed: "The employer has closed applications for this posting.",
  posting_unavailable: "The posting did not open. Check whether the saved link still shows this job. Retry only if the posting is accessible again.",
  posting_access_denied: "The employer site blocked or limited access to the posting. Inspect the candidate’s registered browser and follow the employer’s access instructions before trying again.",
  wrong_linkedin_posting: "The posting in the browser differs from the one on this ticket.",
  linkedin_sign_in_required: "Open this candidate’s registered profile on the worker PC and sign in to LinkedIn.",
  chrome_connection_required: "Check the connection to the registered browser profile on the worker PC.",
  chrome_window_not_ready: "The worker could not verify a usable browser window for the candidate. Keep the assigned PC unlocked and check for browser prompts.",
  chrome_profile_not_active: "Open this candidate’s registered browser profile on the worker PC.",
  candidate_identity_not_verified: "The worker could not verify the LinkedIn account.",
  candidate_email_not_verified: "The LinkedIn email differs from the approved candidate email.",
  resume_not_verified: "The worker could not verify selection of the approved résumé.",
  resume_unavailable: "The worker could not read the approved résumé.",
  resume_download_or_verification_failed: "The worker could not download or verify the approved résumé. Check this ticket’s archived PDF.",
  approved_answers_load_failed: "The worker could not load the approved answers. Check the candidate’s answer record and worker connection.",
  source_changed: "The posting, résumé or application data changed. Review the current ticket.",
  unsupported_question_control: "The worker could not verify a field or one of its choices. Check the open form for an ambiguous menu or an unsupported control before retrying.",
  unsupported_application_step: "The worker stopped at an unrecognized application step.",
  step_did_not_advance: "The worker could not confirm that the application advanced to the next step.",
  unsupported_advance_control: "The worker could not verify which button would advance the form. Check the draft on the registered PC.",
  unsupported_resume_step: "The worker could not identify a supported résumé upload field. Check the upload step in the draft.",
  step_controls_changed: "The worker could no longer confirm the same fields and values on this step. Check the current draft for changed questions, new sections or replaced values before retrying this ticket.",
  step_validation_blocked: "The site marked a field as invalid. Check the validation message on the application form.",
  approved_answers_changed: "Approved answers changed or expired during this attempt. Review the candidate’s current answers before retrying.",
  unexpected_navigation: "The browser left the expected posting or opened an unexpected page. Compare the draft with the saved job link.",
  unexpected_dialog: "An unexpected dialog prevented the worker from verifying the application form. Inspect the candidate’s browser.",
  apply_dialog_not_visible: "The application dialog did not appear after the worker activated Apply. Check the posting on the registered PC.",
  submission_unknown: "TalentOS has no verified receipt for this submission attempt. Check the employer’s application history.",
  claude_timeout: "The worker timed out while matching a screening answer. Check the signed-in Claude session on the registered PC.",
  claude_unavailable: "The worker could not reach Claude to match a screening answer. Check the configured account on the registered PC.",
  claude_response_invalid: "The worker could not verify Claude’s answer against the candidate’s approved facts. Review the candidate’s answers.",
  lease_expired: "The worker lease ended before a result was recorded.",
  worker_lease_expired: "The worker lease ended before a result was recorded. Check the worker PC.",
  worker_pickup_timed_out: "The PC did not claim the ticket in time. Check the worker and selected candidate profile before retrying.",
  worker_not_polling: "The assigned PC has stopped polling. Start its worker before retrying.",
  receipt_sync_pending: "Delivery is verified. TalentOS still needs to record the AE stage update.",
  submitted: "Delivery is verified and TalentOS recorded AE Applied.",
  partner_timeout: "The submission provider did not respond in time. Verify delivery before another attempt.",
  partner_response_unavailable: "The submission provider’s response was unavailable. Check the employer’s application record.",
  partner_receipt_mismatch: "The receipt did not match this attempt. Check the candidate, posting and submission record.",
  partner_receipt_rejected: "The provider receipt did not pass verification. Check the recorded submission with the provider.",
  receipt_acknowledgement_unavailable: "The worker could not confirm TalentOS received the receipt. Check the application record before another action.",
  submission_provider_unavailable: "Review was reached. A verified submission connection is unavailable.",
  submission_endpoint_not_configured: "This worker PC has no validated submission endpoint. Configure the approved endpoint on this PC before retrying.",
  submission_endpoint_mismatch: "The worker PC and TalentOS point to different submission endpoints. Check the approved endpoint in both places.",
  submission_worker_update_required: "The worker PC did not confirm a compatible submission connection. Check the installed worker version and its submission settings.",
  submission_authorization_expired: "The worker reached Review but its authorization window ended before TalentOS recorded permission to submit.",
  submission_grant_lease_expired: "The worker's time window expired before TalentOS could authorize Submit.",
  submission_grant_facts_changed: "Candidate answers changed or expired after the worker prepared the form.",
  submission_grant_review_not_recorded: "TalentOS could not verify the worker's final Review. Check the current run.",
  submission_grant_not_enrolled: "The candidate or ticket is outside the active AI Apply rollout.",
  submission_grant_requester_inactive: "The staff member who requested this run is inactive. Have active staff review the ticket.",
  submission_grant_application_not_ready: "The application is no longer ready for AI submission. Check its current stage and review status.",
  submission_grant_posting_changed: "The posting changed after preparation. Check the job before retrying.",
  submission_grant_route_disabled: "The approved browser submission route is unavailable. Check the TalentOS submission settings.",
  submission_grant_profile_changed: "The worker profile reported for submission differs from the profile used to prepare this application.",
  submission_grant_ticket_snapshot_changed: "The approved résumé or ticket details changed after preparation. Check the current ticket.",
  submit_unconfirmed: "Check the employer’s application record before taking another action.",
  final_review_ready: "The worker verified the draft at the final Review screen.",
  manual_final_review_ready: "The worker reached final Review. Open the candidate's browser and confirm the posting, selected résumé, and answers before you click Apply. If the browser or upload state has changed, prepare the ticket again.",
  review_draft_unverified: "TalentOS has a previous Review receipt. The worker has no current confirmation of its green tab. Inspect the candidate's browser and submission status before continuing or requesting a new preparation.",
  review_draft_recovery_unavailable: "The verified Review draft lost its form values or attachment. Automatic restoration is unavailable or has already been attempted. Inspect the draft before requesting a fresh preparation.",
  existing_chrome_required: "Open this candidate's registered Chrome profile on the worker PC. Final Review must stay in that browser for your click.",
  captcha_required: "Complete the site's challenge yourself in the candidate's registered browser, then resume this ticket. The worker does not solve CAPTCHA.",
  references_required: "This role requests references during application. Exclude this ticket from auto-apply under the current policy; do not enter reference details or submit it.",
  review_artifact_capacity_reached: "The worker's retained Review PDF area is full. Clear expired holds on the assigned PC, then retry this ticket.",
  challenge_tab_closed_retry_required: "The original sign-in or CAPTCHA tab was closed. The worker cleared that tab binding. Confirm a fresh preparation attempt for this ticket.",
  challenge_handoff_reset_retry_required: "The saved challenge handoff expired or the ticket, profile, or approved PDF changed. The worker cleared the old binding. Confirm a fresh preparation attempt.",
  ats_form_unverified: "The worker could not identify one safe application form for this ATS posting. Inspect the form and add a portal fixture before retrying.",
  unsupported_portal_step: "This ATS step is not yet supported. Inspect the posting and add a portal fixture before retrying.",
  portal_discovery_only: "The worker inspected the job page without loading candidate answers or a résumé. Confirm the exact application link and enable a tested form for this posting before retrying.",
  portal_case_report_failed: "The worker stopped safely but could not record the portal layout. Check portal reporting before retrying.",
  ats_entry_navigation_required: "This ATS posting leads to a separate Apply page. Inspect that destination and pin the exact application URL before preparation.",
  paylocity_multistep_unverified: "The Paylocity application has scripted steps the worker cannot verify yet. Review the form and add sanitized step fixtures before enabling preparation.",
  final_review_not_verified: "The worker could not verify the final Review, selected PDF, and answers. Check the draft in the candidate's browser.",
  // Explanations only; existing staff paths and submission guards remain unchanged.
  account_recovery_unavailable: "TalentOS could not complete the employer account recovery step. Review the account in the candidate's registered browser.",
  account_terms_approval_required: "The employer requested agreement to terms or consent. Review the request with the candidate before continuing.",
  advance_control_failed: "The worker could not verify the control for the next step. Inspect the current draft before continuing.",
  application_controls_unreadable: "The worker could not read the current form fields. Inspect the draft in the candidate's browser.",
  application_dialog_unreadable: "The worker could not verify the open application form. Check the draft in the candidate's browser.",
  apply_open_failed: "The application form did not open as expected. Check the job link in the candidate's browser.",
  ats_preparation_failed: "The worker could not finish this application form. Inspect the current draft and recorded reason before taking another action.",
  ats_submit_unverified: "The worker could not verify the final application control. Check the draft and application history before taking another action.",
  cancelled: "The preparation run was cancelled. Check the ticket's latest activity and browser draft.",
  captcha_or_mfa_requires_human: "This step needs human review for a possible challenge, phone or verification request. Inspect the candidate's registered browser.",
  challenge_handoff_unverified: "The worker could not verify the saved browser-help tab. Check the ticket and candidate's browser before continuing.",
  chrome_cleanup_unconfirmed: "The worker could not confirm that its browser session ended. Check the worker PC and candidate profile before another attempt.",
  claude_auth_required: "The worker's answer assistant is not signed in. Check the configured account on the worker PC.",
  claude_call_limit: "The worker reached its limit for approved-answer assistance. Review the unresolved question before another attempt.",
  claude_usage_limit: "The worker's answer assistant reached its usage limit. Check worker setup and review any unanswered questions.",
  contact_fields_failed: "The worker could not verify the candidate's contact fields. Review the approved contact details and the browser draft.",
  contact_screen_not_visible: "The expected contact step was not visible. Inspect the open application in the candidate's browser.",
  email_verification_code_unavailable: "TalentOS could not obtain a verified email code for this request. Review the employer email check in the candidate's browser.",
  email_verification_form_unverified: "The worker could not verify the employer's email verification form. An AE should inspect the page.",
  employer_account_already_exists: "This candidate already has an account on the employer's site, and TalentOS has no password for it. Save the existing password in TalentOS, or reset it from the employer's sign-in page.",
  employer_account_credential_missing: "TalentOS has a recorded account but no usable saved sign-in for this employer. Review the candidate's account record before continuing.",
  employer_account_history_requires_review: "This employer account has an earlier incomplete account step. Review its history before creating or changing an account.",
  employer_account_not_found: "The worker has no usable saved sign-in for this employer. Review the account in the candidate's registered browser.",
  employer_account_sign_in_required: "A saved employer account exists, but the worker could not reach a verified sign-in page. Open the employer sign-in in the candidate's browser.",
  employer_account_state_unverified: "TalentOS could not verify the saved employer account record. Review that record before using or changing the account.",
  employer_account_success_unverified: "The worker could not confirm that employer sign-in or account creation succeeded. Check the account in the candidate's browser before repeating that step.",
  employer_account_unexpected_redirect: "The worker could not verify that the employer account step remained on the expected website. Check the page address before entering candidate information.",
  employer_account_unverified: "The worker could not verify the employer account page for this candidate. Check the page and saved account record.",
  employer_account_verification_required: "The employer account has not completed sign-in or verification. Inspect the remaining step in the candidate's registered browser.",
  employer_password_policy_unsupported: "The employer's password requirements are not supported by the worker. An AE must review the account setup requirements.",
  employer_reset_form_unverified: "The worker could not verify the employer's password-reset form. Inspect the account page before changing a password.",
  employer_reset_success_unverified: "The worker could not confirm that the password reset succeeded. Check the employer account before requesting another reset.",
  employer_signup_pending: "Account setup is pending verification. Review the employer account before starting another signup.",
  employer_verification_success_unverified: "The worker could not confirm that email verification succeeded. Check the employer account before repeating the verification.",
  employer_verification_unverified: "The worker could not verify the employer's email confirmation page. Inspect the page in the candidate's browser.",
  existing_draft_needs_contact: "An existing application draft needs contact details. Review the approved contact information in the candidate's browser.",
  fields_changed_during_preparation: "The form fields changed while the worker was preparing the application. Inspect the current draft and its answers before continuing.",
  filled_value_not_verified: "The worker could not verify a value after filling a field. Compare the browser draft with the candidate's approved answers.",
  linkedin_selectors_not_initialized: "The worker could not start its application-form reader. Check the installed worker version and browser setup.",
  missing_identity_configuration: "The worker did not have the information needed to verify the candidate and employer. Check the ticket and registered profile.",
  next_step_unreadable: "The worker could not read the next application step. Inspect the current page before continuing.",
  posting_controls_unreadable: "The worker could not read the application controls on this posting. Open the linked job and inspect the application route.",
  preparation_failed: "The worker stopped before it could verify a complete application draft. Inspect the current browser page and ticket activity.",
  recovery_email_ambiguous: "TalentOS could not uniquely verify an account-recovery email or code. An AE must inspect the employer's recovery email.",
  recovery_email_not_verified: "TalentOS could not verify an account-recovery email for this employer. Review the recovery request before starting another.",
  recovery_link_invalid: "The account-recovery link could not be verified. An AE must inspect the employer's recovery email before using a link.",
  recovery_link_portal_mismatch: "The account-recovery link points outside the expected employer website. Do not use it; review the recovery email.",
  recovery_link_rejected: "The employer rejected the account-recovery link. Review the recovery request before requesting another link.",
  resume_handoff_unverified: "The worker could not verify the retained résumé in the browser-help session. Check the ticket's approved PDF and current draft.",
  resume_upload_failed: "The worker could not complete or verify the résumé upload. Check the approved PDF and the draft's upload field.",
  review_screen_unreadable: "The worker could not read the final Review page. Inspect the draft, selected résumé, and answers before any Apply click.",
  screening_answer_resolution_failed: "The worker could not verify an approved answer for a screening question. Review the question and the candidate's approved answers.",
  screening_fields_failed: "The worker could not verify the screening fields after filling them. Compare the draft with the candidate's approved answers.",
  step_advance_unverified: "The worker could not verify that the application moved to the next step. Inspect the current draft before another action.",
  step_limit: "The worker reached its preparation step limit. Review the current draft and remaining questions.",
  stored_password_failed: "The employer rejected the saved sign-in. Review this candidate's employer account before another sign-in attempt.",
  tab_status_extension_unavailable: "The worker could not confirm the browser tab helper was connected. Check the helper on the worker PC.",
  unsupported_attachment_step: "The application requested an additional attachment the worker cannot provide. Review the requested documents in the candidate's browser.",
  unsupported_location_selection: "The worker could not select a location unambiguously. Review the offered choices against the candidate's approved location.",
  unsupported_step: "The worker reached an application step it could not verify. Inspect the current form before continuing.",
  verified_candidate_email_required: "The worker needs this candidate's approved email before an employer account step. Review the candidate's approved contact details.",
};

const externalDestinations: Record<string,string> = { indeed:"Indeed", workday:"Workday", actalent:"Actalent", hiringcafe:"HiringCafe",
    smartrecruiters:"SmartRecruiters", greenhouse:"Greenhouse", lever:"Lever", paylocity:"Paylocity",
    icims:"iCIMS", ashby:"Ashby", glassdoor:"Glassdoor", jobsync_directapply:"JobSync DirectApply", handshake:"Handshake" };
export function aiApplyReason(code: string): string {
  const prefix = "external_apply_";
  const site = code.slice(prefix.length);
  if (code.startsWith(prefix) && Object.hasOwn(externalDestinations,site)) {
    return `LinkedIn directs applicants to ${externalDestinations[site]}. Verify the employer’s application URL on the job and qualify that destination separately.`;
  }
  return reasons[code] ?? "The worker reported an issue without further details. Check the application ticket and its recorded reason.";
}

export function aiApplyActivityReason(activity: Pick<AiApplyActivity, "status" | "reason" | "nativeLinkedInAttempt" | "submissionStartedAt" | "emailVerifiedReceipt" | "pendingQuestions" | "handoff"> & Partial<Pick<AiApplyActivity, "missingQuestions">>, now = Date.now()) {
  const stage = handoffStage(activity, now);
  if (stage === "expired") return "Recheck the tab, candidate, job and documents before preparing again.";
  if (stage === "proof_pending" || stage === "reconcile") return "Keep this ticket on hold. Verify the outcome before any further action.";
  if (stage === "candidate_action") return "Keep automation on hold while the candidate completes their step.";
  if (stage === "review_ready") return "Review reached. Submission remains with the AE.";
  if (activity.status === "needs_human" && activity.pendingQuestions !== undefined) {
    if (!activity.pendingQuestions) return "Check the assigned AE and current ticket before answering.";
    if (!activity.pendingQuestions.length) {
      const reported = [...new Set(activity.missingQuestions)];
      if (reported.length) return "Worker reported · " + reported[0] + (reported.length > 1 ? ` (+${reported.length - 1} more)` : "");
      return "No open questions were found for this attempt. Check the ticket before retrying.";
    }
    return "Next question · " + activity.pendingQuestions[0];
  }
  if (activity.emailVerifiedReceipt && activity.status === "submitted") return "LinkedIn confirmed the application by email. TalentOS recorded AE Applied.";
  if (activity.nativeLinkedInAttempt && activity.status === "submission_unknown") {
    const started = Date.parse(activity.submissionStartedAt ?? "");
    const checksMail = ["browser_confirmation_mismatch", "browser_receipt_unavailable"].includes(activity.reason ?? "");
    if (checksMail && started <= now && now - started < 2 * 24 * 60 * 60_000) {
      return "Awaiting automatic confirmation. TalentOS checks LinkedIn’s email for this candidate, posting and submission time.";
    }
    return "TalentOS has no verified LinkedIn confirmation for this attempt. The application remains on hold.";
  }
  return activity.reason ? aiApplyReason(activity.reason) : "";
}

export function aiApplyResolutionLink(activity: AiApplyActivity, candidateId: string, applicationId: string, jobId?: string) {
  const ticket = `/application-queue?applicationId=${encodeURIComponent(applicationId)}`;
  const stage = handoffStage(activity);
  if (stage === "expired" || stage === "reconcile" || stage === "candidate_action" ||
      (stage === "proof_pending" && activity.status !== "submission_unknown")) {
    return { label: "Check this application ticket", href: ticket };
  }
  if (stage === "review_ready") return { label: "Check the retained Review tab", href: ticket };
  if (activity.reason === "references_required") {
    return { label: "Open ticket and exclude this role", href: ticket };
  }
  if (activity.reason === "manual_final_review_ready") {
    return { label: "Open ticket and finish the reviewed application", href: ticket };
  }
  if (activity.reason === "approved_pdf_restored_hold") {
    return { label: "Review the restored résumé", href: ticket };
  }
  if (activity.reason === "manual_takeover" || activity.status === "manual_takeover") {
    return { label: "Open the manual application ticket", href: ticket };
  }
  if (!["needs_human", "routing_blocked", "failed", "submission_unknown", "receipt_sync_pending"].includes(activity.status) ||
      activity.reason === "review_handoff_pending") return null;
  const reason = activity.reason ?? "";
  if (activity.status === "submission_unknown" && activity.nativeLinkedInAttempt && !canVerifyWorkerSubmission(activity)) return null;
  if (canVerifyWorkerSubmission(activity)) return { label: "Verify submission evidence", href: aiApplyRunHref(activity.requestId!) };
  if (activity.status === "receipt_sync_pending") return null; // The reconciliation button is in the open dialog.
  if (activity.status !== "submission_unknown") {
    if (activity.missingQuestions?.length) return null; // Each question links to its own editor.
    if (["missing_required_answers", "missing_verified_contact", "linkedin_missing_verified_contact", "invalid_approved_answer",
        "approved_answers_load_failed", "approved_answers_changed", "claude_response_invalid", "employer_unverified_prefill"].includes(reason)) {
      return { label: "Review candidate answers", href: `/candidates/${encodeURIComponent(candidateId)}?tab=Profile+Overview#application-readiness` };
    }
    if (["candidate_inactive", "candidate_not_applying"].includes(reason)) {
      return { label: "Open candidate profile", href: `/candidates/${encodeURIComponent(candidateId)}` };
    }
    if (["approved_pdf_unavailable", "resume_not_verified", "resume_unavailable", "resume_download_or_verification_failed"].includes(reason)) {
      return { label: "Check the ticket’s résumé", href: ticket };
    }
    if (reason === "posting_access_denied") return { label: "Check site access", href: ticket };
    if (/^(chrome_|worker_|submission_endpoint_|submission_worker_|linkedin_submit_worker_|employer_worker_)/.test(reason) ||
        ["candidate_profile_not_registered", "multiple_candidate_workers", "lease_expired", "linkedin_sign_in_required",
          "employer_sign_in_required", "candidate_identity_not_verified", "candidate_email_not_verified", "claude_timeout", "claude_unavailable",
          "existing_chrome_required", "captcha_required", "review_artifact_capacity_reached",
          "challenge_tab_closed_retry_required", "challenge_handoff_reset_retry_required"].includes(reason)) {
      return { label: "Check worker setup", href: ticket + "#worker-setup" };
    }
    if (jobId && (/^(posting_|external_apply_|apply_controls?_)/.test(reason) ||
        ["unsupported_platform", "unsupported_open_control", "employer_form_unverified", "portal_discovery_only", "browser_portal_not_qualified", "wrong_linkedin_posting"].includes(reason))) {
      return { label: "Check application link", href: ticket };
    }
  }
  return { label: "Open this application ticket", href: ticket };
}

export function aiApplyAnswerHref(candidateId: string, applicationId: string, question: string) {
  const query = new URLSearchParams({ tab: "Profile Overview", aiApplyTicket: applicationId });
  const fragment = new URLSearchParams({ question });
  return `/candidates/${encodeURIComponent(candidateId)}?${query}#${fragment}`;
}
