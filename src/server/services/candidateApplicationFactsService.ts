import { contradictedAnswerIds, openContradictions } from "./aiApplyAgents/answerAuditHolds";
import { listQuestionAliases, withQuestionAliases } from "./aiApplyAgents/questionAliases";
import { parseExperience } from "@/lib/ai/ai-apply-agents/experienceDuration";
import {
  APPLICATION_FACT_PROFILE_FIELDS,
  APPLICATION_PROFILE_NOTES_SECTION,
  applicationQuestionAliases,
  applicationQuestionKey,
  isApplicationFactUuid,
  normalizeApplicationQuestion,
  formatApplicationFactValue,
  identicalTravelAnswers,
  profileMatchesApplicationFact,
  resolveApplicationFacts,
  type ApplicationFactDraft,
  type ApplicationFactProfile,
  type ApprovedApplicationAnswers,
  type CandidateApplicationFact,
} from "@/lib/candidateApplicationFacts";
import { isGlobalApplicationAnswerQuestion, STAFF_REVIEW_PREFIX } from "@/lib/globalApplicationAnswers";
import { clearancePair, clearanceConsistency } from "@/lib/clearancePair";
import { compensationAnswerIssue } from "@/lib/compensationAnswer";
import { writtenAnswerIssue } from "@/lib/writtenAnswer";
import { compensationExpectationQuestion } from "@/lib/compensationPeriod";
import { travelAnswerBit, travelOptionAnswer, travelQuestionKey } from "@/lib/travelQuestions";
import { exactReportedOption, parseReportedQuestionChoices, type ReportedQuestionChoices } from "@/lib/applicationQuestionChoices";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { answerRunUrlSql, noLaterStaffResetSql } from "./aiApplyRecoveryEvidence";
import { query, queryOne, sql } from "@/server/db/neon";
import { submissionAnswer } from "@/lib/submissionAnswer";
import type { ExistingAnswerPrompt, SubmissionResolution } from "@/lib/submissionRecords";
import { dismissalColumnsReady } from "./submissionSchema";
import { deliverAiApplyStaffNotices } from "./aiApplyStaffNotifications";
import { portableQuestionLabel, priorAnswerRequestsSql, priorPersonalAnswerApplies, verifiedContactRecordings, verifiedImportedProfilePhone } from "./reportedAnswerReuse";

// Distinct answers one candidate can hold. The worker accepts this plus shared ones.
export const maxFacts = 2000;
// A referral source is about one application, but staff can approve it for every
// job. What a candidate can do in one role stays an answer for that job.
// The same expression is in the worker's browser-worker-facts.ts.
const everyJobQuestion = (question: string) =>
  /^(?:how did you (?:first )?(?:hear|learn|find out) about .{2,80}|(?:referral|application) source)\s*[?.*:]*$/i
    .test(question.trim());
const columns = `id, candidate_id AS "candidateId", job_id AS "jobId", revision, section, question,
  value_kind AS "valueKind", disposition, answer_value AS value, source_kind AS "sourceKind",
  source_ref AS "sourceRef", expires_at AS "expiresAt", review_state AS "reviewState",
  reviewed_by_user_id AS "reviewedBy", reviewed_at AS "reviewedAt"`;

type FactRow = Omit<CandidateApplicationFact, "expiresAt" | "reviewedAt"> & {
  expiresAt: string | Date | null;
  reviewedAt: string | Date | null;
};

interface MissingQuestionRun {
  applicationId: string;
  status: "needs_human" | "prepared";
  jobId: string;
  jobTitle: string | null;
  detectedAt: string | Date;
  questions: unknown;
  requireNewApproval?: boolean;
  choiceReports?: unknown;
  currentChoiceRunId?: string;
  priorRequestIds?: string[];
}

interface MissingApplicationQuestion {
  jobId: string;
  jobTitle?: string;
  detectedAt: string;
  question: string;
  applicationId?: string;
  runId?: string;
  choices?: string[];
  ambiguousChoices?: string[];
}

export interface GlobalApplicationAnswer {
  id: string;
  question: string;
  questionKey: string;
  valueKind: CandidateApplicationFact["valueKind"];
  value: CandidateApplicationFact["value"];
  sourceRef: string;
  revision: number;
  state: "active" | "revoked";
  updatedAt: string | Date;
}

const writeColumns = `candidate_id, job_id, section, question, question_key, value_kind, disposition,
  answer_value, source_kind, source_ref, expires_at, created_by_user_id`;
const writeValues = "$1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11::timestamptz,$12::uuid";

function asFact(row: FactRow): CandidateApplicationFact {
  return {
    ...row,
    expiresAt: row.expiresAt ? new Date(row.expiresAt).toISOString() : null,
    reviewedAt: row.reviewedAt ? new Date(row.reviewedAt).toISOString() : null,
  };
}

function draftValues(candidateId: string, draft: ApplicationFactDraft, userId: string): unknown[] {
  // Editing a ticket answer from the candidate profile carries over its
  // old citation. Keep that citation without issuing another retry signal.
  const ticketSource = /^(?:staff-entry:[a-f0-9-]{36}:worker-request:|candidate-reply:)[a-f0-9-]{36}$/i.test(draft.sourceRef);
  return [
    candidateId, null, draft.section, draft.question, applicationQuestionKey(draft.question),
    draft.valueKind, draft.disposition, draft.value === null ? null : JSON.stringify(draft.value),
    draft.sourceKind, ticketSource ? `${draft.sourceRef}:profile-edit` : draft.sourceRef, draft.expiresAt, userId,
  ];
}

export async function loadApplicationFactProfile(candidateId: string): Promise<ApplicationFactProfile | null> {
  return queryOne<ApplicationFactProfile>(
    `SELECT ${Object.keys(APPLICATION_FACT_PROFILE_FIELDS).join(", ")} FROM candidates WHERE id = $1`,
    [candidateId],
  );
}

/** Load profiles for a ticket batch in one query; the map omits missing candidates. */
export async function loadApplicationFactProfiles(candidateIds: readonly string[]): Promise<Map<string, ApplicationFactProfile>> {
  const ids = [...new Set(candidateIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const rows = await query<ApplicationFactProfile & { id: string }>(
    `SELECT id, ${Object.keys(APPLICATION_FACT_PROFILE_FIELDS).join(", ")} FROM candidates WHERE id = ANY($1::uuid[])`,
    [ids],
  );
  return new Map(rows.map(({ id, ...profile }) => [id, profile]));
}

export async function listCandidateApplicationFacts(
  candidateId: string,
  _jobId?: string,
  includeSubmissionReviews = false,
): Promise<CandidateApplicationFact[]> {
  // Review history is staff-only. Keep it out of worker and batch lookups.
  const reviews = includeSubmissionReviews ? `, (
    SELECT jsonb_agg(jsonb_build_object('fieldType', field_type, 'approvedBy', approved_by_name,
      'approvedAt', approved_at) ORDER BY approved_at DESC)
    FROM (
      SELECT DISTINCT ON (field_type) field_type, approved_by_name, approved_at
      FROM candidate_submission_records s
      WHERE s.candidate_id = $1 AND s.application_fact_id = current_facts.id
        AND s.application_fact_revision = current_facts.revision AND s.approved_at IS NOT NULL
      ORDER BY field_type, approved_at DESC, s.id
    ) latest_per_control
  ) AS "submissionReviews"` : "";
  const facts = await query<FactRow>(
    `SELECT current_facts.*${reviews} FROM (
      SELECT DISTINCT ON (id) ${columns}
      FROM candidate_application_facts WHERE candidate_id = $1
      ORDER BY id, revision DESC
    ) current_facts
    ORDER BY section, question, id LIMIT ${maxFacts + 1}`,
    [candidateId],
  );
  if (facts.length > maxFacts) throw new Error("Application answer bank exceeds its fact limit.");
  return facts.map(asFact);
}

/** Load latest facts for several candidates in one query while enforcing the existing per-candidate cap. */
export async function listCandidateApplicationFactsForCandidates(
  candidateIds: readonly string[],
): Promise<Map<string, CandidateApplicationFact[]>> {
  const ids = [...new Set(candidateIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const facts = await query<FactRow & { candidateIndex: number }>(
    `WITH current_facts AS (
      SELECT DISTINCT ON (id) ${columns}
      FROM candidate_application_facts WHERE candidate_id = ANY($1::uuid[])
      ORDER BY id, revision DESC
    ), bounded AS (
      SELECT current_facts.*, row_number() OVER (PARTITION BY "candidateId" ORDER BY section, question, id) AS "candidateIndex"
      FROM current_facts
    ) SELECT * FROM bounded WHERE "candidateIndex" <= ${maxFacts + 1}
      ORDER BY "candidateId", section, question, id`,
    [ids],
  );
  const grouped = new Map<string, CandidateApplicationFact[]>();
  for (const row of facts) {
    if (row.candidateIndex > maxFacts) throw new Error("Application answer bank exceeds its fact limit.");
    const candidateFacts = grouped.get(row.candidateId) ?? [];
    candidateFacts.push(asFact(row));
    grouped.set(row.candidateId, candidateFacts);
  }
  return grouped;
}

export async function listGlobalApplicationAnswers(staffQuestions: readonly string[] = []): Promise<GlobalApplicationAnswer[]> {
  const reviewKeys = [...new Set(staffQuestions.filter(q => typeof q === "string" && q.length <= 400).map(normalizeApplicationQuestion))];
  try {
    const rows = await query<GlobalApplicationAnswer>(
      `SELECT id, question, question_key AS "questionKey", value_kind AS "valueKind",
        answer_value AS value, source_ref AS "sourceRef", revision, state, updated_at AS "updatedAt"
       FROM global_application_answers WHERE state = 'active'
         AND (source_ref NOT LIKE '${STAFF_REVIEW_PREFIX}%' OR question_key = ANY($1::text[]))
       ORDER BY (source_ref LIKE '${STAFF_REVIEW_PREFIX}%') DESC, question_key, id LIMIT ${maxFacts + 1 + reviewKeys.length}`,
      [reviewKeys],
    );
    return Array.isArray(rows) ? rows : [];
  } catch (cause) {
    // The global answer library migration is a separate, default-off rollout.
    if ((cause as { code?: string } | null)?.code === "42P01") return [];
    throw cause;
  }
}

function mergeGlobalApplicationAnswers(
  resolved: ApprovedApplicationAnswers,
  facts: CandidateApplicationFact[],
  globalAnswers: readonly GlobalApplicationAnswer[],
  candidateId: string,
  questions: readonly string[],
): ApprovedApplicationAnswers {
  const localKeys = new Set(facts.filter(fact => fact.candidateId === candidateId &&
    fact.section !== APPLICATION_PROFILE_NOTES_SECTION).map(fact => applicationQuestionKey(fact.question)));
  const answers = { ...resolved.answers };
  const evidence = { ...resolved.evidence };
  const blocked = [...resolved.blocked];
  const rowsByKey = new Map<string, GlobalApplicationAnswer[]>();
  for (const row of globalAnswers) {
    if (row.state !== "active" || row.sourceRef?.startsWith(STAFF_REVIEW_PREFIX) || !isGlobalApplicationAnswerQuestion(row.question)) continue;
    const key = applicationQuestionKey(row.question);
    const rows = rowsByKey.get(key) ?? [];
    rows.push(row);
    rowsByKey.set(key, rows);
  }

  for (const question of questions) {
    const key = applicationQuestionKey(question);
    // Any current candidate-owned record is authoritative, including an
    // explicit unknown/declined answer, an expired fact, a draft, or conflict.
    if (localKeys.has(key)) continue;
    const matches = rowsByKey.get(key) ?? [];
    if (!matches.length) continue;
    const [first] = matches;
    if (matches.some(row => row.valueKind !== first.valueKind || JSON.stringify(row.value) !== JSON.stringify(first.value))) {
      blocked.push({ question, reason: "conflict" });
      delete answers[question];
      delete evidence[question];
      continue;
    }
    if (first.value === null) {
      blocked.push({ question, reason: "unknown" });
      continue;
    }
    answers[question] = formatApplicationFactValue(first.value);
    evidence[question] = { factId: first.id, revision: first.revision, sourceRef: "global_application_answer" };
    const blockedIndex = blocked.findIndex(item => applicationQuestionKey(item.question) === key);
    if (blockedIndex >= 0 && blocked[blockedIndex].reason === "unknown") blocked.splice(blockedIndex, 1);
  }
  return { answers, evidence, blocked };
}

export async function getApprovedApplicationAnswers(
  candidateId: string,
  jobId: string,
  questions?: readonly string[],
  purpose?: "leased_ats_preparation",
): Promise<ApprovedApplicationAnswers> {
  const [profile, saved, globalAnswers] = await Promise.all([
    loadApplicationFactProfile(candidateId),
    listCandidateApplicationFacts(candidateId),
    listGlobalApplicationAnswers(),
  ]);
  const held = contradictedAnswerIds(await openContradictions([candidateId]), saved);
  const facts = withQuestionAliases(saved.filter(fact => !held.has(fact.id)), await listQuestionAliases());
  if (!profile) throw new Error("Candidate no longer exists.");
  const requested = questions ?? [...new Set([
    ...facts.filter(fact => fact.section !== APPLICATION_PROFILE_NOTES_SECTION).map(fact => fact.question),
    ...globalAnswers.map(answer => answer.question),
  ])];
  const resolved = resolveApplicationFacts(facts, candidateId, jobId, profile, questions);
  const phone = APPLICATION_FACT_PROFILE_FIELDS.phone;
  const phoneProof = resolved.evidence[phone];
  if (purpose === "leased_ats_preparation" && phoneProof?.sourceRef.startsWith("document:")) {
    const row = facts.find(f => f.candidateId === candidateId && f.id === phoneProof.factId && f.revision === phoneProof.revision);
    if (row && verifiedImportedProfilePhone(row, profile, resolved.answers[phone])) {
      // A duplicate staff approval can sort after the import. A later failure
      // on this posting must not become a new trusted source via that import.
      const prior = facts.flatMap(f => {
        if (f.candidateId !== candidateId || f.reviewState !== "approved" || f.sourceKind !== "document" ||
            !f.sourceRef.startsWith("staff-entry:") || applicationQuestionKey(f.question) !== "phone number") return [];
        const request = f.sourceRef.match(/:worker-request:([^:]+)$/)?.[1];
        return request ? [request] : [];
      });
      const rejected = prior.some(id => !isApplicationFactUuid(id)) || (prior.length > 0 && (await query(`SELECT 1 FROM browser_worker_queue_jobs q
        WHERE q.candidate_id=$1 AND q.job_id=$2 AND q.queue_lane='ai_apply' AND q.status='needs_human'
          AND q.result->>'reason' IN ('missing_required_answers','missing_verified_contact')
          AND q.id=ANY($3::uuid[]) LIMIT 1`, [candidateId, jobId, prior])).length > 0);
      if (!rejected) resolved.evidence[phone] = { ...phoneProof, profilePhoneVerified: true };
    }
  }
  // listCandidateApplicationFacts returns the latest revision per id. It
  // also reads legacy job-scoped rows, so never infer scope from a missing
  // sameJob marker. Only a current, independently approved personal answer
  // can authorize reuse of this one complete declaration on another posting.
  const question = "Are you legally authorized to work in the United States?";
  const statement = "I am authorized to work in the United States for any employer";
  const proof = resolved.evidence[question];
  if (purpose === "leased_ats_preparation" && proof && resolved.answers[question] === statement &&
      /^(?:document:staff-entry:|candidate_attested:)\S/.test(proof.sourceRef)) {
    const rows = facts.filter(fact => fact.candidateId === candidateId && fact.section !== APPLICATION_PROFILE_NOTES_SECTION &&
      fact.reviewState !== "revoked" && applicationQuestionKey(fact.question) === applicationQuestionKey(question));
    const [row] = rows;
    if (rows.length === 1 && row.id === proof.factId && row.revision === proof.revision && row.jobId === null &&
        row.question === question && row.value === statement && row.reviewState === "approved" && row.disposition === "known") {
      resolved.evidence[question] = { ...proof, candidateWide: true };
    }
  }
  if (purpose === "leased_ats_preparation") {
    for (const [label, evidence] of Object.entries(resolved.evidence)) {
      const compensation = facts.find(row => row.candidateId === candidateId && row.id === evidence.factId &&
        row.revision === evidence.revision && row.jobId === null && row.reviewState === "approved" &&
        row.disposition === "known" && row.valueKind === "text" && row.value === resolved.answers[label] &&
        compensationExpectationQuestion(row.question));
      if (compensationExpectationQuestion(label) && compensation &&
          /^(?:document:staff-entry:|candidate_attested:)\S/.test(evidence.sourceRef)) {
        resolved.evidence[label] = { ...evidence, candidateWide: true };
      }
      // Asked about one application, but approved by staff for every job.
      const everyJob = everyJobQuestion(label) && facts.find(row => row.candidateId === candidateId && row.id === evidence.factId &&
        row.revision === evidence.revision && row.jobId === null && row.reviewState === "approved" && row.disposition === "known");
      if (everyJob && /^(?:document:staff-entry:|candidate_attested:)\S/.test(evidence.sourceRef)) {
        resolved.evidence[label] = { ...evidence, candidateWide: true };
      }
      const key = travelQuestionKey(label);
      const answer = travelAnswerBit(resolved.answers[label]);
      if (!key || answer === undefined) continue;
      const rows = facts.filter(fact => fact.candidateId === candidateId && fact.section !== APPLICATION_PROFILE_NOTES_SECTION &&
        fact.reviewState !== "revoked" && travelQuestionKey(fact.question) === key);
      if (rows.some(row => row.id === evidence.factId && row.revision === evidence.revision) && identicalTravelAnswers(rows)) {
        resolved.evidence[label] = { ...evidence, candidateWide: true };
      }
    }
  }
  const merged = mergeGlobalApplicationAnswers(resolved, facts, globalAnswers, candidateId, requested);
  // Two saved answers that cannot both be true are not filled from anywhere else either.
  const heldKeys = new Set(saved.filter(fact => held.has(fact.id)).map(fact => applicationQuestionKey(fact.question)));
  for (const question of Object.keys(merged.answers)) {
    if (!heldKeys.has(applicationQuestionKey(question))) continue;
    delete merged.answers[question];
    delete merged.evidence[question];
    merged.blocked.push({ question, reason: "conflict" });
  }
  // An approved joke is still a joke. Ask staff again instead of sending it.
  for (const [question, answer] of Object.entries(merged.answers)) {
    if (!writtenAnswerIssue(question, answer)) continue;
    delete merged.answers[question];
    delete merged.evidence[question];
    merged.blocked.push({ question, reason: "unreviewed" });
  }
  return merged;
}

export async function getCurrentApprovedAnswerMatcherSource(
  candidateId: string,
  jobId: string,
  sourceType: "candidate_fact" | "global_answer",
  sourceId: string,
): Promise<Pick<CandidateApplicationFact, "question" | "revision" | "value" | "valueKind"> | null> {
  if (sourceType === "candidate_fact") {
    const fact = (await listCandidateApplicationFacts(candidateId)).find(item => item.id === sourceId);
    if (!fact || fact.value === null || fact.reviewState !== "approved" || fact.disposition !== "known" ||
        fact.section === APPLICATION_PROFILE_NOTES_SECTION || (fact.expiresAt && Date.parse(fact.expiresAt) <= Date.now())) return null;
    const duration = parseExperience(fact.question);
    const resolved = await getApprovedApplicationAnswers(candidateId, jobId, duration ? undefined : [fact.question]);
    if (duration && (resolved.blocked.some(f => parseExperience(f.question)?.scope === duration.scope) ||
      Object.keys(resolved.answers).filter(q => parseExperience(q)?.scope === duration.scope).length !== 1)) return null;
    const evidence = resolved.evidence[fact.question];
    if (!evidence || evidence.factId !== fact.id || evidence.revision !== fact.revision) return null;
    return { question: fact.question, revision: fact.revision, value: fact.value, valueKind: fact.valueKind };
  }
  const answer = (await listGlobalApplicationAnswers()).find(item => item.id === sourceId && item.state === "active");
  if (!answer || answer.value === null || !isGlobalApplicationAnswerQuestion(answer.question)) return null;
  const resolved = await getApprovedApplicationAnswers(candidateId, jobId, [answer.question]);
  const evidence = resolved.evidence[answer.question];
  if (!evidence || evidence.factId !== answer.id || evidence.revision !== answer.revision) return null;
  return { question: answer.question, revision: answer.revision, value: answer.value, valueKind: answer.valueKind };
}

export async function listMissingApplicationQuestions(
  candidateId: string, profile: ApplicationFactProfile, facts: CandidateApplicationFact[],
): Promise<MissingApplicationQuestion[]> {
  // Read the latest real screening observation for each application. The
  // enrollment survives revocation so re-enrolling does not lose a blocker.
  const followStaffResets = isAiApplyQueueEnabled();
  let runs: MissingQuestionRun[];
  try {
    runs = await query<MissingQuestionRun>(
      `WITH latest AS (
        SELECT DISTINCT ON (e.application_id) e.application_id, r.id, r.status, r.completed_at,
          e.job_id, j.title, r.result->'missingQuestions' AS questions
        FROM browser_worker_prepare_enrollments e
        JOIN browser_worker_prepare_runs r ON r.enrollment_id = e.id
        JOIN applications a ON a.id = e.application_id AND a.candidate_id = e.candidate_id AND a.job_id = e.job_id
        JOIN jobs j ON j.id = e.job_id
        WHERE e.candidate_id = $1 AND a.applied_at IS NULL AND j.is_active
          AND COALESCE(NULLIF(j.apply_url, ''), j.source_url) = e.job_url
          ${followStaffResets ? `AND ${noLaterStaffResetSql("r")}` : ""}
          AND r.completed_at IS NOT NULL AND (
            (r.status = 'needs_human' AND r.result->>'reason' IN
              ('missing_required_answers', 'linkedin_missing_required_answers', 'linkedin_missing_verified_contact')) OR
            (r.status = 'prepared' AND r.result->>'reason' IN ('final_review_ready', 'linkedin_final_review_ready'))
          )
        ORDER BY e.application_id, r.completed_at DESC, r.id DESC
      )
      SELECT application_id AS "applicationId", status, job_id AS "jobId", title AS "jobTitle", completed_at AS "detectedAt", questions
      FROM latest
      ORDER BY completed_at DESC, id DESC`,
      [candidateId],
    );
  } catch (cause) {
    // The answer bank can be deployed without the optional worker tables.
    if ((cause as { code?: string } | null)?.code !== "42P01") throw cause;
    runs = [];
  }
  if (process.env.BROWSER_WORKER_QUEUE_ENABLED === "true") {
    try {
      runs.push(...await query<MissingQuestionRun>(
        `SELECT DISTINCT ON (w.application_id) w.application_id AS "applicationId", w.status,
          w.job_id AS "jobId", j.title AS "jobTitle", w.completed_at AS "detectedAt",
          w.result->'missingQuestions' AS questions,
          w.result->'missingQuestionChoices' AS "choiceReports",
          ${priorAnswerRequestsSql("w")} AS "priorRequestIds",
          CASE WHEN to_jsonb(w)->>'queue_lane' = 'ai_apply' AND w.status = 'needs_human'
            AND a.ae_applied_at IS NULL AND COALESCE(a.application_stage,a.ae_stage) = 'ready_for_application'
            AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_jobs newer WHERE newer.application_id = w.application_id
              AND (newer.created_at,newer.id) > (w.created_at,w.id))
            THEN w.id END AS "currentChoiceRunId",
          (w.result->>'reason' = 'missing_required_answers') AS "requireNewApproval"
        FROM browser_worker_queue_jobs w
        JOIN applications a ON a.id = w.application_id AND a.candidate_id = w.candidate_id AND a.job_id = w.job_id
        JOIN jobs j ON j.id = w.job_id
        WHERE w.candidate_id = $1 AND a.applied_at IS NULL AND j.is_active
          AND ${answerRunUrlSql("w")} = w.job_url AND w.completed_at IS NOT NULL
          ${followStaffResets ? `AND ${noLaterStaffResetSql("w")}` : ""}
          AND ((w.status = 'needs_human' AND w.result->>'reason' IN ('missing_required_answers', 'missing_verified_contact'))
            OR (w.status = 'prepared' AND w.result->>'reason' = 'final_review_ready'))
        ORDER BY w.application_id, w.completed_at DESC, w.id DESC`,
        [candidateId],
      ));
    } catch (cause) {
      if ((cause as { code?: string } | null)?.code !== "42P01") throw cause;
    }
  }

  // Compare each observation with its own menu and run history before grouping
  // labels. A different posting's options, timestamp or correction must never
  // decide the answer for this one. Load shared defaults only once per profile.
  const questions = new Map<string, MissingApplicationQuestion>();
  const globalAnswers = runs.length ? await listGlobalApplicationAnswers() : [];
  const recordings = await verifiedContactRecordings(facts, runs.flatMap(run => Array.isArray(run.questions) ? run.questions : []));
  const seenApplications = new Set<string>();
  runs.sort((a, b) => new Date(b.detectedAt).getTime() - new Date(a.detectedAt).getTime());
  for (const run of runs) {
    if (seenApplications.has(run.applicationId)) continue;
    seenApplications.add(run.applicationId);
    if (run.status !== "needs_human" || !Array.isArray(run.questions)) continue;
    const labels = run.questions.filter((raw): raw is string => typeof raw === "string" && !!raw.trim() && raw.length <= 400);
    const reports = parseReportedQuestionChoices(run.choiceReports, labels);
    if (!reports || (reports.length && !run.currentChoiceRunId)) continue;
    const reportedAt = new Date(run.detectedAt);
    const choicesByKey = new Map(reports.map(report => [applicationQuestionKey(report.question), report]));
    const observed = new Map<string, number>();
    for (const label of labels) {
      const key = applicationQuestionKey(label);
      if (run.requireNewApproval || choicesByKey.has(key)) observed.set(key, reportedAt.getTime());
    }
    const requestIds = new Set(run.priorRequestIds ?? []);
    if (run.currentChoiceRunId) requestIds.add(run.currentChoiceRunId);
    const pending = await pendingReportedQuestions(candidateId, profile, facts, labels, observed, choicesByKey, globalAnswers, requestIds, recordings);
    for (const raw of labels) {
      if (!pending.has(raw)) continue;
      const question = run.currentChoiceRunId ? raw : raw.trim().replace(/\s+/g, " ");
      const key = applicationQuestionKey(question);
      const report = choicesByKey.get(key);
      if (report && report.question !== raw) continue;
      // Keep one direct link to the latest identical personal question. A
      // different menu or employer-specific declaration needs its own action.
      const group = !run.currentChoiceRunId ? key : portableQuestionLabel(question)
        ? JSON.stringify([key, report?.choices, report?.ambiguousChoices])
        : JSON.stringify([run.applicationId, key]);
      if (!questions.has(group)) questions.set(group, {
        jobId: run.jobId,
        ...(run.currentChoiceRunId ? { applicationId: run.applicationId, runId: run.currentChoiceRunId } : {}),
        ...(run.jobTitle ? { jobTitle: run.jobTitle } : {}),
        detectedAt: reportedAt.toISOString(), question, ...report,
      });
    }
  }
  return [...questions.values()];
}

/** Shared by Profile Overview and the ticket-scoped staff answer form. */
export async function pendingReportedQuestions(
  candidateId: string, profile: ApplicationFactProfile, facts: CandidateApplicationFact[],
  questions: string[], screeningReportedAt: ReadonlyMap<string, number>,
  choiceReports: ReadonlyMap<string, ReportedQuestionChoices> = new Map(),
  globalAnswerSnapshot?: readonly GlobalApplicationAnswer[],
  requestIds: ReadonlySet<string> = new Set(),
  reviewedContactRecordings?: ReadonlySet<string>,
): Promise<Set<string>> {
  const globalAnswers = globalAnswerSnapshot ?? await listGlobalApplicationAnswers();
  const resolved = mergeGlobalApplicationAnswers(
    resolveApplicationFacts(facts, candidateId, "", profile, questions), facts, globalAnswers, candidateId, questions,
  );
  const { answers, blocked, evidence } = resolved;
  const pending = new Set(blocked.map(block => block.question));
  if (screeningReportedAt.size === 0 && choiceReports.size === 0) return pending;
  const recordings = reviewedContactRecordings ?? await verifiedContactRecordings(facts, questions);
  const approvals = new Map(facts.filter(fact => fact.candidateId === candidateId)
    .map(fact => [`${fact.id}:${fact.revision}`, fact]));
  const globals = new Map(globalAnswers.map(answer => [`${answer.id}:${answer.revision}`, answer]));
  const pair = clearancePair(questions);
  for (const [question, source] of Object.entries(evidence)) {
    const key = applicationQuestionKey(question);
    if (!choiceReports.has(key) && (compensationAnswerIssue(question, answers[question]) || writtenAnswerIssue(question, answers[question]))) {
      pending.add(question);
      continue;
    }
    if (source.sourceRef === "global_application_answer") {
      const global = globals.get(`${source.factId}:${source.revision}`);
      const report = choiceReports.get(key);
      if (report && (!global || global.valueKind !== "option" || !exactReportedOption(report, answers[question]))) {
        pending.add(question);
        continue;
      }
      const reportedAt = screeningReportedAt.get(key);
      if (global && reportedAt !== undefined && !(Date.parse(new Date(global.updatedAt).toISOString()) > reportedAt)) pending.add(question);
      continue;
    }
    const fact = approvals.get(`${source.factId}:${source.revision}`);
    const report = choiceReports.get(key);
    // An AE may approve the same answer in a text box or a Yes/No control
    // before another portal offers it in a menu. Require a current personal
    // proof and the exact offered label. A reusable approval can also match
    // the narrow contact and punctuation aliases used by the worker.
    const priorAnswer = fact && !pair?.includes(question) &&
      priorPersonalAnswerApplies(question, answers[question], fact, profile, !!report, requestIds, recordings, facts);
    const exactPersonalAnswer = fact?.jobId === null && !pair?.includes(question) &&
      (fact.valueKind === "text" || fact.valueKind === "boolean") &&
      (normalizeApplicationQuestion(fact.question) === normalizeApplicationQuestion(question) || priorAnswer);
    const travel = travelQuestionKey(question);
    const menuAnswer = report && (travel
      ? !report.ambiguousChoices?.length && travelOptionAnswer(answers[question], report.choices)
      : exactReportedOption(report, answers[question]));
    if (report && (report.question !== question || (fact?.valueKind !== "option" && !exactPersonalAnswer) ||
        !menuAnswer)) {
      pending.add(question);
      continue;
    }
    const reportedAt = screeningReportedAt.get(key);
    if (reportedAt === undefined) continue;
    const approvedAt = fact?.reviewedAt;
    if (!approvedAt || (!(Date.parse(approvedAt) > reportedAt) && !priorAnswer)) pending.add(question);
  }
  // The worker reports both sides of one contradiction. A single correction
  // can resolve it, but only within this run and with two current personal proofs.
  if (pair) {
    const [status, level] = pair;
    const consistent = clearanceConsistency(answers[status], answers[level]);
    if (consistent === false) {
      for (const q of pair) pending.add(q);
    } else if (consistent && pair.every(q => {
      const key = applicationQuestionKey(q);
      const proof = evidence[q];
      const fact = proof && approvals.get(`${proof.factId}:${proof.revision}`);
      const report = choiceReports.get(key);
      return report?.question === q && exactReportedOption(report, answers[q]) &&
        fact?.valueKind === "option" && fact.reviewState === "approved" && fact.reviewedAt &&
        Number.isFinite(Date.parse(fact.reviewedAt)) && applicationQuestionKey(fact.question) === key &&
        Number.isFinite(screeningReportedAt.get(key)) && !blocked.some(b => b.question === q);
    }) && screeningReportedAt.get(applicationQuestionKey(status)) === screeningReportedAt.get(applicationQuestionKey(level)) &&
      pair.some(q => !pending.has(q))) {
      for (const q of pair) pending.delete(q);
    }
  }
  return pending;
}

// Profile and submission reviews update reusable knowledge. They have no
// current worker request to resume.
async function notifyApprovedFacts(candidateId: string) {
  await deliverAiApplyStaffNotices({candidates:[candidateId], answersChanged:true});
}

export type SubmissionApproval = "approved" | "kept" | "unavailable" | "invalid" | "conflict" | ExistingAnswerPrompt;

const latestActiveFact = (alias: string, candidate: string, aliases: string) =>
  `${alias}.candidate_id=${candidate} AND ${alias}.question_key=ANY(${aliases}::text[])
     AND ${alias}.section <> '${APPLICATION_PROFILE_NOTES_SECTION}' AND ${alias}.review_state <> 'revoked'
     AND NOT EXISTS (SELECT 1 FROM candidate_application_facts n WHERE n.id=${alias}.id AND n.revision>${alias}.revision)`;
// An approved, current answer whose value equals the incoming one.
const identicalFact = (alias: string, candidate: string, value: string) =>
  `${alias}.review_state='approved' AND ${alias}.disposition='known' AND ${alias}.answer_value=${value}::jsonb
     AND (${alias}.expires_at IS NULL OR ${alias}.expires_at>now())
     AND (${alias}.source_kind <> 'profile' OR EXISTS (
       SELECT 1 FROM candidates c WHERE c.id=${candidate} AND btrim(to_jsonb(c)->>${alias}.source_ref)=(${alias}.answer_value #>> '{}')))`;
const pendingRecord = (candidate: string, user: string, record: string, hash: string, removed: string) =>
  `pending AS (
      SELECT s.id, s.field_type, COALESCE(NULLIF(trim(p.display_name), ''), p.user_id::text) AS reviewer
      FROM candidate_submission_records s JOIN profiles p ON p.user_id=${user}::uuid AND p.is_active
      WHERE s.candidate_id=${candidate} AND s.id=${record} AND s.content_hash=${hash} AND s.approved_at IS NULL${removed}
      FOR UPDATE OF s
    )`;
const linkRecord = (candidate: string, user: string, fact: string) =>
  `UPDATE candidate_submission_records s SET approved_by_user_id=${user}::uuid, approved_by_name=r.reviewer,
      approved_at=now(), application_fact_id=f.id, application_fact_revision=f.revision
    FROM pending r CROSS JOIN ${fact} f WHERE s.id=r.id AND s.candidate_id=${candidate}
    RETURNING s.id`;

/**
 * Verify one recorded entry. If the library already answers the question nothing is written until
 * staff choose how to resolve it: overlap (replace), keep both, or keep the previous answer.
 * Every write runs in one statement under the candidate lock, so a stale choice cannot corrupt
 * the library; it reports "conflict" and the screen asks again.
 */
export async function approveSubmissionAnswer(
  candidateId: string, recordId: string, userId: string, resolution?: SubmissionResolution,
): Promise<SubmissionApproval> {
  // Entries removed through migration 185 can no longer be verified; before it exists none are removed.
  const removable = await dismissalColumnsReady();
  const notRemoved = (alias: string) => removable ? ` AND ${alias}dismissed_at IS NULL` : "";
  const record = await queryOne<{
    id: string; question: string; answer: string; field_type: string; field_key: string; content_hash: string;
  }>(`SELECT id, question, answer, field_type, field_key, content_hash
      FROM candidate_submission_records WHERE candidate_id=$1 AND id=$2 AND approved_at IS NULL${notRemoved("")}`,
    [candidateId, recordId]);
  if (!record) return "unavailable";
  const { draft } = submissionAnswer(record);
  if (!draft || draft.value === null || writtenAnswerIssue(draft.question, draft.value)) return "invalid";

  const aliases = applicationQuestionAliases(draft.question);
  const value = JSON.stringify(draft.value);
  const existing = await query<FactRow & { identical: boolean }>(
    `SELECT ${columns}, (${identicalFact("f", "$1", "$2")}) AS identical
       FROM candidate_application_facts f WHERE ${latestActiveFact("f", "$1", "$3")}
       ORDER BY f.id`, [candidateId, value, aliases]);
  const identical = existing.some(fact => fact.identical);
  if (existing.length && !resolution) {
    return {
      result: "exists", question: draft.question, incoming: formatApplicationFactValue(draft.value), identical,
      existing: existing.map(fact => ({
        value: fact.disposition === "known" && fact.value !== null ? formatApplicationFactValue(fact.value)
          : fact.disposition === "declined" ? "Declined" : "Unknown",
        state: fact.reviewState === "approved" ? "approved" : "draft",
      })),
    };
  }

  let changed = false;
  if (resolution === "keep_previous" && !identical) {
    // The library stays as it is and the entry leaves the list (kept in the history).
    if (!existing.length) return "conflict";
    const { rejectSubmissionAnswer } = await import("./submissionRecordService");
    return (await rejectSubmissionAnswer(candidateId, recordId, userId)) ? "kept" : "unavailable";
  }
  if (identical && (resolution === "overlap" || resolution === "keep_previous")) {
    // Same value: link the entry to the answer that already exists.
    const rows = await query<{ id: string }>(
      `WITH ${pendingRecord("$1", "$3", "$5", "$6", notRemoved("s."))},
        matching AS (SELECT f.id, f.revision FROM candidate_application_facts f
          WHERE ${latestActiveFact("f", "$1", "$4")} AND ${identicalFact("f", "$1", "$2")} ORDER BY f.id LIMIT 1)
       ${linkRecord("$1", "$3", "matching")}`,
      [candidateId, value, userId, aliases, recordId, record.content_hash]);
    if (!rows.length) return "conflict";
  } else if (resolution === "overlap" && existing.length) {
    // Replace: the new value becomes the next revision of the existing answer. Other duplicates are revoked.
    const [, rows] = await sql().transaction<{ id: string }[]>(tx => [
      tx.query("SELECT id FROM candidates WHERE id=$1 FOR UPDATE", [candidateId]),
      tx.query(
        `WITH ${pendingRecord("$1", "$5", "$7", "$8", notRemoved("s."))},
          active AS (SELECT f.* FROM candidate_application_facts f WHERE ${latestActiveFact("f", "$1", "$6")}),
          target AS (SELECT * FROM active ORDER BY (review_state='approved' AND disposition='known') DESC, id LIMIT 1),
          revoked AS (
            UPDATE candidate_application_facts f SET review_state='revoked', revoked_by_user_id=$5::uuid, revoked_at=now()
            FROM active a WHERE f.candidate_id=$1 AND f.id=a.id AND f.revision=a.revision
              AND a.id <> (SELECT id FROM target) RETURNING f.id
          ), revised AS (
            INSERT INTO candidate_application_facts (id, revision, candidate_id, job_id, section, question, question_key,
              value_kind, disposition, answer_value, source_kind, source_ref, expires_at, created_by_user_id,
              review_state, reviewed_by_user_id, reviewed_at)
            SELECT t.id, t.revision + 1, $1::uuid, t.job_id, t.section, t.question, t.question_key,
              $2, 'known', $3::jsonb, $4, $9, NULL, $5::uuid, 'approved', $5::uuid, now()
            FROM target t CROSS JOIN pending r RETURNING id, revision
          )
         ${linkRecord("$1", "$5", "revised")}`,
        [candidateId, draft.valueKind, value, draft.sourceKind, userId, aliases, recordId, record.content_hash, draft.sourceRef]),
    ]);
    if (!rows.length) return "conflict";
    changed = true;
  } else {
    // A new answer: the only one for the question (also when the answer to overlap has since gone), or kept beside the existing ones.
    const [, rows] = await sql().transaction<{ id: string }[]>(tx => [
      tx.query("SELECT id FROM candidates WHERE id=$1 FOR UPDATE", [candidateId]),
      tx.query(
        `WITH ${pendingRecord("$1", "$12", "$14", "$15", notRemoved("s."))},
          active AS (SELECT f.* FROM candidate_application_facts f WHERE ${latestActiveFact("f", "$1", "$13")}),
          created AS (
            INSERT INTO candidate_application_facts (${writeColumns}, review_state, reviewed_by_user_id, reviewed_at)
            SELECT ${writeValues}, 'approved', $12::uuid, now() FROM pending r
            WHERE (SELECT count(DISTINCT id) FROM candidate_application_facts WHERE candidate_id=$1) < ${maxFacts}
              ${existing.length ? "" : "AND NOT EXISTS (SELECT 1 FROM active)"}
            RETURNING id, revision
          )
         ${linkRecord("$1", "$12", "created")}`,
        [...draftValues(candidateId, draft, userId), aliases, recordId, record.content_hash]),
    ]);
    if (!rows.length) return "conflict";
    changed = true;
  }
  // The decision has committed. A failed notification must not invite a duplicate review.
  if (changed) await notifyApprovedFacts(candidateId).catch(() => console.error("[Submission review] Answer notification failed."));
  return "approved";
}

export async function createApplicationFactDraft(
  candidateId: string, draft: ApplicationFactDraft, userId: string, approve = false,
): Promise<CandidateApplicationFact | null> {
  if (approve && draft.section === APPLICATION_PROFILE_NOTES_SECTION) return null;
  const statement = `INSERT INTO candidate_application_facts (${writeColumns}${approve ? ", review_state, reviewed_by_user_id, reviewed_at" : ""})
     SELECT ${writeValues}${approve ? ", 'approved', $12::uuid, now()" : ""} FROM candidates WHERE id = $1
       AND (SELECT COUNT(DISTINCT id) FROM candidate_application_facts WHERE candidate_id = $1) < ${maxFacts}
       ${approve ? `AND ($11::timestamptz IS NULL OR $11::timestamptz > now())
         AND ($9 <> 'profile' OR btrim(to_jsonb(candidates)->>$10) = ($8::jsonb #>> '{}'))
         AND NOT EXISTS (
           SELECT 1 FROM candidate_application_facts f
           WHERE f.candidate_id = $1 AND f.section <> '${APPLICATION_PROFILE_NOTES_SECTION}'
             AND f.question_key = ANY($13::text[]) AND f.review_state <> 'revoked'
             AND NOT EXISTS (SELECT 1 FROM candidate_application_facts newer
               WHERE newer.id = f.id AND newer.revision > f.revision)
         )` : ""}
     RETURNING ${columns}`;
  const values = draftValues(candidateId, draft, userId);
  if (approve) values.push(applicationQuestionAliases(draft.question));
  const [, rows] = await sql().transaction<FactRow[]>(tx => [
    tx.query("SELECT id FROM candidates WHERE id = $1 FOR UPDATE", [candidateId]),
    tx.query<FactRow[]>(statement, values),
  ]);
  if (approve && rows[0]) await notifyApprovedFacts(candidateId);
  return rows[0] ? asFact(rows[0]) : null;
}

export async function reviseApplicationFact(
  candidateId: string, factId: string, expectedRevision: number, draft: ApplicationFactDraft, userId: string,
): Promise<CandidateApplicationFact | null> {
  const [, rows] = await sql().transaction<FactRow[]>(tx => [
    tx.query('SELECT id FROM candidates WHERE id=$1 FOR UPDATE',[candidateId]),
    tx.query<FactRow[]>(
    `INSERT INTO candidate_application_facts (id, revision, ${writeColumns})
     SELECT current_fact.id, current_fact.revision + 1, ${writeValues}
     FROM candidate_application_facts current_fact
     WHERE current_fact.candidate_id = $1 AND current_fact.id = $13 AND current_fact.revision = $14
       AND current_fact.question = $4
       AND NOT EXISTS (
         SELECT 1 FROM candidate_application_facts newer
         WHERE newer.id = current_fact.id AND newer.revision > current_fact.revision
       )
     ON CONFLICT (id, revision) DO NOTHING
     RETURNING ${columns}`,
    [...draftValues(candidateId, draft, userId), factId, expectedRevision],
  )]);
  return rows[0] ? asFact(rows[0]) : null;
}

export async function reviewApplicationFact(
  candidateId: string, factId: string, expectedRevision: number, action: "approve" | "revoke", userId: string,
): Promise<CandidateApplicationFact | null> {
  let questionAliases: string[] = [];
  if (action === "approve") {
    const [profile, current] = await Promise.all([
      loadApplicationFactProfile(candidateId),
      queryOne<FactRow>(
        `SELECT ${columns} FROM candidate_application_facts
         WHERE candidate_id = $1 AND id = $2 AND revision = $3`,
        [candidateId, factId, expectedRevision],
      ),
    ]);
    if (!profile || !current || current.section === APPLICATION_PROFILE_NOTES_SECTION || writtenAnswerIssue(current.question, current.value) || !profileMatchesApplicationFact(current, profile)) return null;
    questionAliases = applicationQuestionAliases(current.question);
  }
  const [, rows] = await sql().transaction<FactRow[]>(tx => [
    tx.query('SELECT id FROM candidates WHERE id=$1 FOR UPDATE',[candidateId]),
    tx.query<FactRow[]>(
    `UPDATE candidate_application_facts f SET
      ${action === "approve"
        ? "review_state = 'approved', reviewed_by_user_id = $4, reviewed_at = now()"
        : "review_state = 'revoked', revoked_by_user_id = $4, revoked_at = now()"}
     WHERE f.candidate_id = $1 AND f.id = $2 AND f.revision = $3
       AND ${action === "approve"
         ? `f.review_state = 'draft' AND (f.expires_at IS NULL OR f.expires_at > now())
            AND NOT EXISTS (
              SELECT 1 FROM candidate_application_facts duplicate
              WHERE duplicate.candidate_id = f.candidate_id AND duplicate.id <> f.id
                AND duplicate.section <> '${APPLICATION_PROFILE_NOTES_SECTION}'
                AND duplicate.question_key = ANY($5::text[]) AND duplicate.review_state <> 'revoked'
                AND NOT EXISTS (
                  SELECT 1 FROM candidate_application_facts replacement
                  WHERE replacement.id = duplicate.id AND replacement.revision > duplicate.revision
                )
            )`
         : "f.review_state <> 'revoked'"}
       AND NOT EXISTS (
         SELECT 1 FROM candidate_application_facts newer WHERE newer.id = f.id AND newer.revision > f.revision
       )
     RETURNING ${columns}`,
    action === "approve"
      ? [candidateId, factId, expectedRevision, userId, questionAliases]
      : [candidateId, factId, expectedRevision, userId],
  )]);
  const row = rows[0] ?? null;
  if (row && action === "approve") await notifyApprovedFacts(candidateId);
  return row && asFact(row);
}
