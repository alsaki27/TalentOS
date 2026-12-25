import { createHash } from "node:crypto";
import { STAFF_REVIEW_PREFIX } from "@/lib/globalApplicationAnswers";
import { query, queryOne } from "@/server/db/neon";
import { approvedMatcherReferences } from "./matcherReferences";

export type TicketContextNeed =
  | "candidateFacts"
  | "globalAnswers"
  | "job"
  | "portalKnowledge"
  | "priorEvents"
  | "accountState";

export interface TicketContext {
  applicationId: string;
  candidateId: string;
  jobId: string | null;
  candidateFacts?: Array<{ id: string; question: string; valueKind: string; value: unknown; revision: number }>;
  globalAnswers?: Array<{ id: string; question: string; valueKind: string; value: unknown; revision: number }>;
  job?: { title: string; company: string | null; location: string | null; applyUrl: string | null;
    companyWebsite: string | null; postingExcerpt: string; postingHtml: string };
  portalKnowledge?: { hostname: string; atsGuess: string | null; structuralNotes: string | null } | null;
  priorEvents?: Array<{ stage: string; eventType: string; actorType: string; automationId: string | null; payload: Record<string, unknown>; createdAt: string }>;
  accountState?: Array<{ portalOrigin: string; state: string; credentialState: "pending" | "confirmed" | null; updatedAt: string }>;
}

interface ApplicationIdentity { candidateId: string; jobId: string | null; }
const CACHE_TTL_MS = 15_000;
const CACHE_LIMIT = 100;
const contextCache = new Map<string, { expiresAt: number; value: TicketContext }>();

/**
 * Common, bounded source of ticket data for every AI Apply agent. Only requested
 * sections are queried and returned. Cache entries are short-lived and scoped
 * to application + sorted needs; values are never logged.
 */
/** The ticket was deleted. Its queued work can never finish. */
export class TicketDeletedError extends Error {}

export async function buildTicketContext(
  applicationId: string, needs: readonly TicketContextNeed[], matcherQuestions?: readonly string[],
): Promise<TicketContext> {
  if (!isUuid(applicationId)) throw new Error("Invalid application id");
  const requested = [...new Set(needs)].sort();
  const key = `${applicationId}:${requested.join(",")}`;
  // Match against current approvals. Neither another question set nor an
  // earlier snapshot of the same ticket may decide which answers to keep.
  const cached = matcherQuestions ? undefined : contextCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return structuredClone(cached.value);
  if (cached) contextCache.delete(key);

  const identity = await query<ApplicationIdentity>(
    `SELECT candidate_id::text AS "candidateId", job_id::text AS "jobId"
       FROM applications WHERE id = $1::uuid LIMIT 1`, [applicationId]);
  const row = identity[0];
  if (!row) throw new TicketDeletedError("Application not found");
  const context: TicketContext = { applicationId, candidateId: row.candidateId, jobId: row.jobId };
  const tasks: Promise<void>[] = [];
  if (matcherQuestions) {
    if (!requested.includes("candidateFacts")) {
      throw new Error("Answer matching requires candidate references.");
    }
    tasks.push(loadMatcherReferences(context, matcherQuestions, requested.includes("globalAnswers")));
  }
  for (const need of requested) {
    if (matcherQuestions && (need === "candidateFacts" || need === "globalAnswers")) continue;
    if (need === "candidateFacts") tasks.push(loadFacts(row.candidateId).then(value => { context.candidateFacts = value; }));
    else if (need === "globalAnswers") tasks.push(loadGlobalAnswers().then(value => { context.globalAnswers = value; }));
    else if (need === "job") tasks.push(loadJob(row.jobId).then(value => { if (value) context.job = value; }));
    else if (need === "portalKnowledge") tasks.push(loadJob(row.jobId).then(job =>
      loadPortalKnowledge(job?.applyUrl ?? null).then(value => { context.portalKnowledge = value; })));
    else if (need === "priorEvents") tasks.push(loadEvents(applicationId).then(value => { context.priorEvents = value; }));
    else if (need === "accountState") tasks.push(loadJob(row.jobId).then(job =>
      loadAccountState(row.candidateId, job?.applyUrl ?? null).then(value => { context.accountState = value; })));
  }
  await Promise.all(tasks);
  if (!matcherQuestions) cache(key, context);
  return structuredClone(context);
}

async function loadMatcherReferences(context: TicketContext, questions: readonly string[], includeShared: boolean) {
  const { loadApplicationFactProfile, listCandidateApplicationFacts, listGlobalApplicationAnswers } =
    await import("../candidateApplicationFactsService");
  const [profile, facts, globals] = await Promise.all([
    loadApplicationFactProfile(context.candidateId), listCandidateApplicationFacts(context.candidateId),
    includeShared ? listGlobalApplicationAnswers() : [],
  ]);
  if (!profile) throw new Error("Candidate no longer exists.");
  const { approvedFacts, activeGlobals } = approvedMatcherReferences(
    context.candidateId, context.jobId ?? "", profile, facts, globals, questions);
  const reference = ({ id, revision, question, valueKind, value }: (typeof approvedFacts | typeof activeGlobals)[number]) =>
    ({ id, revision, question: cleanText(question, 400), valueKind, value: cleanValue(value) });
  context.candidateFacts = approvedFacts.map(reference);
  if (includeShared) context.globalAnswers = activeGlobals.map(reference);
}

/** Read only question labels from the immutable worker result pinned to this ticket. */
export async function getWorkerResultQuestions(input: {
  requestId: string | null;
  applicationId: string;
  candidateId: string;
}): Promise<string[]> {
  if (!input.requestId || !isUuid(input.requestId) || !isUuid(input.applicationId) || !isUuid(input.candidateId)) return [];
  const rows = await query<{ question: string }>(
    `SELECT item.value AS question
       FROM browser_worker_queue_jobs q
       CROSS JOIN LATERAL jsonb_array_elements_text(
         CASE WHEN jsonb_typeof(q.result->'missingQuestions') = 'array' THEN q.result->'missingQuestions' ELSE '[]'::jsonb END
       ) WITH ORDINALITY AS item(value, ordinality)
      WHERE q.id = $1::uuid AND q.application_id = $2::uuid AND q.candidate_id = $3::uuid
      ORDER BY item.ordinality
      LIMIT 20`,
    [input.requestId, input.applicationId, input.candidateId],
  );
  return rows.map(row => cleanText(row.question, 240)).filter(Boolean);
}

/** Read missing questions only from the latest eligible AI Apply worker attempt. */
export async function getCurrentWorkerResultQuestions(input: {
  requestId: string | null;
  applicationId: string;
  candidateId: string;
}): Promise<string[]> {
  const entries = await getCurrentWorkerResultQuestionEntries(input);
  return entries.map(entry => entry.question);
}

/** Current worker-result questions with their original zero-based JSON indices. */
export async function getCurrentWorkerResultQuestionEntries(input: {
  requestId: string | null;
  applicationId: string;
  candidateId: string;
}): Promise<Array<{ question: string; rawIndex: number }>> {
  if (!input.requestId || !isUuid(input.requestId) || !isUuid(input.applicationId) || !isUuid(input.candidateId)) return [];
  const rows = await query<{ question: string; rawIndex: number }>(
    `SELECT item.value #>> '{}' AS question, (item.ordinality - 1)::int AS "rawIndex"
       FROM applications a
       JOIN LATERAL (
         SELECT q.* FROM browser_worker_queue_jobs q
          WHERE q.application_id=a.id
          ORDER BY q.created_at DESC,q.id DESC LIMIT 1
       ) q ON true
       CROSS JOIN LATERAL jsonb_array_elements(
         CASE WHEN jsonb_typeof(q.result->'missingQuestions')='array' THEN q.result->'missingQuestions' ELSE '[]'::jsonb END
       ) WITH ORDINALITY AS item(value,ordinality)
      WHERE a.id=$2::uuid AND a.candidate_id=$3::uuid
        AND q.id=$1::uuid AND q.candidate_id=a.candidate_id AND q.job_id=a.job_id
        AND q.queue_lane='ai_apply' AND q.status='needs_human'
        AND q.result->>'status'='needs_human'
        AND q.result->>'reason' IN ('missing_required_answers','missing_verified_contact')
        AND jsonb_typeof(item.value)='string'
      ORDER BY item.ordinality LIMIT 20`,
    [input.requestId,input.applicationId,input.candidateId],
  );
  return rows.flatMap(row => {
    const question = cleanText(row.question, 240);
    return question ? [{ question, rawIndex: row.rawIndex }] : [];
  });
}

/** Current question plus the exact portal options, pinned to its original worker-result index. */
export async function getCurrentWorkerResultQuestionDetails(input: {
  requestId: string | null; applicationId: string; candidateId: string; questionIndex: number;
}): Promise<{ question: string; rawIndex: number; options: string[]; valueKind: "text" | "boolean" | "option" } | null> {
  if (!input.requestId || !isUuid(input.requestId) || !isUuid(input.applicationId) || !isUuid(input.candidateId) ||
      !Number.isSafeInteger(input.questionIndex) || input.questionIndex < 0 || input.questionIndex > 49) return null;
  const row = await queryOne<{ result: unknown }>(
    `SELECT q.result
       FROM applications a
       JOIN LATERAL (SELECT q.* FROM browser_worker_queue_jobs q
         WHERE q.application_id=a.id ORDER BY q.created_at DESC,q.id DESC LIMIT 1) q ON true
      WHERE a.id=$2::uuid AND a.candidate_id=$3::uuid AND q.id=$1::uuid AND q.candidate_id=a.candidate_id
        AND q.job_id=a.job_id AND q.queue_lane='ai_apply' AND q.status='needs_human'
        AND q.result->>'status'='needs_human'
        AND q.result->>'reason' IN ('missing_required_answers','missing_verified_contact') LIMIT 1`,
    [input.requestId,input.applicationId,input.candidateId]);
  const result = row?.result && typeof row.result === "object" && !Array.isArray(row.result)
    ? row.result as Record<string, unknown> : null;
  const missing = result?.missingQuestions;
  const raw = Array.isArray(missing) ? missing[input.questionIndex] : null;
  if (typeof raw !== "string" || !raw.trim()) return null;
  const question = cleanText(raw,240);
  if (!question) return null;
  const reports = Array.isArray(result?.missingQuestionChoices) ? result.missingQuestionChoices : [];
  const report = reports.find(value => value && typeof value === "object" && !Array.isArray(value) &&
    (value as Record<string, unknown>).question === raw) as Record<string, unknown> | undefined;
  const options = Array.isArray(report?.choices) ? report.choices.filter((value): value is string =>
    typeof value === "string" && value.trim().length > 0 && value.length <= 240).slice(0,20) : [];
  const startsWithYesNoVerb = /^(?:are|is|was|were|do|does|did|can|could|will|would|have|has|had|must|may|should)\b/i.test(question.trim());
  return { question,rawIndex:input.questionIndex,options,
    valueKind: options.length ? "option" : startsWithYesNoVerb ? "boolean" : "text" };
}

/** Tests and write paths can invalidate stale ticket snapshots explicitly. */
export function invalidateTicketContext(applicationId?: string): void {
  if (!applicationId) { contextCache.clear(); return; }
  for (const key of contextCache.keys()) if (key.startsWith(`${applicationId}:`)) contextCache.delete(key);
}

async function loadFacts(candidateId: string) {
  const rows = await query<{ id: string; question: string; valueKind: string; value: unknown; revision: number }>(
    `WITH latest AS (
       SELECT DISTINCT ON (f.id) f.id, f.revision, f.question, f.question_key, f.value_kind, f.disposition,
              f.answer_value, f.review_state, f.expires_at
         FROM candidate_application_facts f WHERE f.candidate_id = $1::uuid
       ORDER BY f.id, f.revision DESC
     )
     SELECT id::text AS id, question, value_kind AS "valueKind", answer_value AS value, revision
       FROM latest WHERE review_state = 'approved' AND disposition = 'known'
         AND question !~* '(password|passcode|one.?time code|verification code|secret|credential)'
         AND (expires_at IS NULL OR expires_at > now())
       ORDER BY question_key NULLS LAST, id LIMIT 200`, [candidateId]);
  return rows.map(row => ({ ...row, question: cleanText(row.question, 400), value: cleanValue(row.value) }));
}

async function loadGlobalAnswers() {
  const rows = await query<{ id: string; question: string; valueKind: string; value: unknown; revision: number }>(
    `SELECT id::text AS id, question, value_kind AS "valueKind", answer_value AS value, revision
       FROM global_application_answers WHERE state = 'active'
         AND source_ref NOT LIKE '${STAFF_REVIEW_PREFIX}%'
         AND question !~* '(password|passcode|one.?time code|verification code|secret|credential)'
       ORDER BY updated_at DESC, id LIMIT 300`);
  return rows.map(row => ({ ...row, question: cleanText(row.question, 400), value: cleanValue(row.value) }));
}

async function loadJob(jobId: string | null): Promise<NonNullable<TicketContext["job"]> | null> {
  if (!jobId) return null;
  const rows = await query<{ title: string; company: string | null; location: string | null; applyUrl: string | null;
    companyWebsite: string | null; postingExcerpt: string | null; postingHtml: string | null }>(
    `SELECT title, company, location, COALESCE(apply_url, source_url) AS "applyUrl", company_website AS "companyWebsite",
            COALESCE(description_text, raw_description, description_html, '') AS "postingExcerpt",
            left(COALESCE(description_html, ''), 262145) AS "postingHtml"
       FROM jobs WHERE id = $1::uuid LIMIT 1`, [jobId]);
  const row = rows[0];
  if (!row) return null;
  return { title: cleanText(row.title, 240), company: row.company ? cleanText(row.company, 240) : null,
    location: row.location ? cleanText(row.location, 240) : null,
    applyUrl: safeHttpsUrl(row.applyUrl), companyWebsite: safeHttpsUrl(row.companyWebsite),
    postingExcerpt: cleanText(row.postingExcerpt ?? "", 16000), postingHtml: typeof row.postingHtml === "string" ? row.postingHtml : "" };
}

async function loadPortalKnowledge(applyUrl: string | null): Promise<TicketContext["portalKnowledge"]> {
  const hostname = hostOf(applyUrl);
  if (!hostname) return null;
  // Optional table may not exist in every deployment; context remains usable.
  try {
    const rows = await query<{ atsGuess: string | null; structuralNotes: string | null }>(
      `SELECT ats_guess AS "atsGuess", structural_notes AS "structuralNotes"
         FROM copilot_domain_profiles WHERE domain = $1 LIMIT 1`, [hostname]);
    return { hostname, atsGuess: rows[0]?.atsGuess ? cleanText(rows[0].atsGuess, 80) : null,
      structuralNotes: rows[0]?.structuralNotes ? cleanText(rows[0].structuralNotes, 1200) : null };
  } catch { return null; }
}

async function loadEvents(applicationId: string) {
  try {
    const rows = await query<{ stage: string; eventType: string; actorType: string; automationId: string | null; payload: unknown; createdAt: string }>(
      `SELECT stage, event_type AS "eventType", actor_type AS "actorType", automation_id AS "automationId",
              payload, created_at AS "createdAt"
         FROM ai_apply_ticket_events WHERE application_id = $1::uuid
        ORDER BY created_at DESC, id DESC LIMIT 50`, [applicationId]);
    return rows.reverse().map(row => ({ stage: cleanText(row.stage, 80), eventType: cleanText(row.eventType, 100),
      actorType: cleanText(row.actorType, 32), automationId: row.automationId ? cleanText(row.automationId, 100) : null,
      payload: cleanRecord(row.payload), createdAt: row.createdAt }));
  } catch { return []; }
}

async function loadAccountState(candidateId: string, applyUrl: string | null) {
  const hostname = hostOf(applyUrl);
  const rows = await query<{ portalOrigin: string; state: string; updatedAt: string; credentialState: "pending" | "confirmed" | null }>(
    `SELECT a.portal_origin AS "portalOrigin", a.state, a.updated_at AS "updatedAt", c.state AS "credentialState"
       FROM candidate_employer_accounts a
       LEFT JOIN candidate_employer_credentials c
         ON c.candidate_id = a.candidate_id AND lower(c.portal_origin) = lower(a.portal_origin)
      WHERE a.candidate_id = $1::uuid AND ($2::text IS NULL OR lower(a.portal_origin) = lower($2))
      ORDER BY a.updated_at DESC LIMIT 20`, [candidateId, hostname ? `https://${hostname}` : null]);
  return rows.map(row => ({ portalOrigin: safeHttpsUrl(row.portalOrigin) ?? "", state: cleanText(row.state, 40),
    credentialState: row.credentialState, updatedAt: row.updatedAt }));
}

function cleanValue(value: unknown): unknown {
  if (typeof value === "string") return stripMarkup(value).slice(0, 1000);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  return null;
}

function cleanRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>).slice(0, 20)) {
    if (/password|token|secret|email|phone|answer|value|resume|url|address/i.test(key)) continue;
    if (typeof entry === "string") output[key.slice(0, 60)] = cleanText(entry, 300);
    else if (typeof entry === "number" || typeof entry === "boolean" || entry === null) output[key.slice(0, 60)] = entry;
  }
  return output;
}

function cleanText(value: string | null, max: number): string {
  return stripMarkup(String(value ?? ""))
    .replace(/\b(?:password|passcode|token|secret|verification code|one.?time code)\b\s*[:=]\s*[^\s,;]+/gi, "[redacted-secret]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/https?:\/\/\S+/gi, "[redacted-url]")
    .replace(/\b(?:\+?\d[\d ().-]{7,}\d)\b/g, "[redacted-number]")
    .slice(0, max);
}

function stripMarkup(value: string): string {
  return value.replace(/<[^>]*>/g, " ").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
}

function safeHttpsUrl(value: string | null): string | null {
  try {
    const url = new URL(value ?? "");
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return `${url.origin}${url.pathname}`.slice(0, 2048);
  }
  catch { return null; }
}

function hostOf(value: string | null): string | null {
  const url = safeHttpsUrl(value);
  if (!url) return null;
  try { return new URL(url).hostname.toLowerCase(); } catch { return null; }
}

function isUuid(value: string): boolean { return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value); }

function cache(key: string, value: TicketContext): void {
  if (contextCache.size >= CACHE_LIMIT) contextCache.delete(contextCache.keys().next().value!);
  contextCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value: structuredClone(value) });
}

/** Stable digest for deduplicating agent inputs without persisting source text. */
export function ticketContextDigest(context: TicketContext): string {
  return createHash("sha256").update(JSON.stringify(context)).digest("hex");
}
