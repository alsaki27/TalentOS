import { normalizeApplicationQuestion } from "./candidateApplicationFacts";

// Keyboard noise and jokes that can never answer an application question.
const filler = /^(?:l+o+l+|lmf?ao|rofl|(?:ha){2,}h?|he(?:he)+|asdf\w*|qwerty\w*|bla(?:h)?(?: blah?)*|idk|dunno|whatever|meh|lorem ipsum.*|(.)\1{2,})[.!]*$/iu;

/** A question about wanting this employer or this role. */
export function motivationQuestion(question: string): boolean {
  const text = normalizeApplicationQuestion(question);
  return /^why [\p{L}\p{N}][\p{L}\p{N} .&'-]{0,40}\?$/u.test(text) && !/^why (?:did|not|have|were|was|is|are) /.test(text) ||
    /\bwhy (?:do|would|are) you (?:want|wish|like|interested|applying|excited|looking)\b/.test(text) ||
    /\bwhat (?:interests?|interested|excites?|excited|attracts?|attracted|motivates?|motivated|draws?|drew) you\b/.test(text) ||
    /\bwhy (?:you are|you're) (?:interested|applying|excited)\b/.test(text) ||
    /\b(?:reasons?|motivation) for applying\b/.test(text);
}

/**
 * The question asks about the employer without naming it, so an answer
 * written for one company would be wrong on the next form with these words.
 */
export function employerSpecificQuestion(question: string): boolean {
  return motivationQuestion(question) &&
    (/\b(?:here|us|our|this (?:job|role|position|opportunity|opening|company|organi[sz]ation|team|employer|internship)|the (?:job|role|position|company|team))\b/
      .test(normalizeApplicationQuestion(question)) || /\b(?:reasons?|motivation) for applying\b/i.test(question));
}

/** Why a written answer cannot go to an employer, or nothing when it can. */
export function writtenAnswerIssue(question: string, answer: unknown): string | undefined {
  if (typeof answer !== "string") return;
  const text = answer.normalize("NFKC").trim();
  // A rating, ID or menu value such as "***" or "XXX" may be a real choice.
  if (/\p{L}{2}/u.test(text) && filler.test(text)) return "Write a real answer. Employers read this text.";
  if (motivationQuestion(question) && text.split(/\s+/).length < 5)
    return "Write at least one full sentence about this employer or role. Employers read this text.";
}
