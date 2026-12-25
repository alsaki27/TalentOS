// Grouping and wording for the "Stopped tickets" staff view. Nothing here decides
// eligibility: the stop code comes from the ticket's own "Why isn't this in AI
// Apply?" answer, plus what the queue has already recorded about its last run.
import { aiApplyReason } from "./aiApplyQueueDisplay";
import { preparationReasonText } from "./preparationExplanation";

export interface StalledTicket {
  id: string;
  appNumber: number | null;
  candidate: string | null;
  title: string | null;
  company: string | null;
  host: string | null;
  stop: string;
  owner: string | null;
  alsoFailing: string[];
}

export interface StalledPage { tickets: StalledTicket[]; nextCursor: string | null }

export interface StalledSummary {
  generatedAt: string;
  aiApplyEnabled: boolean;
  paused: boolean;
  readyUnapplied: number | null;
  review: { last7: number; last30: number } | null;
  applied: { last7: number; last30: number; aiLast7: number | null; aiLast30: number | null } | null;
}

export interface RecordedStop {
  runStatus?: string | null;
  runReason?: string | null;
  /** True only for a run that timed out before any PC started it; routing ignores those. */
  runNeverStarted?: boolean;
  handoffReason?: string | null;
}

const inFlight = new Set(["queued", "leased", "parked"]);
const staffHolds = new Set(["manual_takeover", "staff_reset", "approved_pdf_restored_hold"]);
/** Recorded instead of "prepared" when a run reached Review but could not go on to submit. */
export const REVIEW_FALLBACK_REASONS = ["submission_provider_unavailable", "submission_worker_update_required",
  "submission_endpoint_not_configured", "submission_endpoint_mismatch"];

/** `explained` is the reason from explainPreparation; recorded values only add detail to it. */
export function stalledStopCode(explained: string | null, recorded: RecordedStop = {}): string {
  const { runStatus, runReason, runNeverStarted, handoffReason } = recorded;
  if (explained === "submission_already_reserved") return explained;
  // A ticket a PC already holds is not stopped, whatever the enrollment says today.
  if (runStatus && inFlight.has(runStatus)) return "run_in_progress";
  // A staff decision is newer than the run it was made about.
  if (explained !== null && staffHolds.has(explained)) return explained;
  if (runStatus === "prepared" || (runStatus === "needs_human" && REVIEW_FALLBACK_REASONS.includes(runReason ?? ""))) {
    return "run_review_reached";
  }
  if (runStatus === "submission_unknown") return "run_submission_unknown";
  if (explained !== null && explained !== "staff_handoff_changed" && explained !== "existing_worker_request") return explained;
  if ((runStatus === "needs_human" || runStatus === "failed") && !runNeverStarted) return "run:" + (runReason || "unknown");
  if (explained !== null && handoffReason) return "handoff:" + handoffReason;
  return explained ?? "waiting_for_worker";
}

type StopText = { label: string; next: string };

const stops: Record<string, StopText> = {
  ai_apply_off: { label: "AI Apply is turned off in this environment", next: "An admin must turn on the AI Apply queue. Until then apply by hand from the ticket." },
  automation_paused: { label: "AI Apply is paused", next: "Resume AI Apply at the top of this page. Check \u201calso blocked by\u201d for what will still stop these tickets." },
  pilot_not_enrolled: { label: "Not in the AI Apply pilot", next: "Add the candidate to the pilot (Controls tab), or apply by hand from the ticket." },
  unsupported_platform: { label: "Job site is not supported", next: "Check the employer link on the job. If it is correct, apply by hand or ask for the site to be approved." },
  application_route_unresolved: { label: "Application link is not verified", next: "Verify the destination on the Application routes tab." },
  application_route_platform_not_qualified: { label: "Destination site is not approved for preparation", next: "Apply by hand, or have the portal team approve the site (Portal coverage tab)." },
  application_route_closed: { label: "Application destination is closed", next: "Close the ticket or find a current posting." },
  application_route_duplicate: { label: "Already attempted for this employer opening", next: "Check the earlier attempt before doing anything else." },
  application_route_identity_review: { label: "Posting and destination need review", next: "Portal team confirms the employer and requisition." },
  portal_permission_required: { label: "No permission for this employer site", next: "Ask the portal review team for a permission for this candidate and site." },
  portal_discovery_needed: { label: "Employer form needs a first inspection", next: "Portal Operations checks the form (Portal coverage tab)." },
  glassdoor_human_only: { label: "Glassdoor: a person must apply", next: "Apply by hand from the ticket." },
  indeed_human_only: { label: "Indeed: a person must apply", next: "Apply by hand from the ticket." },
  linkedin_human_only: { label: "LinkedIn Easy Apply: a person must apply", next: "Apply by hand from the ticket." },
  linkedin_browser_submission_unavailable: { label: "LinkedIn is not picked up automatically", next: "Apply by hand, or replace the link with the employer\u2019s own application page." },
  candidate_profile_not_registered: { label: "No PC has this candidate", next: "Register the candidate\u2019s browser profile on a lab PC (Lab PCs tab)." },
  employer_worker_unavailable: { label: "No PC offers this site for the candidate", next: "Start the lab PC with this candidate\u2019s profile and the site enabled." },
  linkedin_submit_worker_unavailable: { label: "No PC offers LinkedIn for the candidate", next: "Start the lab PC with this candidate\u2019s profile and LinkedIn enabled." },
  application_route_worker_unavailable: { label: "No PC offers this site for the candidate", next: "Start a lab PC that offers this site for this candidate." },
  multiple_candidate_workers: { label: "Candidate is on more than one PC", next: "Choose one PC for the candidate." },
  worker_offline: { label: "Lab PC is offline", next: "Start the worker on the lab PC and check its connection." },
  worker_busy: { label: "Lab PC is busy", next: "Wait for a free slot." },
  worker_scheduled: { label: "Lab PC is outside working hours", next: "Wait for the PC\u2019s next shift." },
  waiting_for_worker: { label: "Eligible, waiting for a lab PC to pick it up", next: "Nothing to fix on the ticket. If it stays here, check the lab PC (Lab PCs tab)." },
  approved_pdf_unavailable: { label: "No usable approved r\u00e9sum\u00e9 PDF", next: "Approve the tailored r\u00e9sum\u00e9 and confirm its PDF exists." },
  review_incomplete: { label: "Review is not recorded", next: "Complete the staff review on the ticket." },
  reviewer_unavailable: { label: "Reviewer is missing or inactive", next: "Have an active staff member confirm the review." },
  candidate_inactive: { label: "Candidate is inactive", next: "Reactivate the candidate or close the ticket." },
  candidate_not_applying: { label: "Candidate is not in Applying", next: "Move the candidate to Applying, or close the ticket." },
  posting_closed: { label: "Job is closed", next: "Close the ticket or find a current posting." },
  posting_url_missing: { label: "Job has no application link", next: "Add the application URL to the job." },
  posting_company_unverified: { label: "Employer name is missing or invalid", next: "Correct the employer on the job." },
  ticket_not_ready: { label: "Ticket status is not eligible", next: "Check the ticket\u2019s status and history." },
  manual_takeover: { label: "A staff member took it over", next: "That person finishes the application from the ticket." },
  approved_pdf_restored_hold: { label: "Held after the r\u00e9sum\u00e9 was restored", next: "Restart the ticket individually after checking the r\u00e9sum\u00e9." },
  staff_reset: { label: "Reset by staff, waiting for a fresh check", next: "Open the ticket and check its latest note." },
  staff_handoff_changed: { label: "Returned to staff", next: "Open the ticket and check its history." },
  existing_worker_request: { label: "Already has a worker request", next: "Check the existing run before starting another." },
  submission_already_reserved: { label: "A submission attempt already exists", next: "Check the submission record. Do not apply again until it is verified." },
  run_in_progress: { label: "With a lab PC now (not stopped)", next: "No action. Watch it in the AI Apply Queue." },
  run_review_reached: { label: "Reached Review, waiting for staff", next: "Check the browser tab, then submit and mark the ticket applied." },
  run_submission_unknown: { label: "Submission outcome is not verified", next: "Check the employer\u2019s application history before any other action." },
  check_failed: { label: "Could not be checked", next: "See Database objects below, then reload. If objects are all present, ask a developer." },
};

const viewOnly = new Set(["ai_apply_off", "automation_paused", "waiting_for_worker", "check_failed",
  "run_in_progress", "run_review_reached", "run_submission_unknown"]);

export function stalledStopText(code: string): StopText & { detail: string } {
  const [kind, reason] = code.startsWith("run:") ? ["run", code.slice(4)]
    : code.startsWith("handoff:") ? ["handoff", code.slice(8)] : ["", code];
  if (kind) {
    const detail = reason === "unknown" ? "The last run recorded no reason." : aiApplyReason(reason);
    return {
      label: `${kind === "run" ? "Last run stopped" : "Returned to staff"}: ${reason.replaceAll("_", " ")}`,
      next: "Open the ticket, do what the note says, then reset it in the AI Apply Queue if it should be tried again.",
      detail,
    };
  }
  // These codes exist only in this view, so there is no ticket wording to add.
  const detail = viewOnly.has(code) ? "" : preparationReasonText(code);
  return Object.hasOwn(stops, code) ? { ...stops[code], detail }
    : { label: code.replaceAll("_", " "), next: "Open the ticket and check its history.", detail };
}

/** Tickets that are moving, as opposed to stopped. */
export const isMovingStop = (code: string) => code === "run_in_progress" || code === "waiting_for_worker";

export interface StalledGroup {
  code: string;
  owner: string | null;
  tickets: StalledTicket[];
  hosts: [string, number][];
  alsoFailing: [string, number][];
}

const counted = (values: (string | null)[]): [string, number][] => {
  const counts = new Map<string, number>();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};

export function groupStalledTickets(tickets: StalledTicket[]): StalledGroup[] {
  const groups = new Map<string, StalledTicket[]>();
  for (const ticket of tickets) groups.set(ticket.stop, [...(groups.get(ticket.stop) ?? []), ticket]);
  return [...groups].map(([code, items]) => ({
    code,
    // Recorded run states carry their own next step; the live check's owner does not apply to them.
    owner: code.startsWith("run") || code.startsWith("handoff:") || code === "waiting_for_worker" ? null : items[0].owner,
    tickets: items,
    hosts: counted(items.map(t => t.host)),
    alsoFailing: counted(items.flatMap(t => t.alsoFailing)),
  })).sort((a, b) => b.tickets.length - a.tickets.length || a.code.localeCompare(b.code));
}
