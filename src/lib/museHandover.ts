/** Rules for handing a ticket Muse got stuck on to the lab worker. Safe to import in the browser. */

/** Job boards the worker never fills. Such a ticket needs its verified employer link first. */
const JOB_BOARD_HOST = /(^|\.)(linkedin|indeed|glassdoor|ziprecruiter|simplyhired|dice|monster)\.(com|ca|co\.uk)$|(^|\.)(hiring\.cafe|hiringcafe\.com)$/i;
/** Job systems whose application form the worker has code for. "public" sites are checked by exact posting address. */
export const WORKER_FORM_PORTALS = ["greenhouse", "lever", "ashby", "workday", "paycom", "paylocity", "icims", "ultipro", "adp"];

export function isJobBoardUrl(url: string | null | undefined): boolean {
  try { return JOB_BOARD_HOST.test(new URL(url ?? "").hostname); } catch { return false; }
}

// Muse's words are free text, so anything that hints at a sent or half-finished application keeps the
// ticket with a person. Only a few plain "nothing was sent" phrases are set aside first.
const NOTHING_SENT = /\b(nothing (was |has been |is )?submitted|not (yet )?(been )?submitted|never (been )?submitted|did ?n[o']t (submit|apply)|not (yet )?applied|(stopped |stops )?before (the |pressing |clicking )*(final )?submit(ting)?)\b/gi;
const MAY_BE_SENT = /submi|\bappli?ed\b|\balready\b|confirmation|thank(s| you) for (applying|your appl)|duplicate|in progress|half[- ]?(filled|way)|partial|\bdraft\b|\b(application|applying)\b[^.]{0,40}\b(received|sent|started|saved|exists|pending|continue|resume)\b|\b(started|sent|continue|resume)\b[^.]{0,40}\bapplication\b/i;

/** True when Muse's reason does not rule out that the application was sent or begun. */
export function mayBeSubmitted(reason: string | null | undefined): boolean {
  const text = (reason ?? "").trim();
  // No reason, or only the note saved when a person moved it: nobody said what happened.
  if (!text || /^moved by /i.test(text)) return true;
  return MAY_BE_SENT.test(text.replace(NOTHING_SENT, " "));
}

export const HANDOVER_BLOCKERS = {
  not_stuck: "Muse did not get stuck on this ticket.",
  not_open: "This ticket is already applied, closed or with Muse.",
  already_sent: "The lab worker already has its one try for this Muse stop.",
  may_be_submitted: "Muse's reason does not rule out a sent or started application. Check the employer's site.",
  unconfirmed_submission: "A submission is not confirmed. Check it before anything else.",
  duplicate: "Possible duplicate of a ticket already applied or queued.",
  earlier_run: "A worker already ran on this ticket. Press Back to AI Apply, then Reset.",
  staff_took_over: "A person took this ticket over. Use Reset to give it back to a worker.",
  easy_apply: "LinkedIn Easy Apply. A person has to apply.",
  very_large_company: "Very large company. A person decides on these.",
  candidate_not_applying: "The candidate is not active and applying.",
  not_enrolled: "The candidate or ticket is not enrolled in AI Apply.",
  review_incomplete: "The review is not finished.",
  job_closed: "The job is closed.",
  no_approved_pdf: "No approved résumé PDF.",
  paused: "Pause all is on.",
  ats_off: "ATS form preparation is switched off.",
  employer_link_needed: "Employer link needed. The worker does not apply on job boards.",
  site_not_supported: "Site not supported. The lab worker cannot fill this form.",
  multiple_worker_pcs: "More than one PC has this candidate enabled. Confirm the dedicated PC in Lab Controls.",
  no_worker_pc: "No lab PC has this candidate's profile.",
  site_not_on_pc: "Site not switched on for the candidate's lab PC.",
} as const;

export type HandoverBlocker = keyof typeof HANDOVER_BLOCKERS;

export interface HandoverFacts {
  stuck: boolean;
  open: boolean;
  alreadySent: boolean;
  reason: string | null;
  unconfirmed: boolean;
  duplicate: boolean;
  earlierRun: boolean;
  takenOver: boolean;
  easyApply: boolean;
  veryLargeCompany: boolean;
  candidateApplying: boolean;
  enrolled: boolean;
  reviewed: boolean;
  jobOpen: boolean;
  hasPdf: boolean;
  paused: boolean;
  atsOff: boolean;
  /** Where the application really is: the verified employer link when there is one. */
  url: string | null;
  portal: string | null;
  reviewedPublicForm: boolean;
  candidatePcs: number;
  sitePcs: number;
}

/** The first thing that keeps a ticket with the AE, or null when a lab PC may take it. */
export function handoverBlocker(facts: HandoverFacts): HandoverBlocker | null {
  if (!facts.stuck) return "not_stuck";
  if (!facts.open) return "not_open";
  if (facts.alreadySent) return "already_sent";
  if (facts.unconfirmed) return "unconfirmed_submission";
  if (mayBeSubmitted(facts.reason)) return "may_be_submitted";
  if (facts.duplicate) return "duplicate";
  if (facts.earlierRun) return "earlier_run";
  if (facts.takenOver) return "staff_took_over";
  if (facts.easyApply) return "easy_apply";
  if (facts.veryLargeCompany) return "very_large_company";
  if (!facts.candidateApplying) return "candidate_not_applying";
  if (!facts.enrolled) return "not_enrolled";
  if (!facts.reviewed) return "review_incomplete";
  if (!facts.jobOpen) return "job_closed";
  if (!facts.hasPdf) return "no_approved_pdf";
  if (facts.paused) return "paused";
  if (facts.atsOff) return "ats_off";
  if (isJobBoardUrl(facts.url)) return "employer_link_needed";
  const supported = facts.portal === "public" ? facts.reviewedPublicForm : WORKER_FORM_PORTALS.includes(facts.portal ?? "");
  if (!supported) return "site_not_supported";
  if (!facts.candidatePcs) return "no_worker_pc";
  if (facts.candidatePcs > 1) return "multiple_worker_pcs";
  if (!facts.sitePcs) return "site_not_on_pc";
  return null;
}
