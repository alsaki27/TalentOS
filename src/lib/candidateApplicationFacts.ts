import { travelAnswerBit, travelQuestionAliases, travelQuestionKey, travelQuestionLabel } from "./travelQuestions";
import { compensationExpectationQuestion, completeCompensationPeriod } from "./compensationPeriod";

export const APPLICATION_FACT_KINDS = ["text", "boolean", "integer", "decimal", "date", "option"] as const;
export const APPLICATION_FACT_DISPOSITIONS = ["known", "unknown", "declined"] as const;
export const APPLICATION_FACT_SOURCES = ["profile", "candidate_attested", "document"] as const;
export const APPLICATION_PROFILE_NOTES_SECTION = "Imported source notes";

export const APPLICATION_FACT_PROFILE_FIELDS = {
  name: "Full name",
  email: "Email address",
  phone: "Phone number",
  linkedin_url: "LinkedIn URL",
  github_url: "GitHub URL",
  portfolio_url: "Portfolio URL",
} as const;

export type ApplicationFactProfileField = keyof typeof APPLICATION_FACT_PROFILE_FIELDS;
export type ApplicationFactProfile = Partial<Record<ApplicationFactProfileField, string | null>>;
export type ApplicationFactValueKind = typeof APPLICATION_FACT_KINDS[number];
export type ApplicationFactDisposition = typeof APPLICATION_FACT_DISPOSITIONS[number];
export type ApplicationFactSource = typeof APPLICATION_FACT_SOURCES[number];
export type ApplicationFactValue = string | number | boolean;

export interface ApplicationFactDraft {
  jobId: string | null;
  section: string;
  question: string;
  valueKind: ApplicationFactValueKind;
  disposition: ApplicationFactDisposition;
  value: ApplicationFactValue | null;
  sourceKind: ApplicationFactSource;
  sourceRef: string;
  expiresAt: string | null;
}

export interface CandidateApplicationFact extends ApplicationFactDraft {
  id: string;
  candidateId: string;
  revision: number;
  reviewState: "draft" | "approved" | "revoked";
  reviewedBy: string | null;
  reviewedAt: string | null;
  submissionReviews?: { fieldType: string; approvedBy: string; approvedAt: string }[] | null;
}

export type ApplicationFactBlockReason = "unknown" | "declined" | "expired" | "conflict" | "unreviewed";
export type ApplicationFactEvidence = {
  factId: string; revision: number; sourceRef: string; expiresAt?: string;
  /** Only set for an approval verified against this exact posting during ATS preparation. */
  sameJob?: true;
  /** Current NULL-job personal declaration or supported compensation expectation. */
  candidateWide?: true;
  /** Leased ATS contact only. A reviewed document phone agrees with the current profile. */
  profilePhoneVerified?: true;
};

export interface ApprovedApplicationAnswers {
  answers: Record<string, string>;
  evidence: Record<string, ApplicationFactEvidence>;
  blocked: { question: string; reason: ApplicationFactBlockReason }[];
}

export function normalizeApplicationQuestion(question: string): string {
  return question.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .trim().replace(/\s+/g, " ").toLowerCase();
}

const questionAliases = [
  { label: "Full name", keys: ["full name", "name", "fullname"] },
  { label: "Email address", keys: ["email address", "email", "e-mail", "e-mail address"] },
  { label: "Phone number", keys: ["phone number", "mobile phone number", "phone"] },
  { label: "Location", keys: ["location", "location (city)"] },
  // Preserve the wording of the declaration. Only this extra space differs.
  { label: "Will you now or in the future require sponsorship?", keys: [
    "will you now or in the future require sponsorship?", "will you now or in the future require sponsorship ?",
  ] },
];

export function applicationQuestionKey(question: string): string {
  const travel = travelQuestionKey(question);
  if (travel) return travel;
  const key = normalizeApplicationQuestion(question);
  return questionAliases.find(group => group.keys.includes(key))?.keys[0] ?? key;
}

export function applicationQuestionAliases(question: string): string[] {
  const travel = travelQuestionAliases(question);
  if (travel) return [...travel];
  const key = applicationQuestionKey(question);
  return [...(questionAliases.find(group => group.keys[0] === key)?.keys ?? [key])];
}

function applicationQuestionLabel(question: string): string {
  const travel = travelQuestionLabel(question);
  if (travel) return travel;
  const key = applicationQuestionKey(question);
  return questionAliases.find(group => group.keys[0] === key)?.label ?? question;
}

export function isApplicationFactUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function isOneOf<T extends string>(value: unknown, options: readonly T[]): value is T {
  return typeof value === "string" && (options as readonly string[]).includes(value);
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function formatApplicationFactValue(value: ApplicationFactValue): string {
  return typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
}

export function parseApplicationFactDraft(input: unknown): ApplicationFactDraft | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const body = input as Record<string, unknown>;
  const section = typeof body.section === "string" ? body.section.trim() : "";
  const question = typeof body.question === "string" ? body.question.trim() : "";
  const sourceRef = typeof body.sourceRef === "string" ? body.sourceRef.trim() : "";
  const { valueKind, disposition, sourceKind } = body;
  if (!section || section.length > 80 || !question || question.length > 400 ||
      !normalizeApplicationQuestion(question) || !sourceRef || sourceRef.length > 300 ||
      !isOneOf(valueKind, APPLICATION_FACT_KINDS) ||
      !isOneOf(disposition, APPLICATION_FACT_DISPOSITIONS) ||
      !isOneOf(sourceKind, APPLICATION_FACT_SOURCES)) return null;

  const jobId = body.jobId ?? null;
  if (jobId !== null && !isApplicationFactUuid(jobId)) return null;
  const expiry = body.expiresAt ?? null;
  if (expiry !== null && (
    typeof expiry !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(expiry) ||
    !isCalendarDate(expiry.slice(0, 10)) || !Number.isFinite(Date.parse(expiry))
  )) return null;
  if (section === APPLICATION_PROFILE_NOTES_SECTION && (
    expiry !== null || valueKind !== "text" || disposition !== "known" || sourceKind === "profile"
  )) return null;

  let value: ApplicationFactValue | null = null;
  if (disposition === "known") {
    const raw = body.value;
    if (valueKind === "text" || valueKind === "date" || valueKind === "option") {
      if (typeof raw !== "string" || !raw.trim() || raw.trim().length > 1500) return null;
      value = raw.trim();
      if (valueKind === "date" && !isCalendarDate(value)) return null;
    } else if (valueKind === "boolean") {
      if (typeof raw !== "boolean") return null;
      value = raw;
    } else {
      if (typeof raw !== "number" || !Number.isFinite(raw) ||
          (valueKind === "integer" && !Number.isSafeInteger(raw))) return null;
      value = raw;
    }
  } else if (body.value !== undefined && body.value !== null) {
    return null;
  }
  if (sourceKind === "profile" && (
    !Object.prototype.hasOwnProperty.call(APPLICATION_FACT_PROFILE_FIELDS, sourceRef) ||
    valueKind !== "text" || disposition !== "known"
  )) return null;

  return {
    section, question, sourceRef, valueKind, disposition, sourceKind, value,
    jobId: null,
    expiresAt: expiry === null ? null : new Date(expiry).toISOString(),
  };
}

// Comparison only. Never send this key as a phone number, infer a country,
// or strip a dialing prefix from the approved value delivered to a worker.
function phoneComparisonKey(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 40 || /[\p{Cc}\p{Cf}]/u.test(value)) return;
  const text = value.trim();
  if (!/^(?:\+[1-9]\d{0,3}[ .-]?|\d{1,4}[ .-]?)?(?:\(\d{2,5}\)[ .-]?)?\d+(?:[ .-]\d+)*$/.test(text)) return;
  const number = text.replace(/[ .()-]/g, "");
  if (!/^\+?\d{7,15}$/.test(number) || /^\+?(\d)\1+$/.test(number)) return;
  if (!number.startsWith("+1")) return number;
  // An explicit +1 can agree with all ten domestic digits. Never compare
  // arbitrary suffixes, extension numbers or other international prefixes.
  return /^\+1[2-9]\d{2}[2-9]\d{6}$/.test(number) ? number.slice(2) : undefined;
}

export function sameApplicationPhone(left: unknown, right: unknown): boolean {
  const key = phoneComparisonKey(left);
  return !!key && key === phoneComparisonKey(right);
}

export function profileMatchesApplicationFact(
  fact: Pick<ApplicationFactDraft, "sourceKind" | "sourceRef" | "value"> & Partial<Pick<ApplicationFactDraft, "question">>,
  profile: ApplicationFactProfile,
): boolean {
  if (fact.sourceKind !== "profile") return true;
  const currentValue = Object.prototype.hasOwnProperty.call(APPLICATION_FACT_PROFILE_FIELDS, fact.sourceRef)
    ? profile[fact.sourceRef as ApplicationFactProfileField]
    : undefined;
  if (fact.sourceRef === "phone" && fact.question && applicationQuestionKey(fact.question) === "phone number")
    return sameApplicationPhone(currentValue, fact.value);
  return typeof currentValue === "string" && currentValue.trim() === fact.value;
}

// AE menus store a string while profile Yes/No fields store booleans. Only
// reconcile the two representations for literal, approved skills answers.
// Numeric, free-form, regulatory, employer-specific and consent fields keep
// strict type checks. Expiration and source validity are still checked below.
function identicalSkillAnswers(known: CandidateApplicationFact[]): boolean {
  const question = normalizeApplicationQuestion(known[0].question);
  const subject = /^(?:do you have (?:professional )?experience (?:with|using)|have you used|are you proficient (?:in|with)) ([a-z0-9+.#/ -]{1,65})\??$/.exec(question)?.[1];
  if (!subject ||
      /\b(?:you|your|our|us|this|that|the|employer|company|organization|applicant|government|veteran|disab\w*|visa|immigration|sponsor\w*|citizen\w*|authorization|consent|privacy|personal|medical|salary|gender|age|race|religion|ethnicity)\b/.test(subject)) return false;
  const value = known[0].value;
  if (value === null) return false;
  const display = formatApplicationFactValue(value);
  return (display === "Yes" || display === "No") && known.every(row =>
    row.jobId === null && row.reviewState === "approved" && row.reviewedBy && row.reviewedAt &&
    (row.sourceKind === "candidate_attested" || (row.sourceKind === "document" && row.sourceRef.startsWith("staff-entry:"))) &&
    normalizeApplicationQuestion(row.question) === question && ["boolean", "option", "text"].includes(row.valueKind) &&
    row.value !== null && formatApplicationFactValue(row.value) === display);
}

export function identicalTravelAnswers(known: CandidateApplicationFact[]): boolean {
  if (!known.length) return false;
  const kind = travelQuestionKey(known[0].question);
  const answer = travelAnswerBit(known[0].value);
  return !!kind && answer !== undefined && known.every(row =>
    row.jobId === null && row.reviewState === "approved" && row.reviewedBy && row.reviewedAt &&
    row.disposition === "known" &&
    (row.sourceKind === "candidate_attested" || (row.sourceKind === "document" && row.sourceRef.startsWith("staff-entry:"))) &&
    ["boolean", "text", "option"].includes(row.valueKind) && travelQuestionKey(row.question) === kind &&
    travelAnswerBit(row.value) === answer);
}

// "United States" and "United States of America" name one country. Every other
// difference between two saved countries stays a conflict for staff.
const countryQuestions = new Set(["country", "country of residence", "home country"]);
const unitedStates = /^(?:united states(?: of america)?(?: \((?:us|usa)\))?|u\.?s\.?(?:a\.?)?)$/i;
function sameCountryAnswers(known: CandidateApplicationFact[]): boolean {
  return countryQuestions.has(applicationQuestionKey(known[0].question)) && known.every(row =>
    (row.valueKind === "text" || row.valueKind === "option") && typeof row.value === "string" && unitedStates.test(row.value.trim()));
}

/**
 * Current candidate revisions apply across applications, including legacy rows
 * with a recorded job. Only identical usable approvals can be reused together.
 */
export function resolveApplicationFacts(
  facts: CandidateApplicationFact[],
  candidateId: string,
  _jobId: string,
  profile: ApplicationFactProfile,
  questions?: readonly string[],
  now = Date.now(),
): ApprovedApplicationAnswers {
  const current = new Map<string, CandidateApplicationFact>();
  for (const fact of facts) {
    if (fact.candidateId !== candidateId) continue;
    const previous = current.get(fact.id);
    if (!previous || fact.revision > previous.revision) current.set(fact.id, fact);
  }

  const byQuestion = new Map<string, CandidateApplicationFact[]>();
  for (const fact of current.values()) {
    if (fact.section === APPLICATION_PROFILE_NOTES_SECTION) continue;
    const key = applicationQuestionKey(fact.question);
    const matches = byQuestion.get(key) ?? [];
    matches.push(fact);
    byQuestion.set(key, matches);
  }

  const requested = questions === undefined
    ? [...byQuestion.values()].map(matches => applicationQuestionLabel(matches[0].question))
    : [...new Set(questions)];
  const answers: [string, string][] = [];
  const evidence: [string, ApplicationFactEvidence][] = [];
  const blocked: ApprovedApplicationAnswers["blocked"] = [];
  for (const question of requested) {
    const matches = byQuestion.get(applicationQuestionKey(question)) ?? [];
    const active = matches.filter(fact => fact.reviewState !== "revoked")
      .sort((left, right) => left.id.localeCompare(right.id));
    if (active.length === 0) {
      blocked.push({ question, reason: matches.length ? "unreviewed" : "unknown" });
      continue;
    }

    // Surface contradictory saved values even while one record awaits review.
    // Approval cannot resolve a duplicate by silently selecting either answer.
    const known = active.filter(record => record.disposition === "known" && record.value !== null);
    const [firstKnown] = known;
    const phone = applicationQuestionKey(question) === "phone number";
    const samePhone = phone && known.length > 1 && known.every(row =>
      row.valueKind === "text" && sameApplicationPhone(row.value, firstKnown.value));
    if (firstKnown && !samePhone && known.some(other => other.valueKind !== firstKnown.valueKind || other.value !== firstKnown.value) &&
        !identicalSkillAnswers(known) && !identicalTravelAnswers(known) && !sameCountryAnswers(known)) {
      blocked.push({ question, reason: "conflict" });
      continue;
    }

    const [fact] = active;
    const reason = active.map(record => applicationFactBlockReason(record, profile, now)).find(Boolean);
    if (reason || fact.value === null) {
      blocked.push({ question, reason: reason ?? "unknown" });
      continue;
    }
    if (phone && active.some(row => row.valueKind !== "text" || !phoneComparisonKey(row.value) ||
        (row.sourceKind === "profile" && row.sourceRef !== "phone"))) {
      blocked.push({ question, reason: "unreviewed" });
      continue;
    }
    if (phone && profile.phone?.trim() && !sameApplicationPhone(fact.value, profile.phone)) {
      blocked.push({ question, reason: "conflict" });
      continue;
    }
    answers.push([question, formatApplicationFactValue(fact.value)]);
    // Identical approvals are usable only while every active duplicate remains
    // valid. Preserve the selected provenance, with the earliest expiry bound.
    const expiresAt = active.reduce<string | undefined>((earliest, record) =>
      record.expiresAt && (!earliest || Date.parse(record.expiresAt) < Date.parse(earliest))
        ? record.expiresAt : earliest, undefined);
    evidence.push([question, {
      factId: fact.id, revision: fact.revision, sourceRef: `${fact.sourceKind}:${fact.sourceRef}`,
      ...(expiresAt ? { expiresAt } : {}),
    }]);
  }
  const resolved = { answers: Object.fromEntries(answers), evidence: Object.fromEntries(evidence), blocked };
  const compensationSources = [...current.values()].filter(fact =>
    fact.section !== APPLICATION_PROFILE_NOTES_SECTION && fact.reviewState !== "revoked" &&
    (fact.jobId === null || fact.jobId === _jobId) && compensationExpectationQuestion(fact.question));
  const sources = compensationSources.map(fact => ({
    ...fact,
    value: !applicationFactBlockReason(fact, profile, now) && fact.valueKind === "text" &&
      (fact.sourceKind === "candidate_attested" || fact.sourceKind === "document" && fact.sourceRef.startsWith("staff-entry:"))
      ? fact.value : null,
  }));
  for (const [question, answer] of Object.entries(resolved.answers)) {
    const source = completeCompensationPeriod(question, answer, sources);
    if (!source || typeof source.value !== "string") continue;
    const expiry = [resolved.evidence[question].expiresAt, ...sources.map(item => item.expiresAt)].filter((value): value is string => !!value)
      .sort((left, right) => Date.parse(left) - Date.parse(right))[0];
    resolved.answers[question] = source.value;
    resolved.evidence[question] = { factId: source.id, revision: source.revision,
      sourceRef: `${source.sourceKind}:${source.sourceRef}`, ...(expiry ? { expiresAt: expiry } : {}) };
  }
  return resolved;
}

function applicationFactBlockReason(
  fact: CandidateApplicationFact, profile: ApplicationFactProfile, now: number,
): ApplicationFactBlockReason | undefined {
  if (fact.reviewState !== "approved" || !fact.reviewedBy || !fact.reviewedAt ||
      !profileMatchesApplicationFact(fact, profile)) return "unreviewed";
  if (fact.expiresAt && !(Date.parse(fact.expiresAt) > now)) return "expired";
  if (fact.disposition !== "known") return fact.disposition;
  if (fact.value === null) return "unknown";
}
