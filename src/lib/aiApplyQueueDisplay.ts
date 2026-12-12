import type { EasyApplyCheck } from "./easyApply";

export interface AiApplyActivity {
  requestId: string | null;
  routingEventId?: string | null;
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
  missingQuestions: string[];
}

export interface AiApplyQueueTicket {
  id: string;
  app_number: number | null;
  candidates: { id: string; name: string } | null;
  jobs: { id: string; title: string; company: string | null; easy_apply?: EasyApplyCheck | null;
    source_url?: string | null; apply_url?: string | null; source?: string | null } | null;
  ai_apply: AiApplyActivity;
  effective_application_stage?: string | null;
  applied_at?: string | null;
  ae_applied_at?: string | null;
  ai_apply_enrolled?: boolean;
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
  if (ticket.effective_application_stage !== "ready_for_application") {
    return "Reset requires Ready for AE Application.";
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

const reasons: Record<string, string> = {
  staff_reset: "Staff requested a fresh worker check for this ticket.",
  staff_reset_waiting_worker: "Waiting for the first available eligible worker PC to start a fresh check.",
  pilot_enrollment_paused: "This candidate or ticket is outside the active pilot. Queued work is paused.",
  linkedin_browser_submission_unavailable: "LinkedIn submission is unavailable. Check the posting, submission settings and registered worker PC.",
  linkedin_submit_worker_unavailable: "Start the assigned worker with this candidate’s registered profile and LinkedIn submission enabled.",
  employer_worker_unavailable: "Start the assigned worker with this candidate’s registered profile and the employer site enabled.",
  employer_form_unverified: "The worker could not match one application form to the employer on this ticket. Check the posting and employer.",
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
  posting_scope_unverified: "The worker could not tie an Apply control to this posting. Open the linked job and check its application options.",
  apply_control_missing: "The worker found no visible Apply control for this posting. Check whether the employer is still accepting applications.",
  apply_control_disabled: "The posting’s Apply control was disabled. Check the posting for the employer’s instructions.",
  apply_controls_ambiguous: "The worker found competing Apply controls and could not identify one destination for this posting. Check the linked job.",
  apply_control_unverified: "An Apply control was visible, but the worker could not verify its action or destination. Check where it leads in the candidate’s browser.",
  apply_control_unstable: "The Apply control changed during the attempt. Open the job to confirm the current application route.",
  unsupported_open_control: "The worker opened the posting but could not verify an application button. Open the job in the candidate’s signed-in browser and check where Apply leads.",
  posting_company_unverified: "Confirm the employer on the linked job before retrying.",
  approved_pdf_unavailable: "TalentOS could not find a usable PDF for the tailored résumé selected on this ticket.",
  pilot_not_enrolled: "This ticket is outside the current AI Apply enrollment.",
  staff_handoff_changed: "This ticket’s activity changed. Refresh the queue before resetting it.",
  submission_already_reserved: "An attempt already exists. Check the submission record before another action.",
  review_handoff_pending: "The reviewed ticket is awaiting routing to a candidate worker.",
  missing_required_answers: "The application has required questions that need approved answers.",
  missing_verified_contact: "The worker needs approved contact details for this candidate.",
  linkedin_missing_verified_contact: "The worker needs approved contact details for this candidate.",
  invalid_approved_answer: "An approved answer does not match the input or choices on the application.",
  posting_closed: "The employer has closed applications for this posting.",
  posting_unavailable: "The worker could not open the posting linked to this ticket.",
  wrong_linkedin_posting: "The posting in the browser differs from the one on this ticket.",
  linkedin_sign_in_required: "Open this candidate’s registered profile on the worker PC and sign in to LinkedIn.",
  chrome_connection_required: "Check the connection to the registered browser profile on the worker PC.",
  chrome_profile_not_active: "Open this candidate’s registered browser profile on the worker PC.",
  candidate_identity_not_verified: "The worker could not verify the LinkedIn account.",
  candidate_email_not_verified: "The LinkedIn email differs from the approved candidate email.",
  resume_not_verified: "The worker could not verify selection of the approved résumé.",
  resume_unavailable: "The worker could not read the approved résumé.",
  resume_download_or_verification_failed: "The worker could not download or verify the approved résumé. Check this ticket’s archived PDF.",
  approved_answers_load_failed: "The worker could not load the approved answers. Check the candidate’s answer record and worker connection.",
  source_changed: "The posting, résumé or application data changed. Review the current ticket.",
  unsupported_question_control: "The worker could not fill a question using the controls on this form.",
  unsupported_application_step: "The worker stopped at an unrecognized application step.",
  step_did_not_advance: "The worker could not confirm that the application advanced to the next step.",
  unsupported_advance_control: "The worker could not verify which button would advance the form. Check the draft on the registered PC.",
  unsupported_resume_step: "The worker could not identify a supported résumé upload field. Check the upload step in the draft.",
  step_controls_changed: "The site changed the fields while the worker was filling the form. Inspect the current draft before retrying.",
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
  existing_chrome_required: "Open this candidate's registered Chrome profile on the worker PC. Final Review must stay in that browser for your click.",
  captcha_required: "Complete the site's challenge yourself in the candidate's registered browser, then resume this ticket. The worker does not solve CAPTCHA.",
  references_required: "This role requests references during application. Exclude this ticket from auto-apply under the current policy; do not enter reference details or submit it.",
  review_artifact_capacity_reached: "The worker's retained Review PDF area is full. Clear expired holds on the assigned PC, then retry this ticket.",
  challenge_tab_closed_retry_required: "The original sign-in or CAPTCHA tab was closed. The worker cleared that tab binding. Confirm a fresh preparation attempt for this ticket.",
  challenge_handoff_reset_retry_required: "The saved challenge handoff expired or the ticket, profile, or approved PDF changed. The worker cleared the old binding. Confirm a fresh preparation attempt.",
  ats_form_unverified: "The worker could not identify one safe application form for this ATS posting. Inspect the form and add a portal fixture before retrying.",
  unsupported_portal_step: "This ATS step is not yet supported. Inspect the posting and add a portal fixture before retrying.",
  ats_entry_navigation_required: "This ATS posting leads to a separate Apply page. Inspect that destination and pin the exact application URL before preparation.",
  paylocity_multistep_unverified: "The Paylocity application has scripted steps the worker cannot verify yet. Review the form and add sanitized step fixtures before enabling preparation.",
  final_review_not_verified: "The worker could not verify the final Review, selected PDF, and answers. Check the draft in the candidate's browser.",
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

export function aiApplyActivityReason(activity: Pick<AiApplyActivity, "status" | "reason" | "nativeLinkedInAttempt" | "submissionStartedAt" | "emailVerifiedReceipt">, now = Date.now()) {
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
  if (activity.reason === "references_required") {
    return { label: "Open ticket and exclude this role", href: ticket };
  }
  if (activity.reason === "manual_final_review_ready") {
    return { label: "Open ticket and finish the reviewed application", href: ticket };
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
    if (/^(chrome_|worker_|submission_endpoint_|submission_worker_|linkedin_submit_worker_|employer_worker_)/.test(reason) ||
        ["candidate_profile_not_registered", "multiple_candidate_workers", "lease_expired", "linkedin_sign_in_required",
          "employer_sign_in_required", "candidate_identity_not_verified", "candidate_email_not_verified", "claude_timeout", "claude_unavailable",
          "existing_chrome_required", "captcha_required", "review_artifact_capacity_reached",
          "challenge_tab_closed_retry_required", "challenge_handoff_reset_retry_required"].includes(reason)) {
      return { label: "Check worker setup", href: ticket + "#worker-setup" };
    }
    if (jobId && (/^(posting_|external_apply_|apply_controls?_)/.test(reason) ||
        ["unsupported_platform", "unsupported_open_control", "employer_form_unverified", "browser_portal_not_qualified", "wrong_linkedin_posting"].includes(reason))) {
      return { label: "Check the job and application URL", href: `/jobs/${encodeURIComponent(jobId)}` };
    }
  }
  return { label: "Open this application ticket", href: ticket };
}

export function aiApplyAnswerHref(candidateId: string, applicationId: string, question: string) {
  const query = new URLSearchParams({ tab: "Profile Overview", aiApplyTicket: applicationId });
  const fragment = new URLSearchParams({ question });
  return `/candidates/${encodeURIComponent(candidateId)}?${query}#${fragment}`;
}
