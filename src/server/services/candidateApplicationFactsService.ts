import {
  APPLICATION_FACT_PROFILE_FIELDS,
  APPLICATION_PROFILE_NOTES_SECTION,
  applicationQuestionAliases,
  applicationQuestionKey,
  formatApplicationFactValue,
  profileMatchesApplicationFact,
  resolveApplicationFacts,
  type ApplicationFactDraft,
  type ApplicationFactProfile,
  type ApprovedApplicationAnswers,
  type CandidateApplicationFact,
} from "@/lib/candidateApplicationFacts";
import { isGlobalApplicationAnswerQuestion } from "@/lib/globalApplicationAnswers";
import { exactReportedOption, parseReportedQuestionChoices, type ReportedQuestionChoices } from "@/lib/applicationQuestionChoices";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { pinnedJobUrlSql } from "./browserWorkerEmployerPolicy";
import { noLaterStaffResetSql } from "./aiApplyRecoveryEvidence";
import { query, queryOne, sql } from "@/server/db/neon";
import { deliverAiApplyStaffNotices } from "./aiApplyStaffNotifications";

const maxFacts = 500;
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
  return [
    candidateId, null, draft.section, draft.question, applicationQuestionKey(draft.question),
    draft.valueKind, draft.disposition, draft.value === null ? null : JSON.stringify(draft.value),
    draft.sourceKind, draft.sourceRef, draft.expiresAt, userId,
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
): Promise<CandidateApplicationFact[]> {
  const facts = await query<FactRow>(
    `SELECT * FROM (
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

export async function listGlobalApplicationAnswers(): Promise<GlobalApplicationAnswer[]> {
  try {
    const rows = await query<GlobalApplicationAnswer>(
      `SELECT id, question, question_key AS "questionKey", value_kind AS "valueKind",
        answer_value AS value, source_ref AS "sourceRef", revision, state, updated_at AS "updatedAt"
       FROM global_application_answers WHERE state = 'active'
       ORDER BY question_key, id LIMIT ${maxFacts + 1}`,
      [],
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
    if (row.state !== "active" || !isGlobalApplicationAnswerQuestion(row.question)) continue;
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
): Promise<ApprovedApplicationAnswers> {
  const [profile, facts, globalAnswers] = await Promise.all([
    loadApplicationFactProfile(candidateId),
    listCandidateApplicationFacts(candidateId),
    listGlobalApplicationAnswers(),
  ]);
  if (!profile) throw new Error("Candidate no longer exists.");
  const requested = questions ?? [...new Set([
    ...facts.filter(fact => fact.section !== APPLICATION_PROFILE_NOTES_SECTION).map(fact => fact.question),
    ...globalAnswers.map(answer => answer.question),
  ])];
  const resolved = resolveApplicationFacts(facts, candidateId, jobId, profile, questions);
  return mergeGlobalApplicationAnswers(resolved, facts, globalAnswers, candidateId, requested);
}

export async function getCurrentApprovedAnswerMatcherSource(
  candidateId: string,
  jobId: string,
  sourceType: "candidate_fact" | "global_answer",
  sourceId: string,
): Promise<{ value: CandidateApplicationFact["value"]; valueKind: CandidateApplicationFact["valueKind"] } | null> {
  if (sourceType === "candidate_fact") {
    const fact = (await listCandidateApplicationFacts(candidateId)).find(item => item.id === sourceId);
    if (!fact || fact.value === null || fact.reviewState !== "approved" || fact.disposition !== "known" ||
        fact.section === APPLICATION_PROFILE_NOTES_SECTION || (fact.expiresAt && Date.parse(fact.expiresAt) <= Date.now())) return null;
    const resolved = await getApprovedApplicationAnswers(candidateId, jobId, [fact.question]);
    const evidence = resolved.evidence[fact.question];
    if (!evidence || evidence.factId !== fact.id || evidence.revision !== fact.revision) return null;
    return { value: fact.value, valueKind: fact.valueKind };
  }
  const answer = (await listGlobalApplicationAnswers()).find(item => item.id === sourceId && item.state === "active");
  if (!answer || answer.value === null || !isGlobalApplicationAnswerQuestion(answer.question)) return null;
  const resolved = await getApprovedApplicationAnswers(candidateId, jobId, [answer.question]);
  const evidence = resolved.evidence[answer.question];
  if (!evidence || evidence.factId !== answer.id || evidence.revision !== answer.revision) return null;
  return { value: answer.value, valueKind: answer.valueKind };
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
          AND ${pinnedJobUrlSql("w")} = w.job_url AND w.completed_at IS NOT NULL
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

  const questions = new Map<string, MissingApplicationQuestion>();
  const screeningReportedAt = new Map<string, number>();
  const visibleChoiceRows: MissingApplicationQuestion[] = [];
  const currentChoiceKeys = new Set<string>();
  const seenApplications = new Set<string>();
  runs.sort((a, b) => new Date(b.detectedAt).getTime() - new Date(a.detectedAt).getTime());
  for (const run of runs) {
    if (seenApplications.has(run.applicationId)) continue;
    seenApplications.add(run.applicationId);
    if (run.status !== "needs_human" || !Array.isArray(run.questions)) continue;
    const labels = run.questions.filter((raw): raw is string => typeof raw === "string" && !!raw.trim() && raw.length <= 400);
    const reports = parseReportedQuestionChoices(run.choiceReports, labels);
    if (!reports || (reports.length && !run.currentChoiceRunId)) continue;
    const reportsByLabel = new Map(reports.map(report => [report.question, report]));
    const reportedAt = new Date(run.detectedAt);
    if (reports.length && run.currentChoiceRunId) {
      const choicesByKey = new Map(reports.map(report => [applicationQuestionKey(report.question), report]));
      const choicesReportedAt = new Map([...choicesByKey.keys()].map(key => [key, reportedAt.getTime()]));
      const pending = await pendingReportedQuestions(candidateId, profile, facts, [...reportsByLabel.keys()], choicesReportedAt, choicesByKey);
      for (const [key, report] of choicesByKey) {
        currentChoiceKeys.add(key);
        if (!pending.has(report.question)) continue;
        visibleChoiceRows.push({
          applicationId: run.applicationId, runId: run.currentChoiceRunId, jobId: run.jobId,
          ...(run.jobTitle ? { jobTitle: run.jobTitle } : {}),
          detectedAt: reportedAt.toISOString(), question: report.question, choices: report.choices,
          ...(report.ambiguousChoices ? { ambiguousChoices: report.ambiguousChoices } : {}),
        });
      }
    }
    for (const raw of labels) {
      if (reportsByLabel.has(raw)) continue;
      const question = raw.trim().replace(/\s+/g, " ");
      const key = applicationQuestionKey(question);
      // The form can reject an existing approved value (for example an option
      // the employer does not offer). That earlier approval cannot clear the report.
      if (run.requireNewApproval && !screeningReportedAt.has(key)) {
        screeningReportedAt.set(key, reportedAt.getTime());
      }
      if (!questions.has(key)) {
        questions.set(key, {
          jobId: run.jobId,
          ...(run.jobTitle ? { jobTitle: run.jobTitle } : {}),
          detectedAt: reportedAt.toISOString(), question,
        });
      }
    }
  }

  const entries = [...questions.entries()].filter(([key]) => !currentChoiceKeys.has(key)).map(([, entry]) => entry);
  const pending = await pendingReportedQuestions(candidateId, profile, facts, entries.map(entry => entry.question), screeningReportedAt);
  return [...visibleChoiceRows, ...entries.filter(entry => pending.has(entry.question))]
    .sort((a, b) => b.detectedAt.localeCompare(a.detectedAt));
}

/** Shared by Profile Overview and the ticket-scoped staff answer form. */
export async function pendingReportedQuestions(
  candidateId: string, profile: ApplicationFactProfile, facts: CandidateApplicationFact[],
  questions: string[], screeningReportedAt: ReadonlyMap<string, number>,
  choiceReports: ReadonlyMap<string, ReportedQuestionChoices> = new Map(),
  globalAnswerSnapshot?: readonly GlobalApplicationAnswer[],
): Promise<Set<string>> {
  const globalAnswers = globalAnswerSnapshot ?? await listGlobalApplicationAnswers();
  const resolved = mergeGlobalApplicationAnswers(
    resolveApplicationFacts(facts, candidateId, "", profile, questions), facts, globalAnswers, candidateId, questions,
  );
  const { answers, blocked, evidence } = resolved;
  const pending = new Set(blocked.map(block => block.question));
  if (screeningReportedAt.size === 0 && choiceReports.size === 0) return pending;
  const approvals = new Map(facts.filter(fact => fact.candidateId === candidateId)
    .map(fact => [`${fact.id}:${fact.revision}`, fact]));
  const globals = new Map(globalAnswers.map(answer => [`${answer.id}:${answer.revision}`, answer]));
  for (const [question, source] of Object.entries(evidence)) {
    const key = applicationQuestionKey(question);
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
    if (report && (fact?.valueKind !== "option" || !exactReportedOption(report, answers[question]))) {
      pending.add(question);
      continue;
    }
    const reportedAt = screeningReportedAt.get(key);
    if (reportedAt === undefined) continue;
    const approvedAt = fact?.reviewedAt;
    if (!approvedAt || !(Date.parse(approvedAt) > reportedAt)) pending.add(question);
  }
  return pending;
}

async function notifyApprovedFacts(candidateId: string,actor: string) {
  await deliverAiApplyStaffNotices({candidates:[candidateId], answersChanged:true});
  const { afterAiAnswerApproval } = await import('./aiApplyStaffRecovery');
  await afterAiAnswerApproval(candidateId,actor);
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
  if (approve && rows[0]) await notifyApprovedFacts(candidateId,userId);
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
    if (!profile || !current || current.section === APPLICATION_PROFILE_NOTES_SECTION || !profileMatchesApplicationFact(current, profile)) return null;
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
  if (row && action === "approve") await notifyApprovedFacts(candidateId,userId);
  return row && asFact(row);
}
