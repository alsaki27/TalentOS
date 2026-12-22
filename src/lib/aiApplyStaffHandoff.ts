export type AiApplyStaffHandoff = "answers" | "sign_in" | "prerequisite" | "manual";

export const AI_APPLY_MANUAL_REASONS: readonly string[] = [
  "manual_final_review_ready",
  "human_verification_required", "account_creation_required",
  "posting_access_denied",
  "email_verification_required", "mfa_required", "password_reset_required",
  "ae_live_review_unresolved", "application_popup_blocked",
  "unsupported_platform", "browser_portal_not_qualified", "employer_form_unverified",
  "unsupported_open_control", "unsupported_question_control", "unsupported_application_step",
  "unsupported_advance_control", "unsupported_resume_step", "unsupported_portal_step", "portal_discovery_only", "ats_form_unverified",
  "ats_entry_navigation_required", "paylocity_multistep_unverified", "posting_scope_unverified",
  "apply_control_missing", "apply_control_disabled", "apply_controls_ambiguous",
  "apply_control_unverified", "apply_control_unstable", "apply_open_failed",
  "step_did_not_advance", "step_validation_blocked",
];

// Callers separately verify the current worker request, recorded terminal result and lack of a reservation.
// A new pre-submission blocker may be returned to staff without becoming eligible for another worker attempt.
export function canTakeOverAiWorkerBlock(status: string | null | undefined, reason: string | null | undefined): boolean {
  if ((status !== "needs_human" && status !== "failed") || !reason) return false;
  if (reason === "references_required") return false;
  if (["final_review_ready", "manual_takeover", "worker_pickup_timed_out", "review_handoff_pending"].includes(reason)) return false;
  return !/(?:^|_)(?:lease|receipt|submit|submitted|submission|delivery|reservation|reserved|grant|confirmation|partner)(?:_|$)/.test(reason);
}

export function aiApplyStaffHandoff(reason: string | null | undefined): AiApplyStaffHandoff | null {
  if (reason === "references_required") return null;
  if (reason && (reason.startsWith("external_apply_") || AI_APPLY_MANUAL_REASONS.includes(reason))) return "manual";
  switch (reason) {
    case "missing_required_answers":
    case "missing_verified_contact":
      return "answers";
    case "linkedin_sign_in_required":
    case "employer_sign_in_required":
      return "sign_in";
    case "chrome_connection_required":
    case "chrome_window_not_ready":
    case "resume_not_verified":
    case "existing_chrome_required":
    case "challenge_tab_closed_retry_required":
    case "challenge_handoff_reset_retry_required":
    case "captcha_required":
    case "review_artifact_capacity_reached":
    case "chrome_profile_not_active":
    case "candidate_profile_busy":
    case "candidate_profile_not_registered":
    case "employer_worker_unavailable":
    case "linkedin_submit_worker_unavailable":
    case "approved_pdf_unavailable":
      return "prerequisite";
    default:
      return null;
  }
}
