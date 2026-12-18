import { normalizeApplicationQuestion } from "@/lib/candidateApplicationFacts";
import { isDurationQuestion, parseExperience } from "@/lib/ai/ai-apply-agents/experienceDuration";

/**
 * Global answers are shared across candidates, so questions asking about a
 * person's identity, eligibility, protected traits, or individual preferences
 * must stay in the candidate-scoped answer bank.
 */
const candidateSpecificQuestionPatterns = [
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
