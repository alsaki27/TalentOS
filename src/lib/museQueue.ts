/** Shared rules for the Muse Apply Queue and the Application Engineer (AE) Queue. Safe to import in the browser. */
import type { HandoverBlocker } from "@/lib/museHandover";
export const MUSE_STAGE = "ready_for_muse";
export const GRUNTER_STAGE = "grunter_apply";
export const MUSE_NUMBERS = [1, 2, 3] as const;

export const MUSE_STAGE_LABEL = "Ready for Muse AI Apply";
/** Both stages are one queue of work for an AE, so people and chat tools see one name for them. */
export const AE_QUEUE_LABEL = "AE Queue";
/** The one name as a filter value. It is never stored. */
export const AE_QUEUE_FILTER = "ae_queue";
export const AE_QUEUE_STAGES: readonly string[] = ["ready_for_application", GRUNTER_STAGE];

export function isAeQueueStage(stage: unknown): boolean {
  return typeof stage === "string" && AE_QUEUE_STAGES.includes(stage);
}

/** A stored stage as a chat tool returns it: the two AE Queue values read as one. */
export function aeQueueStageName<T>(stage: T): T | string {
  return isAeQueueStage(stage) ? AE_QUEUE_LABEL : stage;
}

/** Why a ticket is on the AE Queue. */
export function aeQueueTags(ticket: { museStuck?: boolean | null; waitingForWorker?: boolean | null; easyApply?: boolean | null }): string[] {
  return [
    ticket.museStuck && "Muse stuck",
    ticket.waitingForWorker && "Waiting for lab worker",
    ticket.easyApply && "Easy Apply",
  ].filter((tag): tag is string => Boolean(tag));
}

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
  /** The Muse worker holding the ticket, or null while it is free. */
  claimedBy: number | null;
  claimedAt: string | null;
  resumeExportId: string | null;
  hasProof: boolean;
  stuckReason: string | null;
  /** The latest Muse pass ended in the AE queue, wherever the ticket is now. */
  museStuck: boolean;
  /** The lab worker has had, or is waiting to have, its one try for that Muse stop. */
  handedOver?: boolean;
  /** AE view: why a Muse-stuck ticket may not go to a lab worker. Null when it may. */
  labBlocker?: HandoverBlocker | null;
  stageChangedAt: string | null;
  stage: string;
  easyApply: boolean;
  /** Another ticket for the same opening is already applied or queued. */
  duplicate: boolean;
  veryLargeCompany: boolean;
  /** AI Apply still has a run waiting for this ticket. */
  aiApplyQueued: boolean;
  questions: MuseQuestion[];
}

/**
 * Off since 2026-12-28: a Muse ticket can be marked applied without a proof upload.
 * Set to true to require proof again.
 */
export const MUSE_PROOF_REQUIRED: boolean = false;

/** A ticket Muse has ever sent to the AE queue, and where it is now. */
export interface FromMuse {
  candidateId: string;
  /** Sent since the viewer's midnight. */
  today: boolean;
  now: "open" | "applied" | "back_with_muse" | "other";
}

export interface MuseQueueData {
  /** AE view only. One row per ticket, however many times it was sent. */
  fromMuse?: FromMuse[];
  tickets: MuseTicket[];
  /** Applications marked applied from this queue since the viewer's midnight. */
  appliedToday: MuseQueueEvent[];
  /** Tickets Muse passed to the AE queue since the viewer's midnight. */
  sentToGrunterToday: MuseQueueEvent[];
  /** Set when the signed-in person is one of the Muse logins. */
  viewerMuse: number | null;
}

export type MuseTicketState = "needs_answer" | "answered" | "waiting";

/** Today's and all-time totals of what Muse passed on. "all" is always open + applied + back + other. */
export function fromMuseTotals(data: MuseQueueData, candidateId: string) {
  const rows = (data.fromMuse ?? []).filter(row => !candidateId || row.candidateId === candidateId);
  const count = (now: FromMuse["now"]) => rows.filter(row => row.now === now).length;
  return { today: rows.filter(row => row.today).length, all: rows.length, open: count("open"), applied: count("applied"),
    backWithMuse: count("back_with_muse"), other: count("other") };
}

export function museTicketState(ticket: Pick<MuseTicket, "questions">): MuseTicketState {
  if (ticket.questions.some(question => !question.answer)) return "needs_answer";
  return ticket.questions.length ? "answered" : "waiting";
}

/** The task to paste into the lead Muse, which directs the three workers. */
export function museInstructions(origin: string): string {
  return `You lead three workers: Muse 1, Muse 2 and Muse 3. Run them every 30 minutes and give each these rules.

Work only from ${origin}/ai-apply-queue/muse. Never take tickets from the AE Queue.
Each worker signs in with its own TalentOS login: MUSE1, Muse 2 or Muse 3. Never work through the Orchestrator login or anyone else's.

1. Claim one "Free" ticket per worker ("Claim for"), just before working it.
2. Finish your "Answered" tickets first. Leave "Needs answer" tickets for staff.
3. Open the job and really try to apply. Never decide from the link or the company name that it cannot be done.
4. If the site needs an account and lets you create one for the candidate, create it and carry on.
5. Download the approved resume from the ticket and send only that one.
6. Answer only from the candidate's TalentOS record, that resume and the answers on the ticket. Never guess.
7. No answer: press "Ask a question", type the exact question, and claim another ticket.
8. Only when you tried and cannot finish (CAPTCHA, LinkedIn Easy Apply, an existing password you do not have, a human verification check, job closed, broken form): press "Send to AE queue" and say what stopped you.
9. Press the employer's Submit once. ${MUSE_PROOF_REQUIRED
    ? 'Then "Upload proof", then "Mark applied". Never mark applied without proof.'
    : 'Then "Mark applied" once the employer confirms it. A proof upload is not needed. Never mark applied if it was not submitted.'}
10. Claimed it but will not work it now: press "Release".
11. Never apply to very large companies, or to the same job twice.
12. Never change tickets, accounts or passwords through the database or MCP.
13. After each run, report what was applied, sent on, and asked, counting only what TalentOS shows.`;
}

/** An application that left a queue today. */
export interface MuseQueueEvent {
  candidateId: string;
  candidateName: string;
}

export interface MuseQueueSummary {
  waiting: number;
  /** Muse page: tickets each worker holds. */
  claimed: Record<number, number>;
  free: number;
  needsAnswer: number;
  /** AE page: why each ticket is there. The three add up to waiting. */
  easyApply: number;
  stuck: number;
  otherWaiting: number;
  /** Why Muse got stuck, most common first. */
  reasons: { reason: string; count: number }[];
  appliedToday: number;
  sentToGrunterToday: number;
}

/** In order: the first match wins. The patterns are also run by PostgreSQL, so keep them to plain alternation. */
export const STUCK_CATEGORIES = [
  { key: "captcha", label: "CAPTCHA", pattern: "captcha|robot|human check" },
  { key: "easy_apply", label: "LinkedIn Easy Apply", pattern: "easy apply" },
  { key: "sign_in", label: "Sign-in or password needed", pattern: "password|log ?in|sign ?in|verification code|otp" },
  { key: "closed", label: "Job closed", pattern: "closed|expired|no longer|not accepting|filled" },
  { key: "broken", label: "Broken form or page", pattern: "form|broken|error|upload|page|button|load" },
  { key: "other", label: "Other", pattern: "" },
] as const;

export function stuckCategory(reason: string | null | undefined): string {
  return STUCK_CATEGORIES.find(item => item.pattern && new RegExp(item.pattern, "i").test(reason ?? ""))?.label ?? "Other";
}

/** The numbers at the top of a queue page, for one candidate or for all of them. */
export function queueSummary(data: MuseQueueData, candidateId: string): MuseQueueSummary {
  const mine = <T extends { candidateId: string }>(rows: T[]) => candidateId ? rows.filter(row => row.candidateId === candidateId) : rows;
  const tickets = mine(data.tickets);
  const stuck = tickets.filter(ticket => ticket.museStuck);
  const easyApply = tickets.filter(ticket => !ticket.museStuck && ticket.easyApply).length;
  const reasons = new Map<string, number>();
  for (const ticket of stuck) {
    const reason = stuckCategory(ticket.stuckReason);
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  return {
    waiting: tickets.length,
    claimed: Object.fromEntries(MUSE_NUMBERS.map(number => [number, tickets.filter(ticket => ticket.claimedBy === number).length])),
    free: tickets.filter(ticket => !ticket.claimedBy).length,
    needsAnswer: tickets.filter(ticket => museTicketState(ticket) === "needs_answer").length,
    easyApply,
    stuck: stuck.length,
    otherWaiting: tickets.length - stuck.length - easyApply,
    reasons: [...reasons].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count).slice(0, 3),
    appliedToday: mine(data.appliedToday).length,
    sentToGrunterToday: mine(data.sentToGrunterToday).length,
  };
}

/** Why a ticket sits in the AE queue. */
export function aeQueueReason(ticket: Pick<MuseTicket, "museStuck" | "stuckReason" | "easyApply" | "veryLargeCompany" | "duplicate" | "resumeExportId" | "aiApplyQueued">): string {
  if (ticket.museStuck) return `Muse got stuck: ${ticket.stuckReason || "no reason was saved."}`;
  if (ticket.easyApply) return "LinkedIn Easy Apply. A person has to apply.";
  if (ticket.veryLargeCompany) return "Very large company. Muse does not apply to these.";
  if (ticket.duplicate) return "Possible duplicate of a ticket already applied or queued. Check before applying.";
  if (!ticket.resumeExportId) return "No approved résumé PDF yet.";
  if (ticket.aiApplyQueued) return "AI Apply has it queued.";
  return "Ready for an AE to apply.";
}

/** What an AE Queue row shows on top of the AI Apply ticket. */
export interface AeRowDetails {
  museStuck: boolean;
  stuckReason: string | null;
  handedOver: boolean;
  /** Why a Muse-stuck ticket may not go to a lab worker. Null when it may, absent when not checked. */
  labBlocker?: HandoverBlocker | null;
  easyApply: boolean;
  veryLargeCompany: boolean;
  duplicate: boolean;
  aiApplyQueued: boolean;
  /** Sent to a lab worker that has not started it yet. */
  waitingForWorker?: boolean;
  /** A worker has the ticket or a submission is unconfirmed, so it cannot be marked applied. */
  applyHeld: boolean;
  /** The same for sending it back to Muse. */
  museHeld: boolean;
  questions: MuseQuestion[];
  stageChangedAt: string | null;
}
