import type { AgentGuardResult, AgentParseResult } from "./runAiApplyAgent";

export interface FactRequestQuestion {
  questionKey: string;
  displayQuestion: string;
  options?: string[];
}

export interface FactRequestInput {
  candidateFirstName: string;
  agencySenderName: string;
  questions: FactRequestQuestion[];
}

export interface FactRequestOutput {
  subject: string;
  bodyText: string;
  questions: FactRequestQuestion[];
}

/** Authentication, identity, and financial secrets must never be requested over candidate email. */
export function isSensitiveFactRequestQuestion(question: string): boolean {
  return /\b(?:password|passcode|one[- ]time code|verification code|security code|otp|mfa|authenticator|social security|\bssn\b|credit card|routing number|bank account|access token|api key|secret)\b/i.test(question);
}

export const FACT_REQUEST_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["subject", "bodyText", "questions"],
  properties: {
    subject: { type: "string", minLength: 1, maxLength: 180 },
    bodyText: { type: "string", minLength: 1, maxLength: 1200 },
    questions: {
      type: "array", minItems: 1, maxItems: 10,
      items: {
        type: "object", additionalProperties: false,
        required: ["questionKey", "displayQuestion"],
        properties: {
          questionKey: { type: "string", minLength: 1, maxLength: 120 },
          displayQuestion: { type: "string", minLength: 1, maxLength: 500 },
          options: { type: "array", maxItems: 20, items: { type: "string", minLength: 1, maxLength: 240 } },
        },
      },
    },
  },
};

export function parseFactRequestDraft(raw: string): AgentParseResult<FactRequestOutput> {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return { error: "invalid_json" }; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "invalid_shape" };
  const result = value as Record<string, unknown>;
  if (Object.keys(result).some((key) => !["subject", "bodyText", "questions"].includes(key)) ||
      typeof result.subject !== "string" || !result.subject.trim() || result.subject.length > 180 ||
      typeof result.bodyText !== "string" || !result.bodyText.trim() || result.bodyText.length > 1200 ||
      !Array.isArray(result.questions) || result.questions.length < 1 || result.questions.length > 10) {
    return { error: "invalid_shape" };
  }
  const questions: FactRequestQuestion[] = [];
  for (const rawQuestion of result.questions) {
    if (!rawQuestion || typeof rawQuestion !== "object" || Array.isArray(rawQuestion)) return { error: "invalid_question" };
    const question = rawQuestion as Record<string, unknown>;
    if (Object.keys(question).some((key) => !["questionKey", "displayQuestion", "options"].includes(key)) ||
        typeof question.questionKey !== "string" || !question.questionKey.trim() || question.questionKey.length > 120 ||
        typeof question.displayQuestion !== "string" || !question.displayQuestion.trim() || question.displayQuestion.length > 500 ||
        (question.options !== undefined && (!Array.isArray(question.options) || question.options.length > 20 ||
          !question.options.every((option) => typeof option === "string" && option.trim() && option.length <= 240)))) {
      return { error: "invalid_question" };
    }
    questions.push({ questionKey: question.questionKey, displayQuestion: question.displayQuestion,
      ...(Array.isArray(question.options) ? { options: question.options as string[] } : {}) });
  }
  return { subject: result.subject, bodyText: result.bodyText, questions };
}

export function guardFactRequestDraft(output: FactRequestOutput, input: FactRequestInput): AgentGuardResult<FactRequestOutput> {
  if (!input || !Array.isArray(input.questions) || input.questions.length < 1 || input.questions.length > 10) {
    return { reject: "invalid_input" };
  }
  if (input.questions.some((question) => isSensitiveFactRequestQuestion(question.displayQuestion))) {
    return { reject: "sensitive_question_not_emailed" };
  }
  if (output.bodyText.length > 1200) return { reject: "message_too_long" };
  if (/https?:\/\/|www\./i.test(output.subject + "\n" + output.bodyText)) return { reject: "link_not_allowed" };
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(output.subject + "\n" + output.bodyText) ||
      /\b(?:\+?\d[\d ().-]{7,}\d)\b/.test(output.subject + "\n" + output.bodyText)) {
    return { reject: "contact_data_not_allowed" };
  }
  if (isSensitiveFactRequestQuestion(output.bodyText)) return { reject: "sensitive_content_not_emailed" };
  if (output.subject.toLowerCase() !== "a few quick application questions") return { reject: "subject_not_approved" };
  const expected = new Map(input.questions.map((question) => [question.questionKey, question]));
  const seen = new Set<string>();
  for (const question of output.questions) {
    const original = expected.get(question.questionKey);
    if (!original || seen.has(question.questionKey) || question.displayQuestion !== original.displayQuestion ||
        !sameOptions(question.options, original.options)) return { reject: "question_set_mismatch" };
    seen.add(question.questionKey);
    if (!output.bodyText.includes(original.displayQuestion)) return { reject: "question_text_missing" };
    for (const option of original.options ?? []) {
      if (!output.bodyText.includes(option)) return { reject: "option_list_missing" };
    }
  }
  if (seen.size !== expected.size) return { reject: "question_set_mismatch" };
  if (normalizeMessage(output.bodyText) !== normalizeMessage(expectedFactRequestBody(input))) return { reject: "unsupported_message_text" };
  return output;
}

export function buildFactRequestSystemPrompt(): string {
  return "Format a brief plain-text message using exactly the supplied greeting, question wording, option lists, and sign-off. Do not add any other sentence or candidate data. Use the subject 'A few quick application questions'. Return strict JSON only.";
}

export function expectedFactRequestBody(input: FactRequestInput): string {
  const blocks = input.questions.map((question) => [
    question.displayQuestion,
    ...(question.options?.length ? [`Options: ${question.options.join(" / ")}`] : []),
  ].join("\n"));
  return `Hi ${input.candidateFirstName},\n\nCould you please answer these application questions?\n\n${blocks.join("\n\n")}\n\nThanks,\n${input.agencySenderName}`;
}

function normalizeMessage(value: string): string {
  return value.replace(/\r\n/g, "\n").trim();
}

export function buildFactRequestUserText(input: FactRequestInput): string {
  return JSON.stringify({
    candidateFirstName: input.candidateFirstName.slice(0, 80),
    agencySenderName: input.agencySenderName.slice(0, 100),
    questions: input.questions.slice(0, 10).map((question) => ({
      questionKey: question.questionKey.slice(0, 120),
      displayQuestion: question.displayQuestion.slice(0, 500),
      ...(question.options ? { options: question.options.slice(0, 20).map((option) => option.slice(0, 240)) } : {}),
    })),
  });
}

function sameOptions(actual?: string[], expected?: string[]): boolean {
  if (actual === undefined && expected === undefined) return true;
  return Array.isArray(actual) && Array.isArray(expected) && actual.length === expected.length &&
    actual.every((option, index) => option === expected[index]);
}
