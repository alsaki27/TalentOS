import { normalizeApplicationQuestion, type ApplicationFactValue, type ApplicationFactValueKind } from "@/lib/candidateApplicationFacts";
import { isDurationQuestion, parseExperience } from "@/lib/ai/ai-apply-agents/experienceDuration";

export type ReusableTicketAnswer = {
  question: string;
  valueType: ApplicationFactValueKind;
  answer: ApplicationFactValue;
  /** A private approval that predates a failed run. Always require explicit review. */
  source?: "candidate";
};

// Personal answers can be shared as editable defaults for staff review.
// This prefix is reserved for explicit opt-ins and never denotes a verified
// fact about a different candidate.
export const STAFF_REVIEW_PREFIX = "staff-review:";

// Classify automatic reuse only. This does not control the manager checkbox.
const candidateSpecificQuestionPatterns = [
  /\b\d{1,3}\s+(?:years? old|or older|years? or older)\b/,
  /\b(?:linkedin|github|portfolio)\s*(?:profile|link|url)\b/,
  /\b(?:full\s+)?name\b/,
  /\b(?:e-?mail|phone|telephone|mobile|address|date of birth|birth date|age|social security|ssn|passport)\b/,
  /\b(?:citizen(?:ship)?|nationality|permanent resident|immigration|visa|opt|cpt|ead|work authorization|authorized to work|eligible to work|sponsorship|sponsor(?:ed|ship)?)\b/,
  /\b(?:race|ethnicity|gender|sex|sexual orientation|pronouns|religion|veteran|disability|medical|health|accommodation|criminal|conviction|background check)\b/,
  /\b(?:salary|compensation|pay expectation|relocat(?:e|ion)|commut(?:e|ing)|work location preference|years of experience|work experience|education|degree|certification|clearance)\b/,
  /\b(?:preference|preferred|availability|available|start date|schedule|shift|work hours|time zone|travel|on-?site|remote work|hybrid)\b/,
  /\b(?:have you ever|have you previously|previously applied|worked for|employed by)\b/,
];

export function isGlobalApplicationAnswerQuestion(question: string): boolean {
  if (typeof question !== "string") return false;
  const normalized = normalizeApplicationQuestion(question);
  if (parseExperience(normalized) || (isDurationQuestion(normalized) &&
      /\b(?:experience|have you (?:used|worked|supervised|managed))\b/.test(normalized))) return false;
  return !!normalized && !candidateSpecificQuestionPatterns.some(pattern => pattern.test(normalized));
}
