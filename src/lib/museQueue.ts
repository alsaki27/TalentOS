/** Shared rules for the Muse Apply Queue and the Grunter Apply Queue. Safe to import in the browser. */
export const MUSE_STAGE = "ready_for_muse";
export const GRUNTER_STAGE = "grunter_apply";
export const MUSE_NUMBERS = [1, 2, 3] as const;

export const MUSE_STAGE_LABEL = "Ready for Muse AI Apply";
export const GRUNTER_STAGE_LABEL = "Grunter Apply (Muse stuck)";

export function isMuseStage(stage: unknown): stage is typeof MUSE_STAGE | typeof GRUNTER_STAGE {
  return stage === MUSE_STAGE || stage === GRUNTER_STAGE;
}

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
  museNumber: number | null;
  resumeExportId: string | null;
  hasProof: boolean;
  stuckReason: string | null;
  stageChangedAt: string | null;
  stage: string;
  easyApply: boolean;
  questions: MuseQuestion[];
}

export interface MuseCandidate {
  id: string;
  name: string;
  museNumber: number | null;
  readyCount: number;
  museCount: number;
}

export interface MuseQueueData {
  tickets: MuseTicket[];
  candidates: MuseCandidate[];
  /** Set when the signed-in person is one of the Muse logins. */
  viewerMuse: number | null;
}

export type MuseTicketState = "needs_answer" | "answered" | "waiting";

export function museTicketState(ticket: Pick<MuseTicket, "questions">): MuseTicketState {
  if (ticket.questions.some(question => !question.answer)) return "needs_answer";
  return ticket.questions.length ? "answered" : "waiting";
}

/** The task to paste into one Muse so it works its own list. */
export function museInstructions(muse: number, origin: string): string {
  return `You are Muse ${muse}. Every 30 minutes, do this in TalentOS.

1. Sign in with the "Muse ${muse}" login and open ${origin}/ai-apply-queue/muse?muse=${muse}
2. Work one ticket at a time, "Answered" tickets first. Skip "Needs answer" tickets.
3. Open the job, download the approved resume from the ticket, and apply. Send only that resume.
4. Answer only from the candidate's TalentOS record, that resume and the answers shown on the ticket. Never guess.
5. If a question has no answer, press "Ask a question" on the ticket, type the exact question, and go to the next ticket.
6. If you cannot finish (CAPTCHA, LinkedIn Easy Apply, a site needing the candidate's own password, a closed job, a broken form), press "Send to Grunter queue", say why, and go to the next ticket.
7. Press the employer's Submit only once. Then press "Upload proof", then "Mark applied".
8. Never apply to very large companies, and never apply twice to the same job.`;
}
