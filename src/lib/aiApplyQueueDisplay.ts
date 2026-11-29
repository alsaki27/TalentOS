export interface AiApplyActivity {
  requestId: string | null;
  status: string;
  workerId: string | null;
  workerLabel: string | null;
  workerLastSeenAt: string | null;
  nextPickupAt?: string | null;
  receiptReference?: string | null;
  receiptEvidenceType?: string | null;
  receiptConfirmedAt?: string | null;
  submissionStartedAt?: string | null;
  requestedBy: string | null;
  requestedByName: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  attempt: number;
  reason: string | null;
  missingQuestions: string[];
}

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
};

export function aiApplyState(status: string): [string, string] {
  return states[status] ?? [status.replaceAll("_", " "), "badge-info"];
}

const reasons: Record<string, string> = {
  pilot_enrollment_paused: "This candidate or ticket is outside the active pilot. Queued work is paused.",
  linkedin_browser_submission_unavailable: "LinkedIn submission is unavailable. Check the posting, submission settings and registered worker PC.",
  linkedin_submit_worker_unavailable: "Start a LinkedIn submission-enabled worker with this candidate’s profile, then retry.",
  employer_worker_unavailable: "Start a worker with this candidate’s profile and the matching employer browser policy, then retry.",
  employer_form_unverified: "The worker could not match one application form to the employer on this ticket. Check the posting and employer.",
  employer_unverified_prefill: "The employer form already contained an answer the worker could not verify. Review that answer in the candidate’s profile.",
  employer_sign_in_required: "Sign in to the employer site in this candidate’s registered browser profile, then retry.",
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
  candidate_profile_not_registered: "Start the worker with this candidate’s registered browser profile, then retry.",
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
  unsupported_open_control: "The worker opened the posting but could not verify an application button. Open the job in the candidate’s signed-in browser and check where Apply leads.",
  posting_company_unverified: "Confirm the employer on the linked job before retrying.",
  approved_pdf_unavailable: "Check the ticket’s approved tailored résumé and archived PDF.",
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
  lease_expired: "The worker lease ended before a result was recorded.",
  worker_lease_expired: "The worker lease ended before a result was recorded. Check the worker PC.",
  worker_pickup_timed_out: "The PC did not claim the ticket in time. Check the worker and selected candidate profile before retrying.",
  worker_not_polling: "The assigned PC has stopped polling. Start its worker before retrying.",
  receipt_sync_pending: "The provider confirmed delivery. TalentOS still needs to record the AE stage update.",
  submitted: "The provider confirmed delivery and TalentOS recorded AE Applied.",
  partner_timeout: "The submission provider did not respond in time. Verify delivery before another attempt.",
  partner_response_unavailable: "The submission provider’s response was unavailable. Check the employer’s application record.",
  partner_receipt_mismatch: "The receipt did not match this attempt. Check the candidate, posting and submission record.",
  partner_receipt_rejected: "The provider receipt did not pass verification. Check the recorded submission with the provider.",
  receipt_acknowledgement_unavailable: "The worker could not confirm TalentOS received the receipt. Check the application record before another action.",
  submission_provider_unavailable: "Review was reached. A verified submission connection is unavailable.",
  submission_endpoint_not_configured: "This worker PC has no validated submission endpoint. Configure the approved endpoint on this PC before retrying.",
  submission_endpoint_mismatch: "The worker PC and TalentOS point to different submission endpoints. Check the approved endpoint in both places.",
  submission_worker_update_required: "The worker PC did not confirm a compatible submission connection. Check the installed worker version and its submission settings.",
  submission_authorization_expired: "The submission authorization expired. Review the current ticket before retrying.",
  submit_unconfirmed: "Check the employer’s application record before taking another action.",
  final_review_ready: "The worker verified the draft at the final Review screen.",
};

const externalDestinations: Record<string,string> = { indeed:"Indeed", workday:"Workday", actalent:"Actalent", hiringcafe:"HiringCafe",
    smartrecruiters:"SmartRecruiters", greenhouse:"Greenhouse", lever:"Lever", paylocity:"Paylocity",
    icims:"iCIMS", ashby:"Ashby", glassdoor:"Glassdoor", jobsync_directapply:"JobSync DirectApply" };
export function aiApplyReason(code: string): string {
  const prefix = "external_apply_";
  const site = code.slice(prefix.length);
  if (code.startsWith(prefix) && Object.hasOwn(externalDestinations,site)) {
    return `LinkedIn directs applicants to ${externalDestinations[site]}. Verify the employer’s application URL on the job and qualify that destination separately.`;
  }
  return reasons[code] ?? code.replaceAll("_", " ");
}

export function canRetryAiApply(status: string): boolean {
  return ["routing_blocked", "needs_human", "failed"].includes(status);
}

export function aiApplyAnswerHref(candidateId: string, applicationId: string, question: string) {
  const query = new URLSearchParams({ tab: "Profile Overview", aiApplyTicket: applicationId });
  const fragment = new URLSearchParams({ question });
  return `/candidates/${encodeURIComponent(candidateId)}?${query}#${fragment}`;
}
