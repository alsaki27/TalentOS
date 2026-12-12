import type { AgentGuardResult, AgentParseResult } from "./runAiApplyAgent";

export interface ReviewField {
  label: string;
  displayedValue: string;
}

export interface ReviewCheckerInput {
  reviewPage: { fields: ReviewField[] };
  approvedPacket: {
    jobTitle: string;
    company: string;
    pinnedPdfFilename: string;
    pinnedPdfHashVerified: boolean;
    approvedFacts: Array<{ factId: string; question: string; value: string }>;
  };
}

export type ReviewCheckStatus = "ok" | "mismatch" | "missing" | "unusual";
export interface ReviewCheck {
  itemKey: string;
  displayedLabel: string | null;
  status: ReviewCheckStatus;
  note: string;
}
export interface ReviewCheckerOutput {
  checks: ReviewCheck[];
  overall: "ready" | "check_first";
}

export const REVIEW_CHECKER_RESPONSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["checks", "overall"],
  properties: {
    checks: {
      type: "array",
      maxItems: 80,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["itemKey", "displayedLabel", "status", "note"],
        properties: {
          itemKey: { type: "string", minLength: 1, maxLength: 120 },
          displayedLabel: { type: ["string", "null"], maxLength: 240 },
          status: { type: "string", enum: ["ok", "mismatch", "missing", "unusual"] },
          note: { type: "string", maxLength: 300 },
        },
      },
    },
    overall: { type: "string", enum: ["ready", "check_first"] },
  },
} as const;

const BASE_ITEMS = ["job_title", "company", "pinned_resume"] as const;

export function parseReviewCheckerOutput(raw: string): AgentParseResult<ReviewCheckerOutput> {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return { error: "invalid_json" }; }
  if (!isRecord(value) || !hasExactKeys(value, ["checks", "overall"]) ||
      !Array.isArray(value.checks) || value.checks.length > 80 ||
      !["ready", "check_first"].includes(String(value.overall))) return { error: "invalid_shape" };
  const checks: ReviewCheck[] = [];
  for (const rawCheck of value.checks) {
    if (!isRecord(rawCheck) || !hasExactKeys(rawCheck, ["itemKey", "displayedLabel", "status", "note"]) ||
        typeof rawCheck.itemKey !== "string" || !rawCheck.itemKey || rawCheck.itemKey.length > 120 ||
        !(rawCheck.displayedLabel === null || (typeof rawCheck.displayedLabel === "string" && rawCheck.displayedLabel.length <= 240)) ||
        !["ok", "mismatch", "missing", "unusual"].includes(String(rawCheck.status)) ||
        typeof rawCheck.note !== "string" || rawCheck.note.length > 300) return { error: "invalid_check" };
    checks.push({
      itemKey: rawCheck.itemKey,
      displayedLabel: rawCheck.displayedLabel as string | null,
      status: rawCheck.status as ReviewCheckStatus,
      note: rawCheck.note,
    });
  }
  return { checks, overall: value.overall as ReviewCheckerOutput["overall"] };
}

/** Compute statuses from the pinned packet; model-reported ok/mismatch/missing never override equality. */
export function guardReviewChecker(
  output: ReviewCheckerOutput,
  input: ReviewCheckerInput,
): AgentGuardResult<ReviewCheckerOutput> {
  const expected = expectedItems(input);
  if (!expected) return { reject: "invalid_review_input" };
  if (output.checks.length > 80 || input.reviewPage.fields.length > 160) return { reject: "input_limit" };

  const supplied = new Map<string, ReviewCheck>();
  for (const check of output.checks) {
    if (!expected.has(check.itemKey)) return { reject: "unknown_review_item" };
    if (supplied.has(check.itemKey)) return { reject: "duplicate_review_item" };
    if (check.displayedLabel !== null && !input.reviewPage.fields.some((field) => normalizeLabel(field.label) === normalizeLabel(check.displayedLabel!))) {
      return { reject: "unknown_displayed_label" };
    }
    supplied.set(check.itemKey, check);
  }

  const safeFields = input.reviewPage.fields.map((field) => ({
    label: sanitizeText(field.label),
    displayedValue: field.displayedValue,
  }));
  const checks: ReviewCheck[] = [];
  for (const [itemKey, item] of expected) {
    const proposed = supplied.get(itemKey);
    const matchingFields = proposed?.displayedLabel === null || !proposed
      ? []
      : safeFields.filter((field) => normalizeLabel(field.label) === normalizeLabel(proposed.displayedLabel!));
    let status: ReviewCheckStatus;
    let note: string;

    if (itemKey === "pinned_resume" && !input.approvedPacket.pinnedPdfHashVerified) {
      status = "mismatch";
      note = "The pinned PDF hash could not be verified against the approved packet.";
    } else if (matchingFields.length > 1) {
      status = "unusual";
      note = "The Review page has multiple fields with this label; confirm the correct field before proceeding.";
    } else if (matchingFields.length === 0) {
      status = "missing";
      note = "The expected item is missing or ambiguous on the Review page.";
    } else if (normalizeValue(matchingFields[0].displayedValue) !== normalizeValue(item.value)) {
      status = "mismatch";
      note = "The displayed value does not match the approved packet.";
    } else if (proposed?.status === "unusual") {
      status = "unusual";
      note = safeUnusualNote(proposed.note, item.value, matchingFields[0].displayedValue);
    } else {
      status = "ok";
      note = "The displayed value matches the approved packet.";
    }

    checks.push({
      itemKey,
      displayedLabel: matchingFields.length === 1 ? sanitizeText(matchingFields[0].label) : null,
      status,
      note,
    });
  }

  const overall = checks.every((check) => check.status === "ok") ? "ready" : "check_first";
  return { checks, overall };
}

export function buildReviewCheckerSystemPrompt(): string {
  return [
    "Review a redacted final application Review page against the approved packet.",
    "Return one strict JSON check for each supplied itemKey and choose displayedLabel only from the displayed fields.",
    "Do not copy or quote displayed values, names, email addresses, phone numbers, URLs, or approved fact values into notes.",
    "Use unusual only for odd formatting or a likely field mapping issue when the visible value otherwise appears to match.",
    "Never instruct anyone to submit or apply. This is a checklist only.",
  ].join(" ");
}

export function buildReviewCheckerUserText(input: ReviewCheckerInput): string {
  return JSON.stringify({
    reviewPage: {
      fields: input.reviewPage.fields.slice(0, 160).map((field) => ({
        label: sanitizeText(field.label), displayedValue: sanitizeText(field.displayedValue),
      })),
    },
    approvedPacket: {
      jobTitle: sanitizeText(input.approvedPacket.jobTitle),
      company: sanitizeText(input.approvedPacket.company),
      pinnedPdfFilename: sanitizeText(input.approvedPacket.pinnedPdfFilename),
      pinnedPdfHashVerified: input.approvedPacket.pinnedPdfHashVerified,
      approvedFacts: input.approvedPacket.approvedFacts.slice(0, 70).map((fact) => ({
        factId: fact.factId,
        question: sanitizeText(fact.question),
        value: sanitizeText(fact.value),
      })),
    },
  });
}

function expectedItems(input: ReviewCheckerInput): Map<string, { value: string }> | null {
  if (!input || !input.reviewPage || !Array.isArray(input.reviewPage.fields) ||
      !input.approvedPacket || !Array.isArray(input.approvedPacket.approvedFacts) ||
      input.approvedPacket.approvedFacts.length > 70 || input.reviewPage.fields.length > 160 ||
      typeof input.approvedPacket.jobTitle !== "string" || !input.approvedPacket.jobTitle.trim() || input.approvedPacket.jobTitle.length > 500 ||
      typeof input.approvedPacket.company !== "string" || !input.approvedPacket.company.trim() || input.approvedPacket.company.length > 500 ||
      typeof input.approvedPacket.pinnedPdfFilename !== "string" || !input.approvedPacket.pinnedPdfFilename.trim() || input.approvedPacket.pinnedPdfFilename.length > 255 ||
      typeof input.approvedPacket.pinnedPdfHashVerified !== "boolean" ||
      input.reviewPage.fields.some((field) => !field || typeof field.label !== "string" || field.label.length > 240 ||
        typeof field.displayedValue !== "string" || field.displayedValue.length > 1200)) return null;
  const result = new Map<string, { value: string }>([
    ["job_title", { value: input.approvedPacket.jobTitle }],
    ["company", { value: input.approvedPacket.company }],
    ["pinned_resume", { value: input.approvedPacket.pinnedPdfFilename }],
  ]);
  for (const fact of input.approvedPacket.approvedFacts) {
    if (!fact || typeof fact.factId !== "string" || !fact.factId || fact.factId.length > 80 ||
        typeof fact.question !== "string" || fact.question.length > 400 || typeof fact.value !== "string" || fact.value.length > 1200) return null;
    const key = `fact:${fact.factId}`;
    if (result.has(key)) return null;
    result.set(key, { value: fact.value });
  }
  return result;
}

function normalizeLabel(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function normalizeValue(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function sanitizeText(value: string): string {
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted email]")
    .replace(/https?:\/\/\S+/gi, "[redacted URL]")
    .replace(/\b(?:\+?\d[\d ().-]{7,}\d)\b/g, "[redacted number]")
    .slice(0, 1200);
}

function safeUnusualNote(note: string, expectedValue: string, displayedValue: string): string {
  if (typeof note !== "string" || note.length > 300) return "Confirm the formatting or field mapping on the Review page.";
  const normalizedNote = note.toLowerCase();
  if ((expectedValue.trim() && normalizedNote.includes(expectedValue.trim().toLowerCase())) ||
      (displayedValue.trim() && normalizedNote.includes(displayedValue.trim().toLowerCase()))) {
    return "Confirm the formatting or field mapping on the Review page.";
  }
  return sanitizeText(note) || "Confirm the formatting or field mapping on the Review page.";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).sort().join(",") === [...keys].sort().join(",");
}
