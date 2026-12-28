/** Shared rules for the Muse Apply Queue and the Grunter Apply Queue. Safe to import in the browser. */
export const MUSE_STAGE = "ready_for_muse";
export const GRUNTER_STAGE = "grunter_apply";
export const MUSE_NUMBERS = [1, 2, 3] as const;

export const MUSE_STAGE_LABEL = "Ready for Muse AI Apply";
export const GRUNTER_STAGE_LABEL = "Grunter Apply (Muse stuck)";

export function isMuseStage(stage: unknown): stage is typeof MUSE_STAGE | typeof GRUNTER_STAGE {
  return stage === MUSE_STAGE || stage === GRUNTER_STAGE;
}

/** Employers too large to apply to. Skarion's list of 2026-12-25 and others clearly that size. */
export const VERY_LARGE_COMPANY = /\b(spacex|nidec|schneider electric|lg|google|meta|amazon|aws|apple|netflix|microsoft|github|hewlett packard|ford|lenovo|gsk|ge vernova)\b/i;

/** The staff logins are named "MUSE1", "Muse 2" and "Muse 3". Anyone else returns null. */
export function museNumberFromName(name: string | null | undefined): number | null {
  const match = /^\s*muse\s*([123])\s*$/i.exec(name ?? "");
  return match ? Number(match[1]) : null;
}

/** The only moves into, out of, or between the two Muse stages. "applied" goes through the normal applied path. */
const MOVES: Record<string, readonly string[]> = {
  ready_for_application: [MUSE_STAGE],
  [MUSE_STAGE]: [GRUNTER_STAGE, "ready_for_application"],
  [GRUNTER_STAGE]: [MUSE_STAGE, "ready_for_application"],
};

export function canMoveMuseStage(from: string | null | undefined, to: string): boolean {
  return MOVES[from ?? ""]?.includes(to) ?? false;
}

export interface MuseQuestion {
  id: string;
  question: string;
  askedAt: string;
  answer: string | null;
  answeredBy: string | null;
  answeredAt: string | null;
}

export interface MuseTicket {
  id: string;
  appNumber: number | null;
  candidateId: string;
  candidateName: string;
  jobTitle: string | null;
  company: string | null;
  applyUrl: string | null;
  /** The Muse worker holding the ticket, or null while it is free. */
  claimedBy: number | null;
  claimedAt: string | null;
  resumeExportId: string | null;
  hasProof: boolean;
  stuckReason: string | null;
  stageChangedAt: string | null;
  stage: string;
  easyApply: boolean;
  questions: MuseQuestion[];
}

export interface MuseQueueData {
  tickets: MuseTicket[];
  /** Set when the signed-in person is one of the Muse logins. */
  viewerMuse: number | null;
}

export type MuseTicketState = "needs_answer" | "answered" | "waiting";

export function museTicketState(ticket: Pick<MuseTicket, "questions">): MuseTicketState {
  if (ticket.questions.some(question => !question.answer)) return "needs_answer";
  return ticket.questions.length ? "answered" : "waiting";
}

/** The task to paste into the lead Muse, which directs the three workers. */
export function museInstructions(origin: string): string {
  return `You lead three workers: Muse 1, Muse 2 and Muse 3. Run them every 30 minutes and give each these rules.

Work only from ${origin}/ai-apply-queue/muse. Never take tickets from Ready for AE Application.
Each worker signs in with its own TalentOS login: MUSE1, Muse 2 or Muse 3.

1. Pick any ticket marked "Free" and claim it for one worker ("Claim for"). Claim one ticket per worker at a time, just before working it. A claimed ticket belongs to that worker only.
2. Finish your "Answered" tickets first. Leave "Needs answer" tickets for staff.
3. Open the job, download the approved resume from the ticket, and send only that resume.
4. Answer only from the candidate's TalentOS record, that resume and the answers on the ticket. Never guess.
5. No answer: press "Ask a question", type the exact question, and claim another ticket.
6. Cannot finish (CAPTCHA, LinkedIn Easy Apply, the candidate's own password needed, job closed, broken form): press "Send to Grunter queue" and say why.
7. Press the employer's Submit once. Then "Upload proof", then "Mark applied".
8. Claimed it but will not work it now: press "Release".
9. Never apply to very large companies, or to the same job twice.
10. Never change tickets through the database or MCP.
11. After each run, report what was applied, what was sent to Grunter, and open questions.`;
}
