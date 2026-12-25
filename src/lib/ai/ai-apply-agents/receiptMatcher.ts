import { runAiApplyAgent, type AgentGuardResult, type AgentParseResult, type RunAiApplyAgentResult } from "./runAiApplyAgent";

export type ReceiptEvidenceField = "company" | "job_title" | "portal";

export interface ReceiptMatcherApplication {
  applicationId: string;
  company: string;
  jobTitle: string;
  portalOrigin: string;
  reviewReachedAt: string;
  applyClickedAt: string | null;
  /** Server-derived employer/ATS sender allowlist; never supplied by the email body. */
  approvedSenderDomains?: string[];
}

export interface ReceiptMatcherInput {
  senderDomain: string;
  subject: string;
  bodyText: string;
  receivedAt: string;
  applications: ReceiptMatcherApplication[];
}

export interface ReceiptMatcherOutput {
  applicationId: string | null;
  confidence: number;
  evidence: Array<{ quote: string; field: ReceiptEvidenceField }>;
}

export const RECEIPT_MATCHER_SYSTEM = [
      "Match a redacted application confirmation email to one supplied open AI Apply application, or return null.",
      "Use only application IDs and evidence quotes copied exactly from the subject or body.",
      "A valid match needs company plus job title, or company plus portal domain. If two applications share a company, use the role or portal to distinguish them.",
      "Never infer application status, never claim the candidate submitted if the evidence is ambiguous, and return no URL or personal contact details.",
    ].join(" ");

export const receiptMatcherResponseSchema = {
  type: "object", additionalProperties: false,
  required: ["applicationId", "confidence", "evidence"],
  properties: {
    applicationId: { type: ["string", "null"], maxLength: 80 },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    evidence: {
      type: "array", maxItems: 4,
      items: {
        type: "object", additionalProperties: false,
        required: ["quote", "field"],
        properties: {
          quote: { type: "string", minLength: 2, maxLength: 200 },
          field: { type: "string", enum: ["company", "job_title", "portal"] },
        },
      },
    },
  },
} as const;

export function parseReceiptMatch(raw: string): AgentParseResult<ReceiptMatcherOutput> {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return { error: "invalid_json" }; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { error: "invalid_shape" };
  const value = parsed as Record<string, unknown>;
  if (Object.keys(value).some((key) => !["applicationId", "confidence", "evidence"].includes(key)) ||
      !["applicationId", "confidence", "evidence"].every((key) => key in value) ||
      !(value.applicationId === null || (typeof value.applicationId === "string" && value.applicationId.length <= 80)) ||
      typeof value.confidence !== "number" || !Number.isFinite(value.confidence) || value.confidence < 0 || value.confidence > 1 ||
      !Array.isArray(value.evidence) || value.evidence.length > 4) return { error: "invalid_shape" };
  const evidence: ReceiptMatcherOutput["evidence"] = [];
  for (const rawEvidence of value.evidence) {
    if (!rawEvidence || typeof rawEvidence !== "object" || Array.isArray(rawEvidence)) return { error: "invalid_evidence" };
    const item = rawEvidence as Record<string, unknown>;
    if (Object.keys(item).some((key) => !["quote", "field"].includes(key)) ||
        typeof item.quote !== "string" || item.quote.trim().length < 2 || item.quote.length > 200 ||
        !["company", "job_title", "portal"].includes(String(item.field)) ||
        /https?:\/\/|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(item.quote)) return { error: "invalid_evidence" };
    evidence.push({ quote: item.quote.trim(), field: item.field as ReceiptEvidenceField });
  }
  return { applicationId: value.applicationId as string | null, confidence: value.confidence, evidence };
}

export function buildReceiptMatcherInput(input: ReceiptMatcherInput): ReceiptMatcherInput {
  return {
    senderDomain: sanitizeDomain(input.senderDomain),
    subject: redactText(input.subject).slice(0, 300),
    bodyText: redactText(input.bodyText).slice(0, 1500),
    receivedAt: input.receivedAt,
    applications: input.applications.slice(0, 5).map((app) => ({
      applicationId: app.applicationId.slice(0, 80),
      company: redactText(app.company).slice(0, 200),
      jobTitle: redactText(app.jobTitle).slice(0, 200),
      portalOrigin: sanitizeOrigin(app.portalOrigin),
      reviewReachedAt: app.reviewReachedAt,
      applyClickedAt: app.applyClickedAt,
      ...(app.approvedSenderDomains ? { approvedSenderDomains: app.approvedSenderDomains.slice(0, 20).map(sanitizeDomain) } : {}),
    })),
  };
}

export function guardReceiptMatch(
  output: ReceiptMatcherOutput,
  input: ReceiptMatcherInput,
): AgentGuardResult<ReceiptMatcherOutput> {
  if (output.applicationId === null) {
    return output.evidence.length === 0 ? output : { reject: "unmatched_receipt_has_evidence" };
  }
  const application = input.applications.find((item) => item.applicationId === output.applicationId);
  if (!application) return { reject: "unknown_application" };
  const received = Date.parse(input.receivedAt);
  const review = Date.parse(application.reviewReachedAt);
  const applyClicked = application.applyClickedAt ? Date.parse(application.applyClickedAt) : Number.NaN;
  if (!Number.isFinite(received) || !Number.isFinite(review) || received <= review ||
      (Number.isFinite(applyClicked) && received <= applyClicked)) return { reject: "receipt_predates_review_or_apply" };

  const searchable = normalizeEvidence(`${input.subject}\n${input.bodyText}`);
  const matchedFields = new Set<ReceiptEvidenceField>();
  for (const item of output.evidence) {
    const fieldValue = item.field === "company" ? application.company
      : item.field === "job_title" ? application.jobTitle : portalHost(application.portalOrigin);
    const bound = item.field === "portal"
      ? portalEvidenceMatches(item.quote, fieldValue)
      : phraseMatches(fieldValue, item.quote);
    if (!fieldValue || !bound) {
      return { reject: "evidence_not_bound_to_application" };
    }
    if (item.quote.length < 2 || !searchable.includes(normalizeEvidence(item.quote))) {
      return { reject: "quote_not_in_message" };
    }
    matchedFields.add(item.field);
  }
  if (!matchedFields.has("company") || (!matchedFields.has("job_title") && !matchedFields.has("portal"))) {
    return { reject: "insufficient_independent_evidence" };
  }
  const senderDomain = sanitizeDomain(input.senderDomain);
  const allowedSenderDomains = application.approvedSenderDomains?.map(sanitizeDomain).filter((domain) => domain !== "unknown") ??
    defaultApprovedSenderDomains(application.portalOrigin);
  if (senderDomain === "unknown" || !allowedSenderDomains.some((domain) => senderDomain === domain || senderDomain.endsWith(`.${domain}`))) {
    return { reject: "sender_domain_not_bound_to_application" };
  }
  return output;
}

export async function runReceiptMatcher(
  rawInput: ReceiptMatcherInput,
  context: { candidateId?: string | null; userId?: string; applicationId?: string | null } = {},
): Promise<RunAiApplyAgentResult<ReceiptMatcherOutput>> {
  const input = buildReceiptMatcherInput(rawInput);
  return runAiApplyAgent({
    automationId: "ai_apply_receipt_matcher",
    promptVersion: "receipt-matcher-v1",
    input,
    candidateId: context.candidateId,
    system: RECEIPT_MATCHER_SYSTEM,
    buildUserText: (value) => JSON.stringify(value),
    responseSchema: receiptMatcherResponseSchema,
    parse: parseReceiptMatch,
    guard: guardReceiptMatch,
    summarize: (value) => ({ matched: value.applicationId !== null, evidenceCount: value.evidence.length, confidence: value.confidence }),
    confidence: (value) => value.confidence,
    suggestionKind: "receipt_evidence",
    suggestionPayload: (value) => ({ applicationId: value.applicationId, evidence: value.evidence, confidence: value.confidence }),
    evidence: (value) => ({ evidenceCount: value.evidence.length }),
    maxTokens: 1200,
    timeoutMs: 30000,
    context: { userId: context.userId, applicationId: context.applicationId ?? undefined },
  });
}

function normalizeEvidence(value: string): string {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
}

function sanitizeDomain(value: string): string {
  const normalized = value.trim().toLowerCase().replace(/^@/, "");
  return /^[a-z0-9.-]{1,253}$/.test(normalized) ? normalized : "unknown";
}

function sanitizeOrigin(value: string): string {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.origin : "unknown";
  } catch { return "unknown"; }
}

function defaultApprovedSenderDomains(portalOrigin: string): string[] {
  const host = portalHost(portalOrigin);
  if (!host) return [];
  const known: Array<[string, string[]]> = [
    ["greenhouse.io", ["greenhouse.io"]], ["lever.co", ["lever.co"]], ["ashbyhq.com", ["ashbyhq.com"]],
    ["myworkdayjobs.com", ["myworkdayjobs.com", "myworkdaysite.com", "workday.com"]],
    ["myworkdaysite.com", ["myworkdayjobs.com", "myworkdaysite.com", "workday.com"]],
    ["paycomonline.net", ["paycomonline.net"]], ["paylocity.com", ["paylocity.com"]],
  ];
  for (const [root, domains] of known) if (host === root || host.endsWith(`.${root}`)) return [...new Set([host, ...domains])];
  return [host];
}

function portalHost(value: string): string {
  try { return new URL(value).hostname.replace(/^www\./i, ""); }
  catch { return ""; }
}

function phraseMatches(value: string, quote: string): boolean {
  const normalizedValue = normalizeEvidence(value);
  const normalizedQuote = normalizeEvidence(quote);
  return Boolean(normalizedValue && normalizedQuote && normalizedValue.includes(normalizedQuote));
}

function portalEvidenceMatches(quote: string, expectedHost: string): boolean {
  const normalizedQuote = normalizeEvidence(quote).replace(/^www\./, "").replace(/\.$/, "");
  const normalizedHost = normalizeEvidence(expectedHost).replace(/^www\./, "").replace(/\.$/, "");
  if (!normalizedQuote || !normalizedHost || /[^a-z0-9.-]/.test(normalizedQuote)) return false;
  return normalizedHost === normalizedQuote || normalizedHost.endsWith(`.${normalizedQuote}`) ||
    normalizedQuote.endsWith(`.${normalizedHost}`);
}

function redactText(value: string): string {
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted email]")
    .replace(/https?:\/\/\S+/gi, "[redacted URL]")
    .replace(/\b(?:\+?\d[\d ().-]{7,}\d)\b/g, "[redacted number]")
    .replace(/[\r\t]+/g, " ");
}
