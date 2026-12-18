export type PostingScreenReasonCode =
  | "posting_closed"
  | "references_required"
  | "sponsorship_conflict"
  | "location_conflict"
  | "clearance_required"
  | "duplicate_recent_application"
  | "other";

export type PostingScreenFactKind = "work_authorization" | "sponsorship" | "location" | "relocation" | "clearance";

export interface PostingScreenerInput {
  /** Pinned database/deep-fetch snapshot. This agent never fetches the web. */
  postingText: string;
  job: { title: string; company: string; location: string | null };
  approvedFacts: Array<{ id: string; kind: PostingScreenFactKind; question: string; value: string }>;
  referencesRequired: boolean;
  recentSameCompanyApplications: Array<{ title: string; appliedAt: string }>;
}

export interface PostingScreenReason {
  code: PostingScreenReasonCode;
  quote: string;
  factId?: string;
}

export interface PostingScreenerOutput {
  verdict: "pass" | "hold";
  reasons: PostingScreenReason[];
  confidence: number;
  /** Added by the deterministic guard when a model hold had no verifiable quote. */
  unverifiedHold?: boolean;
}

const REASON_CODES = new Set<PostingScreenReasonCode>([
  "posting_closed", "references_required", "sponsorship_conflict", "location_conflict",
  "clearance_required", "duplicate_recent_application", "other",
]);
const FACT_KINDS = new Set<PostingScreenFactKind>(["work_authorization", "sponsorship", "location", "relocation", "clearance"]);

export const postingScreenerResponseSchema = {
  type: "object",
  additionalProperties: false,
  required: ["verdict", "reasons", "confidence"],
  properties: {
    verdict: { type: "string", enum: ["pass", "hold"] },
    reasons: {
      type: "array", maxItems: 12,
      items: {
        type: "object", additionalProperties: false,
        required: ["code", "quote"],
        properties: {
          code: { type: "string", enum: [...REASON_CODES] },
          quote: { type: "string", minLength: 1, maxLength: 600 },
          factId: { type: "string", maxLength: 120 },
        },
      },
    },
    confidence: { type: "number", minimum: 0, maximum: 1 },
  },
} as const;

export function parsePostingScreen(raw: string): { error: string } | PostingScreenerOutput {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "invalid_output" };
    const output = value as Record<string, unknown>;
    if (Object.keys(output).some((key) => !["verdict", "reasons", "confidence"].includes(key)) ||
        (output.verdict !== "pass" && output.verdict !== "hold") || !Array.isArray(output.reasons) || output.reasons.length > 12 ||
        typeof output.confidence !== "number" || !Number.isFinite(output.confidence) || output.confidence < 0 || output.confidence > 1) {
      return { error: "invalid_output" };
    }
    const reasons: PostingScreenReason[] = [];
    for (const item of output.reasons) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return { error: "invalid_reason" };
      const reason = item as Record<string, unknown>;
      if (Object.keys(reason).some((key) => !["code", "quote", "factId"].includes(key)) ||
          typeof reason.code !== "string" || !REASON_CODES.has(reason.code as PostingScreenReasonCode) ||
          typeof reason.quote !== "string" || !reason.quote.trim() || reason.quote.length > 600 ||
          (reason.factId !== undefined && (typeof reason.factId !== "string" || reason.factId.length > 120))) {
        return { error: "invalid_reason" };
      }
      reasons.push({ code: reason.code as PostingScreenReasonCode, quote: reason.quote, ...(typeof reason.factId === "string" ? { factId: reason.factId } : {}) });
    }
    return { verdict: output.verdict, reasons, confidence: output.confidence };
  } catch {
    return { error: "invalid_json" };
  }
}

/** Every hold must be grounded in the pinned posting and supplied fact IDs. */
export function guardPostingScreen(output: PostingScreenerOutput, input: PostingScreenerInput): PostingScreenerOutput | { reject: string } {
  if (output.verdict === "pass" && output.reasons.length > 0) return { reject: "pass_contains_hold_reasons" };
  const validFactIds = new Set(input.approvedFacts.filter((fact) => FACT_KINDS.has(fact.kind)).map((fact) => fact.id));
  const posting = normalizeQuoteText(safePostingText(input.postingText));
  const checked: PostingScreenReason[] = [];
  let hadInvalidQuote = false;

  for (const reason of output.reasons) {
    if (!REASON_CODES.has(reason.code)) return { reject: "unknown_reason_code" };
    if (reason.factId && !validFactIds.has(reason.factId)) return { reject: "unknown_fact_id" };
    const quote = normalizeQuoteText(reason.quote);
    if (!quote || !posting.includes(quote)) {
      hadInvalidQuote = true;
      continue;
    }
    checked.push({ ...reason, quote });
  }

  if (output.verdict === "hold" && (checked.length === 0 || hadInvalidQuote)) {
    return { verdict: "pass", reasons: [], confidence: 0, unverifiedHold: true };
  }
  if (hadInvalidQuote) return { reject: "unsupported_quote" };
  return { verdict: output.verdict, reasons: checked, confidence: output.confidence };
}

export function buildPostingScreenerSystemPrompt(): string {
  return [
    "Review the supplied pinned job posting against the supplied approved candidate constraints.",
    "Use only the provided posting text and facts. Do not browse, infer missing facts, or invent evidence.",
    "A hold must include a short exact quote from the posting. Include factId only when that ID was supplied.",
    "If evidence is uncertain, return pass with no reasons. This screen never submits or skips any existing check.",
    "Return only the required JSON object.",
  ].join(" ");
}

export function buildPostingScreenerUserText(input: PostingScreenerInput): string {
  return JSON.stringify({
    postingText: safePostingText(input.postingText),
    job: {
      title: input.job.title.slice(0, 240),
      company: input.job.company.slice(0, 240),
      location: input.job.location?.slice(0, 240) ?? null,
    },
    approvedFacts: input.approvedFacts.filter((fact) => FACT_KINDS.has(fact.kind)).slice(0, 50).map((fact) => ({
      id: fact.id.slice(0, 120), kind: fact.kind, question: fact.question.slice(0, 300), value: fact.value.slice(0, 500),
    })),
    referencesRequired: input.referencesRequired,
    recentSameCompanyApplications: input.recentSameCompanyApplications.slice(0, 20).map((application) => ({
      title: application.title.slice(0, 240), appliedAt: application.appliedAt.slice(0, 40),
    })),
  });
}

function safePostingText(value: string): string {
  return value.replace(/https?:\/\/[^\s]+/gi, "[link omitted]").slice(0, 16000);
}

function normalizeQuoteText(value: string): string {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim();
}
