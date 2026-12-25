// The declarations employers ask on most forms. Each is asked once per
// candidate and saved as an ordinary approved answer. Nothing here suggests or
// derives a value: a visa status or citizenship on a profile says nothing about
// how this candidate answers.
import { applicationQuestionKey } from "./candidateApplicationFacts";

export interface StandardDeclaration {
  key: string;
  /** The wording the answer is saved under. Forms that use it are answered at once. */
  question: string;
  /** Other wordings that already hold, or wait for, the same answer. */
  wordings: readonly string[];
  type: "yes_no" | "date";
}

export const STANDARD_DECLARATIONS: readonly StandardDeclaration[] = [
  { key: "work_authorized_us", type: "yes_no", question: "Are you legally authorized to work in the United States?",
    wordings: ["Are you authorized to work in the United States?", "Are you legally authorized to work in the U.S.?"] },
  { key: "sponsorship_now_or_future_us", type: "yes_no",
    question: "Do you now, or will you in the future, require sponsorship to work in the United States?",
    wordings: ["Will you now or in the future require sponsorship to work in the United States?",
      "Will you now or in the future require sponsorship for employment visa status to work in the United States?"] },
  { key: "sponsorship_now_us", type: "yes_no", question: "Do you currently require visa sponsorship to work in the United States?",
    wordings: ["Do you currently require sponsorship to work in the United States?"] },
  { key: "sponsorship_future_us", type: "yes_no", question: "Will you require visa sponsorship in the future to work in the United States?",
    wordings: ["Will you require sponsorship in the future to work in the United States?"] },
  { key: "us_person_export_control", type: "yes_no", question: "Are you a U.S. person for export control purposes?",
    wordings: ["Are you a U.S. person as defined by export control regulations?"] },
  { key: "age_18_or_over", type: "yes_no", question: "Are you at least 18 years of age?",
    wordings: ["Are you 18 years of age or older?", "Are you over 18 years of age?"] },
  { key: "background_check_consent", type: "yes_no", question: "Are you willing to undergo a background check?",
    wordings: ["Do you consent to a background check?"] },
  { key: "drug_screen_consent", type: "yes_no", question: "Are you willing to take a drug test?",
    wordings: ["Are you willing to undergo a drug screening?", "Do you consent to a drug screen?"] },
  { key: "willing_to_relocate", type: "yes_no", question: "Are you willing to relocate?", wordings: ["Are you open to relocation?"] },
  { key: "willing_onsite_or_hybrid", type: "yes_no", question: "Are you willing to work onsite or in a hybrid arrangement?",
    wordings: ["Are you able to work onsite or hybrid?"] },
  { key: "bound_by_non_compete", type: "yes_no", question: "Are you bound by a non-compete agreement?",
    wordings: ["Are you currently subject to a non-compete agreement?"] },
  { key: "earliest_start_date", type: "date", question: "What is your earliest start date?",
    wordings: ["Earliest start date", "When is your earliest available start date?"] },
];

/** Every saved-question key that means this declaration. */
export const declarationKeys = (declaration: StandardDeclaration) =>
  new Set([declaration.question, ...declaration.wordings].map(applicationQuestionKey));

const NOW_OR_FUTURE = "sponsorship_now_or_future_us", PARTS = ["sponsorship_now_us", "sponsorship_future_us"];

/** "Now or in the future" is Yes exactly when "now" or "in the future" is Yes. Never correct an answer, only refuse a contradiction. */
export function sponsorshipContradiction(key: string, value: unknown, approved: readonly { question: string; value: unknown }[]): boolean {
  if (key !== NOW_OR_FUTURE && !PARTS.includes(key)) return false;
  const answer = (wanted: string) => {
    if (wanted === key) return value;
    const keys = declarationKeys(STANDARD_DECLARATIONS.find(item => item.key === wanted)!);
    return approved.find(fact => keys.has(applicationQuestionKey(fact.question)))?.value;
  };
  const either = answer(NOW_OR_FUTURE), parts = PARTS.map(answer);
  return either === false && parts.includes(true) || either === true && parts.every(part => part === false);
}

export type DeclarationNeeded = { key: string; question: string; type: StandardDeclaration["type"]; waitingTickets: number; hasDraft: boolean };
export type DeclarationsForCandidate = { candidateId: string; candidateName: string; openTickets: number; needed: DeclarationNeeded[] };
