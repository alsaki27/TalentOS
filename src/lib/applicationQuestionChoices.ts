import { applicationQuestionKey, normalizeApplicationQuestion } from "./candidateApplicationFacts";

export interface ReportedQuestionChoices {
  question: string;
  choices: string[];
  ambiguousChoices?: string[];
}

const maxChoices = 20;
const prohibited = /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;

function validChoice(value: unknown): value is string {
  return typeof value === "string" && value.length <= 200 && value.trim() !== "" && !prohibited.test(value);
}

export function parseReportedQuestionChoices(raw: unknown, questions: readonly string[]): ReportedQuestionChoices[] | null {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > questions.length || raw.length > 50) return null;
  const result: ReportedQuestionChoices[] = [];
  const allowedQuestions = new Set(questions);
  const seenKeys = new Set<string>();
  for (const value of raw) {
    if (!value || typeof value !== "object" || Array.isArray(value) ||
        Object.keys(value).some(key => !["question", "choices", "ambiguousChoices"].includes(key))) return null;
    const { question, choices, ambiguousChoices } = value as Record<string, unknown>;
    if (typeof question !== "string" || !allowedQuestions.delete(question) || prohibited.test(question) ||
        !Array.isArray(choices) || choices.length === 0 || choices.length > maxChoices ||
        !choices.every(validChoice)) return null;
    const questionKey = applicationQuestionKey(question);
    if (seenKeys.has(questionKey)) return null;
    seenKeys.add(questionKey);
    const labels = choices.map(choice => choice.trim());
    if (new Set(labels.map(normalizeApplicationQuestion)).size !== labels.length) return null;
    if (ambiguousChoices !== undefined && (!Array.isArray(ambiguousChoices) || ambiguousChoices.length > labels.length ||
        !ambiguousChoices.every(validChoice) || new Set(ambiguousChoices).size !== ambiguousChoices.length ||
        ambiguousChoices.some(label => !labels.includes(label)))) return null;
    result.push({ question, choices: labels, ...(ambiguousChoices?.length ? { ambiguousChoices } : {}) });
  }
  return result;
}

export function exactReportedOption(report: ReportedQuestionChoices, value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const key = normalizeApplicationQuestion(value);
  const choice = report.choices.find(option => normalizeApplicationQuestion(option) === key);
  if (choice && !report.ambiguousChoices?.includes(choice)) return choice;
}
