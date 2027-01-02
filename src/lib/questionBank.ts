import { applicationQuestionKey } from "./candidateApplicationFacts";

export type BankQuestion = { id: string; question: string; choices: string[]; sort: string; forms: number };

const selfIdentification = /\b(?:eeoc?|ofccp|veterans?|disabilit(?:y|ies)|disabled|gender|sex|sexual|ethnicity|ethnic|race|racial|hispanic|latin[oax]|pronouns?|transgender|lgbtq?i?a?|self[- ]?identif\w*|age (?:group|range)|religion)\b/i;
const sensitive = /\b(?:social security|ssn|password|passport (?:number|no)|bank account|routing number|driver'?s licen[cs]e (?:number|no)|date of birth|birth ?date)\b/i;
const reference = /\breferences?\b/i;
const history = /^(?:school|company|position|title|job title|degree|area of study|major|responsibilities|skills|gpa|start|end date|from|to\b|did you graduate|reason for leaving)/i;
const consent = /\b(?:consent|acknowledg\w*|agree|certify|attest|permission|privacy)\b/i;

// An answer saved here applies to every job for the candidate, so anything that
// depends on one employer, one text box or one past job is not offered.
export function bankQuestionSort(question: string, censusSort: string): string {
  if (censusSort === "self-identification" || selfIdentification.test(question)) return "self-identification";
  if (sensitive.test(question)) return "sensitive";
  if (censusSort !== "general" && censusSort !== "job experience") return censusSort;
  if (reference.test(question)) return "reference";
  if (history.test(question)) return "history";
  if (consent.test(question)) return "consent";
  // Lower-case "us" only: "the US" is the country.
  if (/\b(?:us|our)\b/.test(question) || /\b(?:this (?:company|position|role|job|posting|opportunity)|here)\b/i.test(question))
    return "about the employer";
  return censusSort;
}

export const isAnswerableSort = (sort: string) => sort === "general" || sort === "job experience";

/** Bank questions with no saved answer, most asked first. */
export function unansweredBankQuestions(rows: readonly BankQuestion[], answeredQuestions: readonly string[]) {
  const answered = new Set(answeredQuestions.map(applicationQuestionKey));
  const open: BankQuestion[] = [];
  const selfIdentify: BankQuestion[] = [];
  for (const row of [...rows].sort((a, b) => b.forms - a.forms || a.question.localeCompare(b.question))) {
    const key = applicationQuestionKey(row.question);
    if (answered.has(key)) continue;
    const sort = bankQuestionSort(row.question, row.sort);
    // No choices travel with a self-identification question, so none can be suggested.
    if (sort === "self-identification") selfIdentify.push({ ...row, sort, choices: [] });
    else if (isAnswerableSort(sort)) open.push({ ...row, sort });
    else continue;
    answered.add(key);
  }
  return { open, selfIdentify };
}
