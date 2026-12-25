export type PostingScreenReasonCode =
  | "posting_closed"
  | "references_required"
  | "sponsorship_conflict"
  | "location_conflict"
  | "clearance_required"
  | "student_only"
  | "license_required"
  | "duplicate_recent_application"
  | "other";

export type PostingScreenFactKind = "work_authorization" | "sponsorship" | "location" | "relocation" | "clearance" | "license" | "education";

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
  "clearance_required", "student_only", "license_required", "duplicate_recent_application", "other",
]);
const FACT_KINDS = new Set<PostingScreenFactKind>(["work_authorization", "sponsorship", "location", "relocation", "clearance", "license", "education"]);
const FACT_FOR: Partial<Record<PostingScreenReasonCode, PostingScreenFactKind[]>> = {
  sponsorship_conflict: ["sponsorship"], location_conflict: ["location", "relocation"], clearance_required: ["clearance"],
  license_required: ["license"], student_only: ["education"],
};

// What the quoted sentence itself has to say before a hold can stand.
const QUOTED: Partial<Record<PostingScreenReasonCode, RegExp>> = {
  posting_closed: /\b(?:no longer (?:accepting|available|open)|(?:stopped|ceased) (?:accepting|taking|receiving) (?:applications|candidates)|(?:position|role|posting|job|requisition|opening|vacancy|listing|recruitment window|application window) (?:(?:has been|have been|has|is|was) )?(?:now )?(?:filled|closed|archived|withdrawn|expired|ended)|applications? (?:are|is|have) (?:now )?closed|applications? for [^.;]{0,60}?\b(?:ended|closed))\b/i,
  references_required: /\breferences?\b|\bcontact (?:details|information) for [^.;]{0,40}?\b(?:supervisors?|managers?)\b/i,
  sponsorship_conflict: /\b(?:sponsor|sponsorship|visa|citizens?|citizenship|green card|permanent (?:residents?|work authori[sz]ation)|opt|cpt|h-?1b)\b/i,
  clearance_required: /\b(?:clearance|public trust)\b/i,
  student_only: /\b(?:currently|must be|actively)\b.*\b(?:enrolled|pursuing|student|studying)\b/i,
  license_required: /\b(?:licen[sc]ed?|licensure|certifi(?:ed|cation))\b/i,
};
const optional = /\b(?:prefer(?:red|ably)?|nice to have|a plus|bonus|desired|ideally|not required|optional)\b/i;
// "Open until the position is filled" describes a posting that is still open.
// So does a closing date still to come, another opening that is open, or a job duty about closed listings.
const stillOpen = /\b(?:until|once|when|after|if|unless|before)\b[^.;]*\b(?:filled|closed|ended|expired|withdrawn)\b|\bwill be (?:filled|closed|archived|withdrawn)\b|\b(?:is|are|remains?) (?:still |now )?open\b|\b(?:each|every)\b/i;
const yes = (value: string) => /^\s*(?:yes|true)\b/i.test(value);
const no = (value: string) => /^\s*(?:no|none|false|not)\b/i.test(value);

/** A model reason only counts when the quote says it and an approved answer conflicts with it. */
function supported(reason: PostingScreenReason, input: PostingScreenerInput): boolean {
  const pattern = QUOTED[reason.code];
  if (pattern && !pattern.test(reason.quote)) return false;
  if (optional.test(reason.quote)) return false;
  const fact = input.approvedFacts.find(item => item.id === reason.factId && FACT_FOR[reason.code]?.includes(item.kind));
  switch (reason.code) {
    case "posting_closed": return !stillOpen.test(reason.quote);
    case "references_required": return true;
    // Someone who answered that they need no sponsorship is never held for it.
    case "sponsorship_conflict": return !!fact && yes(fact.value);
    case "clearance_required": case "license_required": return !!fact && no(fact.value);
    case "location_conflict": case "student_only": return !!fact;
    // The input holds no other applications, and "other" names no conflict.
    default: return false;
  }
}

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
    if (!supported({ ...reason, quote }, input)) continue;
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
    "A hold must include a short exact quote from the posting and the factId of the approved answer it conflicts with.",
    "Codes: sponsorship_conflict (the posting refuses sponsorship and the candidate needs it), location_conflict, clearance_required, license_required, student_only (only current students may apply), posting_closed, references_required.",
    "Hold only for a firm requirement. Preferred, desired and nice-to-have items never hold. A posting that offers sponsorship is not a conflict.",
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
