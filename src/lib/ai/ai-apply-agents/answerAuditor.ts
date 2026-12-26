// The Answer Auditor checks one candidate's saved answers before they are reused.
// It only points at answers a person should look at; it never writes one.

import { employerSpecificQuestion } from "@/lib/writtenAnswer";
import { OTHER_PLACES } from "./questionNormaliser";

export const AUDIT_CODES = ["contradicts_answer", "unsupported_by_resume", "not_an_answer", "wrong_company"] as const;
export type AuditCode = (typeof AUDIT_CODES)[number];
export interface AuditAnswer { id: string; question: string; value: string; kind: string }
export interface AuditInput { answers: AuditAnswer[]; resumeFacts: Array<{ id: string; text: string }> }
export interface AuditFlag { answerId: string; code: AuditCode; againstId: string | null; confidence: number }
export interface AuditOutput { flags: AuditFlag[] }

export const ANSWER_AUDITOR_SYSTEM = `You audit one candidate's saved job application answers before they are reused. You do not write, correct or suggest answers. You only point at answers a person should look at again.

Flag an answer only when the evidence is inside the input. Use one of these codes:
- contradicts_answer: two saved answers about the same fact cannot both be true. Give the other answer's id in againstId. Say nothing about which one is right.
- unsupported_by_resume: a free-text answer names an employer, job title, degree, tool, industry or number of years that appears nowhere in resumeFacts, or that contradicts them. Give the closest resume fact id in againstId, or null when nothing relates.
- not_an_answer: the text is a placeholder, a joke, a single unrelated word, or answers a different question from the one it is saved under.
- wrong_company: a free-text answer written about one named employer or product is saved for general reuse.

Never flag any of these:
- A declined, "prefer not to say" or blank voluntary answer.
- A work authorisation, sponsorship, visa, citizenship, export control, criminal history, gender, race, veteran or disability answer because it looks unlikely, or because it does not fit the resume, the name, the education or the location. Those are the candidate's own statements. Flag them only as contradicts_answer, and only when two saved answers to the same question differ.
- Answers to different questions that only seem related. "Authorised to work: Yes" is consistent with either answer to a sponsorship question. Do not reason about visa types.
- The same value in different words, formats or units.

An empty list is common and correct. Return at most 20 flags, the most serious first.

Input: {"answers": [{"id": "...", "question": "...", "value": "...", "kind": "yes_no | choice | text | number | date"}], "resumeFacts": [{"id": "...", "text": "..."}]}

Return JSON only:
{"flags": [{"answerId": "...", "code": "${AUDIT_CODES.join(" | ")}", "againstId": "<id or null>", "confidence": 0.0}]}`;

// The candidate's own statements. `isSensitiveCandidateQuestion` only covers
// secrets such as passwords, so legal and self-identification wording is here.
const LEGAL_OR_SELF_ID = /\b(gender|race|racial|ethnicity|ethnic|hispanic|latino|veteran|disability|disabled|sexual orientation|transgender|pronouns?|authori[sz](?:ed|ation)|eligible to work|right to work|sponsor(?:ship)?|visa|work permit|citizen(?:ship)?|nationality|green card|permanent resident|u\.?s\.? person|export control|itar|convict(?:ed|ion)|criminal|felony|misdemeanou?r)\b/i;

export function isOwnStatementQuestion(question: string): boolean {
  return LEGAL_OR_SELF_ID.test(question);
}

const MOTIVATION = /\b(?:why|interest(?:s|ed)?|excit\w*|motivat\w*|attract\w*|appeal\w*|passion\w*|drew|draws)\b/i;

/** An answer about one employer belongs under a question that names it, and one about "this company" is never reused for another job. */
function asksAboutOneEmployer(question: string): boolean {
  return employerSpecificQuestion(question) || MOTIVATION.test(question) && /\S\s+(?!I\b)[A-Z][\p{L}\p{N}&.'-]*/u.test(question);
}

const TOPICS = [/\bsponsor/i, /\b(?:authori[sz]|eligible to work|right to work|work permit)/i, /\b(?:u\.?s\.? person|export control|itar)\b/i,
  /\b(?:citizen|nationality|green card|permanent resident)/i, /\bvisa\b/i, /\bgender\b/i, /\b(?:rac(?:e|ial)|ethnic|hispanic|latino)/i,
  /\bveteran\b/i, /\bdisab/i, /\b(?:convict|criminal|felony|misdemeanou?r)/i, /\btransgender\b/i, /\bsexual orientation\b/i, /\bpronoun/i];
const NOW = /\b(?:now|currently|current|today|at this time|at present|presently)\b/i;
const LATER = /\b(?:future|later|ever)\b/i;

/** Whether two of the candidate's own statements are about the same fact. "Not now, but later" and "authorised, needs sponsorship" are not contradictions. */
function sameStatement(a: AuditAnswer, b: AuditAnswer): boolean {
  const topic = (question: string) => TOPICS.findIndex(pattern => pattern.test(question));
  if (topic(a.question) !== topic(b.question)) return false;
  const place = (question: string) => question.match(OTHER_PLACES)?.[0].toLowerCase().replaceAll(".", "") ?? "";
  if (place(a.question) !== place(b.question)) return false;
  const span = (question: string) => [NOW.test(question), LATER.test(question)] as const;
  for (const [one, other] of [[a, b], [b, a]]) {
    const [now, later] = span(one.question), [otherNow, otherLater] = span(other.question);
    // "Now" alone against a question that reaches into the future: only Yes now and No to "now or later" clash.
    if (now && !later && otherLater && !(otherNow && /^yes\b/i.test(one.value) && /^no\b/i.test(other.value))) return false;
    // "Later" alone against "now or later": only Yes later and No to both clash.
    if (!now && later && otherNow && otherLater && !(/^yes\b/i.test(one.value) && /^no\b/i.test(other.value))) return false;
  }
  return true;
}

export function buildAnswerAuditorUserText(input: AuditInput): string {
  return JSON.stringify(input);
}

export const answerAuditorSchema = {
  type: "object", additionalProperties: false, required: ["flags"],
  properties: { flags: { type: "array", maxItems: 20, items: { type: "object", additionalProperties: false,
    required: ["answerId", "code", "againstId", "confidence"],
    properties: { answerId: { type: "string" }, code: { type: "string", enum: [...AUDIT_CODES] },
      againstId: { type: ["string", "null"] }, confidence: { type: "number", minimum: 0, maximum: 1 } } } } },
};

export function parseAnswerAuditor(raw: string): AuditOutput | { error: string } {
  try {
    const value = JSON.parse(raw) as { flags?: unknown };
    if (value && Object.keys(value).length === 1 && Array.isArray(value.flags) && value.flags.length <= 20 &&
        value.flags.every((flag: any) => flag && Object.keys(flag).length === 4 && typeof flag.answerId === "string" &&
          AUDIT_CODES.includes(flag.code) && (flag.againstId === null || typeof flag.againstId === "string") &&
          typeof flag.confidence === "number" && flag.confidence >= 0 && flag.confidence <= 1)) return value as AuditOutput;
  } catch { /* A malformed reply flags nothing. */ }
  return { error: "invalid_audit_flags" };
}

/** Two answers that contradict each other are one finding, whichever is named first. */
export function auditFlagKey(flag: Pick<AuditFlag, "answerId" | "code" | "againstId">): string {
  return flag.code === "contradicts_answer" ? `${flag.code}:${[flag.answerId, flag.againstId].sort().join(":")}`
    : `${flag.code}:${flag.answerId}`;
}

export function guardAnswerAuditor(output: AuditOutput, input: AuditInput): AuditOutput | { reject: string } {
  const answers = new Map(input.answers.map(answer => [answer.id, answer]));
  const resume = new Set(input.resumeFacts.map(fact => fact.id));
  for (const flag of output.flags) {
    if (!answers.has(flag.answerId)) return { reject: "unknown_answer_id" };
    if (flag.againstId !== null && !(flag.code === "unsupported_by_resume" ? resume.has(flag.againstId) : answers.has(flag.againstId)))
      return { reject: "unknown_cited_id" };
  }
  const seen = new Set<string>();
  return { flags: output.flags.filter(flag => {
    if (flag.confidence < 0.8) return false;
    if (flag.code === "contradicts_answer") {
      if (flag.againstId === null || flag.againstId === flag.answerId) return false;
      const answer = answers.get(flag.answerId)!, against = answers.get(flag.againstId)!;
      if ((isOwnStatementQuestion(answer.question) || isOwnStatementQuestion(against.question)) && !sameStatement(answer, against)) return false;
    } else if (isOwnStatementQuestion(answers.get(flag.answerId)!.question)) return false;
    if (flag.code === "wrong_company" && asksAboutOneEmployer(answers.get(flag.answerId)!.question)) return false;
    const key = auditFlagKey(flag);
    return !seen.has(key) && !!seen.add(key);
  }) };
}
