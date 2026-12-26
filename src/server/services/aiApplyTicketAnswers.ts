import { contradictedAnswerIds, openContradictions, type OpenContradiction } from "./aiApplyAgents/answerAuditHolds";
import { listQuestionAliases, withQuestionAliases, type QuestionAlias } from "./aiApplyAgents/questionAliases";
import {
  APPLICATION_PROFILE_NOTES_SECTION, applicationQuestionAliases, applicationQuestionKey,
  isApplicationFactUuid, parseApplicationFactDraft, normalizeApplicationQuestion,
} from "@/lib/candidateApplicationFacts";
import { isGlobalApplicationAnswerQuestion, STAFF_REVIEW_PREFIX, type ReusableTicketAnswer } from "@/lib/globalApplicationAnswers";
import { compensationAnswerIssue } from "@/lib/compensationAnswer";
import { writtenAnswerIssue } from "@/lib/writtenAnswer";
import { staffAnswerDefaults } from "./staffAnswerDefaults";
import { priorAnswerRequestsSql, verifiedContactRecordings } from "./reportedAnswerReuse";
import { approvedMatcherReferences } from "./aiApplyAgents/matcherReferences";
import { exactReportedOption, parseReportedQuestionChoices, type ReportedQuestionChoices } from "@/lib/applicationQuestionChoices";
import { deskDecisions, type QuestionDecision, compatibleRuns, decisionLinkCte, decisionLinks, groupScopeSql, requireDecisionLinks, type ObservedRun } from "./aiApplyQuestionGroups";
import { answerRunUrlSql, linkedStaffApprovalSql, noLaterStaffResetSql, scopedQuestionsEnabled } from "./aiApplyRecoveryEvidence";
import { deliverAiApplyStaffNotices } from "./aiApplyStaffNotifications";
import { query, queryOne, sql } from "@/server/db/neon";
import { BrowserWorkerQueueError } from "./browserWorkerQueueService";
import {
  listCandidateApplicationFacts, listCandidateApplicationFactsForCandidates, listGlobalApplicationAnswers,
  loadApplicationFactProfile, loadApplicationFactProfiles, pendingReportedQuestions, maxFacts,
} from "./candidateApplicationFactsService";
import { getAnswerMatcherSuggestionsForBatch, type AnswerMatcherBatchTask, type AnswerMatcherSourceValue } from "./aiApplyAgents/answerMatcherBatch";
import type { AiApplyAnswerMatchSuggestion } from "@/lib/aiApplyAnswerMatcher";

export type AiTicketQuestionsResult = {
  candidateId: string | null;
  questions: string[];
  decisions?: QuestionDecision[];
  /** Raw positions in the worker result; kept parallel to questions after fact filtering. */
  questionIndices?: number[];
  runId?: string;
  missingQuestionChoices?: ReportedQuestionChoices[];
  answerMatches?: AiApplyAnswerMatchSuggestion[];
  reusableAnswers?: ReusableTicketAnswer[];
};

// Choose the latest attempt before testing its status. An old block must not grant
// write access after a different PC takes the ticket or the posting changes.
const currentBlock = () => `SELECT a.candidate_id, a.job_id, q.id, q.completed_at, q.result->'missingQuestions' AS questions,
  q.result->'missingQuestionChoices' AS choice_reports, q.result->>'reason' AS reason,
  ${priorAnswerRequestsSql("q")} AS prior_request_ids,
  CASE WHEN q.result->>'reason'='missing_required_answers' THEN q.completed_at END AS screening_reported_at${groupScopeSql()}
  FROM applications a JOIN jobs j ON j.id = a.job_id
  JOIN LATERAL (SELECT * FROM browser_worker_queue_jobs WHERE application_id = a.id
    ORDER BY created_at DESC, id DESC LIMIT 1) q ON true
  WHERE a.id = $1 AND q.queue_lane = 'ai_apply' AND q.status = 'needs_human'
    AND q.result->>'reason' IN ('missing_required_answers','missing_verified_contact')
    AND ${noLaterStaffResetSql("q")}
    AND q.candidate_id = a.candidate_id AND q.job_id = a.job_id AND q.job_url = ${answerRunUrlSql()}
    AND j.is_active AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
    AND COALESCE(a.application_stage,a.ae_stage) = 'ready_for_application'`;

async function ticketQuestions(applicationId: string, assignedTo?: string) {
  const run = await queryOne<ObservedRun & {
    candidate_id: string; job_id: string; id: string; completed_at: string | Date; prior_request_ids: string[];
    questions: string[]; choice_reports: unknown; screening_reported_at: string | Date | null;
    reason: "missing_required_answers" | "missing_verified_contact";
  }>(assignedTo ? `${currentBlock()} AND a.assigned_to_user_id=$2::uuid` : currentBlock(),
    assignedTo ? [applicationId, assignedTo] : [applicationId]);
  if (!run || !Array.isArray(run.questions)) return null;
  const [profile, facts] = await Promise.all([loadApplicationFactProfile(run.candidate_id), listCandidateApplicationFacts(run.candidate_id)]);
  if (!profile) return null;
  const questionData = await deriveTicketQuestions(run, profile, facts);
  if (!questionData) return null;
  return { run, facts, ...questionData };
}

async function deriveTicketQuestions(
  run: ObservedRun & { id: string; prior_request_ids: string[]; candidate_id: string; completed_at: string | Date; questions: string[]; choice_reports: unknown;
    screening_reported_at: string | Date | null },
  profile: NonNullable<Awaited<ReturnType<typeof loadApplicationFactProfile>>>,
  facts: Awaited<ReturnType<typeof listCandidateApplicationFacts>>,
  globalAnswerSnapshot?: Awaited<ReturnType<typeof listGlobalApplicationAnswers>>,
  links?: Awaited<ReturnType<typeof decisionLinks>>,
  recordings?: ReadonlySet<string>,
  aliasSnapshot?: readonly QuestionAlias[],
  contradictionSnapshot?: readonly OpenContradiction[],
) {
  const reportedEntries: Array<{ question: string; rawIndex: number }> = [];
  const seenQuestions = new Set<string>();
  run.questions.forEach((question, rawIndex) => {
    if (typeof question !== "string" || !question.trim() || question.length > 400 || seenQuestions.has(question)) return;
    seenQuestions.add(question);
    reportedEntries.push({ question, rawIndex });
  });
  const reported = reportedEntries.map(entry => entry.question);
  const choiceReports = parseReportedQuestionChoices(run.choice_reports, reported);
  if (!choiceReports) return null;
  const choicesByKey = new Map(choiceReports.map(report => [applicationQuestionKey(report.question), report]));
  const observed = run.screening_reported_at ? new Date(run.screening_reported_at).getTime() : null;
  const screeningReportedAt = new Map<string, number>();
  if (observed !== null) for (const question of reported) screeningReportedAt.set(applicationQuestionKey(question), observed);
  for (const key of choicesByKey.keys()) screeningReportedAt.set(key, new Date(run.completed_at).getTime());
  const shared = run.scope ? [] : globalAnswerSnapshot ?? await listGlobalApplicationAnswers(reported);
  // A confirmed wording the candidate's own declaration answers is no longer asked.
  // Two answers held as contradicting are asked again until one is changed or both are kept.
  const held = contradictedAnswerIds(contradictionSnapshot ?? await openContradictions([run.candidate_id]), facts);
  const answered = withQuestionAliases(facts.filter(fact => !held.has(fact.id)), aliasSnapshot ?? await listQuestionAliases());
  const pending = await pendingReportedQuestions(run.candidate_id, profile, answered, reported, screeningReportedAt, choicesByKey,
    shared, new Set([run.id, ...(run.prior_request_ids ?? [])]), recordings);
  if (run.scope) requireDecisionLinks(run,pending,reported,profile,facts,links ?? await decisionLinks([run]));
  const pendingEntries = reportedEntries.filter(entry => pending.has(entry.question));
  const reusableAnswers = staffAnswerDefaults(run.candidate_id, profile, facts, pendingEntries, choicesByKey, shared,
    screeningReportedAt);
  return { reported, choiceReports, pending: pendingEntries.map(entry => entry.question),
    reusableAnswers,
    pendingQuestionIndices: pendingEntries.map(entry => entry.rawIndex) };
}

export async function getAiTicketQuestions(applicationId: string, assignedTo?: string) {
  const data = await ticketQuestions(applicationId, assignedTo);
  const choices = data?.choiceReports.filter(report => data.pending.includes(report.question)) ?? [];
  return { candidateId: data?.run.candidate_id ?? null, questions: data?.pending ?? [],
    ...(data?.run.scope && { candidateOnly:true }),
    ...(data && data.pending.length ? { questionIndices: data.pendingQuestionIndices } : {}),
    ...(data && data.pending.length ? { runId: data.run.id } : {}),
    ...(data?.reusableAnswers.length ? { reusableAnswers: data.reusableAnswers } : {}),
    ...(data && choices.length ? { missingQuestionChoices: choices } : {}),
  };
}

/** Return current answer-needed questions for many applications with bounded batch DB reads. */
export async function getAiTicketQuestionsForApplications(applicationIds: readonly string[], assignedTo?: string, options?: { questionsOnly?: boolean; includeResolved?: boolean }) {
  const ids = [...new Set(applicationIds.filter(id => typeof id === "string" && id.trim()))];
  if (!ids.length) return new Map<string, AiTicketQuestionsResult>();
  // Recheck ownership here in case a ticket moved between the desk list and the question read.
  const batchCurrentBlock = currentBlock().replace("WHERE a.id = $1",
    "WHERE a.id = ANY($1::uuid[])" + (assignedTo ? " AND a.assigned_to_user_id = $2::uuid" : ""));
  const runs = await query<ObservedRun & {
    application_id: string; candidate_id: string; job_id: string; id: string; completed_at: string | Date; prior_request_ids: string[];
    questions: string[]; choice_reports: unknown; screening_reported_at: string | Date | null;
    reason: "missing_required_answers" | "missing_verified_contact";
  }>(`${batchCurrentBlock.replace("SELECT a.candidate_id, a.job_id, q.id, q.completed_at, q.result->'missingQuestions' AS questions,",
    "SELECT a.id AS application_id, a.candidate_id, a.job_id, q.id, q.completed_at, q.result->'missingQuestions' AS questions,")}`,
  assignedTo ? [ids, assignedTo] : [ids]);
  const results = new Map<string, AiTicketQuestionsResult>();
  if (!runs.length) return results;

  const candidateIds = [...new Set(runs.map(run => run.candidate_id))];
  const [profiles, factsByCandidate, globalAnswers] = await Promise.all([
    loadApplicationFactProfiles(candidateIds),
    listCandidateApplicationFactsForCandidates(candidateIds),
    listGlobalApplicationAnswers(runs.flatMap(run => Array.isArray(run.questions) ? run.questions : [])),
  ]);
  const links = await decisionLinks(runs);
  const [aliases, contradictions] = await Promise.all([listQuestionAliases(), openContradictions(candidateIds)]);
  const matcherTasks: AnswerMatcherBatchTask[] = [];
  const recordings = await verifiedContactRecordings([...factsByCandidate.values()].flat(),
    runs.flatMap(run => Array.isArray(run.questions) ? run.questions : []));
  for (const run of runs) {
    const profile = profiles.get(run.candidate_id);
    const candidateFacts = factsByCandidate.get(run.candidate_id) ?? [];
    if (!profile || !Array.isArray(run.questions)) continue;
    const questionData = await deriveTicketQuestions(run, profile, candidateFacts, globalAnswers, links, recordings, aliases, contradictions);
    if (!questionData) continue;
    const choices = questionData.choiceReports.filter(report => questionData.pending.includes(report.question));
    if (!questionData.pending.length && !(options?.questionsOnly && options.includeResolved)) continue;
    results.set(run.application_id, { candidateId: run.candidate_id, questions: questionData.pending,
      questionIndices: questionData.pendingQuestionIndices, runId: run.id,
      ...(questionData.reusableAnswers.length ? { reusableAnswers: questionData.reusableAnswers } : {}),
      ...(choices.length ? { missingQuestionChoices: choices } : {}),
    });

    if (options?.questionsOnly) continue;
    const { approvedFacts, activeGlobals } = approvedMatcherReferences(
      run.candidate_id, run.job_id, profile, candidateFacts, run.scope ? [] : globalAnswers, questionData.pending);
    if (!approvedFacts.length && !activeGlobals.length) continue;
    const answerValues = new Map<string, AnswerMatcherSourceValue>();
    for (const fact of approvedFacts) answerValues.set(fact.id, { value: fact.value!, valueKind: fact.valueKind,
      question: fact.question, sourceType: "candidate_fact" });
    for (const answer of activeGlobals) answerValues.set(answer.id, { value: answer.value!, valueKind: answer.valueKind,
      question: answer.question, sourceType: "global_answer" });
    matcherTasks.push({
      applicationId: run.application_id,
      candidateId: run.candidate_id,
      runId: run.id,
      input: {
        questions: questionData.pending.map(question => {
          const report = questionData.choiceReports.find(item => item.question === question);
          return { question, ...(report ? { options: report.choices } : {}) };
        }),
        facts: approvedFacts.map(fact => ({ id: fact.id, question: fact.question, revision: fact.revision,
          valueKind: fact.valueKind, value: fact.value! })),
        globalAnswers: activeGlobals.map(answer => ({ id: answer.id, question: answer.question,
          valueKind: answer.valueKind, revision: answer.revision })),
      },
      choices,
      answerValues,
    });
  }
  deskDecisions(ids,runs,results,factsByCandidate);
  if (!matcherTasks.length) return results;
  // Suggestions are optional. A slow provider can populate the existing run cache for
  // the next desk refresh without delaying or removing the AE's answer form.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const answerMatches = await Promise.race([
      getAnswerMatcherSuggestionsForBatch(matcherTasks),
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 1500); }),
    ]);
    for (const [applicationId, matches] of answerMatches ?? []) {
      const ticket = results.get(applicationId);
      if (ticket && matches.length) results.set(applicationId, { ...ticket, answerMatches: matches });
    }
  } catch {
    // Keep the already-authorized questions. Never infer an answer from an agent failure.
  } finally {
    clearTimeout(timer);
  }
  return results;
}

// Manager-only read model. Never return raw worker results, staff IDs, source
// references, decision digests or saved answers. Old approvals remain historical.
export async function profileDecisionHistory(candidateId:string) {
  if (!scopedQuestionsEnabled()) return;
  const [recent,open]=await Promise.all([
    query<{question:string;revision:number;approved:string;affected:(number|null)[];questions:string[];
      reports:unknown;expires:string|null;source:QuestionDecision["source"]}>(`SELECT f.question,f.revision,
        to_char(l.approved_at AT TIME ZONE 'UTC','YYYY-MM-DD') AS approved,
        to_char(f.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD') AS expires,
        CASE WHEN f.source_kind='document' AND f.source_ref LIKE 'staff-entry:%' THEN 'staff' ELSE f.source_kind END AS source,
        s.result->'missingQuestions' AS questions,s.result->'missingQuestionChoices' AS reports,
        jsonb_agg(a.app_number ORDER BY a.app_number) AS affected
      FROM ai_apply_question_links l
      JOIN candidate_application_facts f ON f.candidate_id=l.candidate_id AND f.id=l.fact_id AND f.revision=l.fact_revision
      JOIN browser_worker_queue_jobs s ON s.id=l.source_request_id AND s.candidate_id=l.candidate_id
      JOIN browser_worker_queue_jobs q ON q.id=l.request_id AND q.candidate_id=l.candidate_id
      JOIN applications a ON a.id=q.application_id AND a.job_id=q.job_id AND a.candidate_id=l.candidate_id
      WHERE l.candidate_id=$1
      GROUP BY f.id,f.revision,l.approved_at,s.id
      ORDER BY l.approved_at DESC,f.id LIMIT 20`,[candidateId]),
    query<{application_id:string}>(currentBlock().replace("SELECT a.candidate_id,", "SELECT a.id AS application_id,a.candidate_id,")
      .replace("WHERE a.id = $1","WHERE a.candidate_id=$1 AND q.portal_access_id IS NOT NULL")+
      " ORDER BY q.completed_at DESC,q.id LIMIT 100",[candidateId]),
  ]);
  const results=await getAiTicketQuestionsForApplications(open.map(r=>r.application_id),undefined,{questionsOnly:true});
  const pending=[...results.values()].flatMap(row=>row.candidateId!==candidateId?[]:
    (row.decisions??[]).filter(d=>d.primary).map(({question,affected,separate,source,expiresAt})=>({
      question,affected,separate,source,expires:expiresAt?.slice(0,10)??null,
      choices:row.missingQuestionChoices?.find(c=>c.question===question)?.choices??[],
    })));
  const approved=recent.map(({question,revision,approved,expires,affected,source,questions,reports})=>({
    question,revision,approved,expires,affected,source,
    choices:Array.isArray(questions)?parseReportedQuestionChoices(reports,questions)?.find(c=>c.question===question)?.choices??[]:[],
  }));
  return {pending,approved};
}

export async function isAiRunAnswerSetReady(applicationId: string, runId: string, missedContact=false) {
  const data = await ticketQuestions(applicationId);
  if (!data || data.run.id !== runId || !data.reported.length || data.pending.length) return false;
  const keys = new Set(data.reported.map(applicationQuestionKey));
  const relevant = data.facts.filter(f => f.reviewState === "approved" && f.reviewedAt && keys.has(applicationQuestionKey(f.question)));
  if (!relevant.length) return false;
  if (missedContact && data.run.questions.length===1 && !data.choiceReports.length &&
      ["Location (City)","Phone","First Name","Last Name"].includes(data.reported[0])) {
    // The scoped poll also pins the original reset and the pre-run approved
    // revision. No profile edit or another ticket's later answer is a trigger.
    return relevant.every(f=>f.jobId===null && f.valueKind==="text" && f.disposition==="known" && f.reviewedBy &&
      Date.parse(f.reviewedAt!)<new Date(data.run.completed_at).getTime());
  }
  // A prior partial approval here does not authorize a retry when the last
  // missing answer is later saved on a different job. Use database precision
  // and require all ties to point to this exact report.
  const latest = await query<{ id: string; revision: number; linked?: boolean }>(`SELECT f.id, f.revision${data.run.scope ? ", "+linkedStaffApprovalSql("q")+" AS linked" : ""}
    FROM candidate_application_facts f JOIN browser_worker_queue_jobs q ON q.candidate_id=f.candidate_id
    WHERE q.application_id=$1 AND q.id=$2 AND f.id=ANY($3::uuid[])
      AND f.review_state='approved' AND f.reviewed_at>q.completed_at
    ORDER BY f.reviewed_at DESC FETCH FIRST 1 ROW WITH TIES`, [applicationId, runId, relevant.map(f => f.id)]);
  for (const row of latest) {
    const fact = relevant.find(f => f.id === row.id && f.revision === row.revision);
    if (!fact?.reviewedBy) return false;
    if (data.run.scope && row.linked === true) continue;
    if (fact.sourceKind === "document" && fact.sourceRef === `staff-entry:${fact.reviewedBy}:worker-request:${runId}`) continue;
    if (fact.sourceKind !== "candidate_attested" || !fact.sourceRef.startsWith("candidate-reply:")) return false;
    const threads = await query<{ question_index: number }>(`SELECT question_index FROM ai_apply_candidate_question_threads
      WHERE application_id=$1 AND request_id=$2 AND candidate_id=$3 AND active AND 'candidate-reply:'||email_communication_id::text=$4`,
    [applicationId, runId, data.run.candidate_id, fact.sourceRef]);
    if (!threads.some(thread => {
      const question = data.run.questions[thread.question_index];
      return typeof question === "string" && applicationQuestionKey(question) === applicationQuestionKey(fact.question);
    })) return false;
  }
  return latest.length > 0;
}

export async function approveAiTicketAnswer(applicationId: string, actor: string, input: unknown, matchDecision?: {
  suggestionId: string;
  matchIndex: number;
  sourceType: "candidate_fact" | "global_answer";
  sourceId: string;
}, internalProvenance?: { sourceKind: "candidate_attested"; sourceRef: string }, requireAssignment = false) {
  if (internalProvenance && !/^candidate-reply:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(internalProvenance.sourceRef)) {
    throw new BrowserWorkerQueueError(400,"Candidate-attested provenance must bind one inbound message ID.");
  }
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !["question", "valueType", "answer", "runId", "applyGlobally", "answerDraftId"].includes(key))) {
    throw new BrowserWorkerQueueError(400, "Provide a question and a typed answer.");
  }
  const body = input as Record<string, unknown>;
  if (body.applyGlobally !== undefined && typeof body.applyGlobally !== "boolean") {
    throw new BrowserWorkerQueueError(400, "Choose whether to reuse this answer for all candidates.");
  }
  const applyGlobally = body.applyGlobally === true;
  if (applyGlobally && (requireAssignment || matchDecision || internalProvenance)) {
    throw new BrowserWorkerQueueError(400, "Only an explicit manager approval can share this answer.");
  }
  const draftId = body.answerDraftId;
  if (draftId !== undefined && (!isApplicationFactUuid(draftId) || !isApplicationFactUuid(body.runId) ||
      matchDecision || internalProvenance)) {
    throw new BrowserWorkerQueueError(400, "Save a reviewed draft only for its current worker run.");
  }
  const data = await ticketQuestions(applicationId, requireAssignment ? actor : undefined);
  if (!data || typeof body.question !== "string" || !data.pending.includes(body.question)) {
    throw new BrowserWorkerQueueError(409, "This ticket no longer needs that answer. Refresh the ticket.");
  }
  const { run } = data;
  if (run.scope && (applyGlobally || matchDecision?.sourceType==="global_answer")) {
    throw new BrowserWorkerQueueError(400,"Grouped decisions can use only this candidate’s answers.");
  }
  const reviewOnly = !isGlobalApplicationAnswerQuestion(body.question);
  const choiceReport = data.choiceReports.find(report => report.question === body.question);
  if ((choiceReport || body.runId !== undefined) && (!isApplicationFactUuid(body.runId) || body.runId.toLowerCase() !== run.id)) {
    throw new BrowserWorkerQueueError(409, "These choices belong to an earlier run. Refresh the ticket.");
  }
  const selectedOption = choiceReport ? exactReportedOption(choiceReport, body.answer) : undefined;
  if (choiceReport && (body.valueType !== "option" || !selectedOption)) {
    throw new BrowserWorkerQueueError(400, "Choose one of the unambiguous options offered for this question.");
  }
  const compensationIssue = !choiceReport && compensationAnswerIssue(body.question, body.answer);
  if (compensationIssue) throw new BrowserWorkerQueueError(400, compensationIssue);
  const writtenIssue = !choiceReport && typeof body.question === "string" && writtenAnswerIssue(body.question, body.answer);
  if (writtenIssue) throw new BrowserWorkerQueueError(400, writtenIssue);
  const defaultSection = run.reason === "missing_verified_contact" ? "Contact" : "Screening";
  const draft = parseApplicationFactDraft({ section: defaultSection, question: body.question, disposition: "known",
    valueKind: body.valueType, value: selectedOption ?? body.answer,
    sourceKind: internalProvenance?.sourceKind ?? "document",
    sourceRef: internalProvenance?.sourceRef ?? `staff-entry:${actor}:worker-request:${run.id}` });
  if (!draft) throw new BrowserWorkerQueueError(400, "The answer does not match the selected value type.");
  const aliases = applicationQuestionAliases(draft.question);
  const active = data.facts.filter(f => f.section !== APPLICATION_PROFILE_NOTES_SECTION && f.reviewState !== "revoked" &&
    applicationQuestionKey(f.question) === applicationQuestionKey(draft.question));
  if (active.length > 1 || active.some(f => f.disposition === "declined")) {
    throw new BrowserWorkerQueueError(409, "Review this candidate’s conflicting or declined answers in Profile Overview.");
  }
  const previous = active[0];
  // Recheck the AE under the application row lock. A reassignment between opening
  // the form and saving must not write a fact or consume an agent suggestion.
  const saveBlock = requireAssignment ? `${currentBlock()} AND a.assigned_to_user_id=$13::uuid` : currentBlock();
  // A draft may be open in an AE's browser when the cited approval changes.
  // Revalidate the server-side sources in the same statement as the write.
  const currentDraft = draftId ? (await import("./aiApplyAgents/aiApplySuggestionDesk")).currentAnswerDraft : "";
  const draftCheck = (param: "$22" | "$24") => draftId ? ` AND EXISTS (
    SELECT 1 FROM ai_apply_agent_suggestions s JOIN applications app ON app.id=s.application_id
    WHERE app.id=a.id AND s.id=${param}::uuid AND s.source_request_id=q.id
      AND s.automation_id='ai_apply_answer_drafter' AND s.kind='answer_draft'
      AND s.status='accepted' AND s.decided_by=$13::uuid AND s.payload->>'question'=$4
      AND ${currentDraft}
  )` : "";
  const links = run.scope ? await compatibleRuns(run,draft.question,currentBlock()) : [];
  if (run.scope && !links.length) throw new BrowserWorkerQueueError(409,"This question has changed. Refresh before approving.");
  const linkParams = links.length ? [JSON.stringify(links)] : [];
  const candidateSaveSql = `WITH ticket AS (${saveBlock}${draftCheck("$22")}), latest AS (
        SELECT DISTINCT ON (id) id, revision, review_state, disposition FROM candidate_application_facts
        WHERE candidate_id = $2 AND section <> $12 AND question_key = ANY($11::text[]) ORDER BY id, revision DESC
      ), active AS (SELECT * FROM latest WHERE review_state <> 'revoked'), candidate_insert AS (
      INSERT INTO candidate_application_facts (id, revision, candidate_id, job_id, section, question, question_key,
        value_kind, disposition, answer_value, source_kind, source_ref, created_by_user_id, review_state, reviewed_by_user_id, reviewed_at)
        SELECT COALESCE($8::uuid,gen_random_uuid()), COALESCE($9::integer,0)+1, ticket.candidate_id, NULL,
        $16,$15,$5,$6,'known',$7::jsonb,$21,$10,$13::uuid,'approved',$13::uuid,now()
      FROM ticket WHERE ticket.candidate_id=$2 AND ticket.id=$3 AND ticket.questions ? $4
        AND ticket.choice_reports IS NOT DISTINCT FROM $14::jsonb
        AND ($17::uuid IS NULL OR NOT EXISTS (SELECT FROM ai_apply_answer_match_decisions
          WHERE suggestion_id=$17::uuid AND match_index=$18::smallint))
        AND ((CAST($8 AS uuid) IS NULL AND NOT EXISTS (SELECT FROM active) AND
          (SELECT COUNT(DISTINCT id) FROM candidate_application_facts WHERE candidate_id=$2) < ${maxFacts})
          OR ((SELECT count(*) FROM active)=1 AND EXISTS (
            SELECT FROM active WHERE id=$8 AND revision=$9 AND disposition <> 'declined')))
      ON CONFLICT (id,revision) DO NOTHING RETURNING id,revision
      )${links.length ? decisionLinkCte(draftId ? "$23" : "$22") : ""}, match_decision AS (
        INSERT INTO ai_apply_answer_match_decisions(suggestion_id,match_index,source_type,source_id,decided_by)
        SELECT $17::uuid,$18::smallint,$19,$20::uuid,$13::uuid FROM candidate_insert WHERE $17::uuid IS NOT NULL
        ON CONFLICT (suggestion_id,match_index) DO NOTHING RETURNING suggestion_id
      ) SELECT id, false AS "globalApplied", false AS "globalConflict",
          EXISTS (SELECT FROM match_decision) AS "matchDecisionSaved" FROM candidate_insert`;
  const globalSaveSql = `WITH ticket AS (${saveBlock}${draftCheck("$24")}), latest AS (
        SELECT DISTINCT ON (id) id, revision, review_state, disposition FROM candidate_application_facts
        WHERE candidate_id = $2 AND section <> $12 AND question_key = ANY($11::text[]) ORDER BY id, revision DESC
      ), active AS (SELECT * FROM latest WHERE review_state <> 'revoked'),
      global_current AS MATERIALIZED (
        SELECT id,value_kind,answer_value,state FROM global_application_answers
        WHERE question_key=$17 FOR UPDATE
      ), global_conflict AS (
        SELECT 1 FROM global_current WHERE value_kind<>$6 OR answer_value IS DISTINCT FROM $7::jsonb
      ), candidate_insert AS (
      INSERT INTO candidate_application_facts (id, revision, candidate_id, job_id, section, question, question_key,
        value_kind, disposition, answer_value, source_kind, source_ref, created_by_user_id, review_state, reviewed_by_user_id, reviewed_at)
        SELECT COALESCE($8::uuid,gen_random_uuid()), COALESCE($9::integer,0)+1, ticket.candidate_id, NULL,
        $16,$15,$5,$6,'known',$7::jsonb,$22,$10,$13::uuid,'approved',$13::uuid,now()
      FROM ticket WHERE ticket.candidate_id=$2 AND ticket.id=$3 AND ticket.questions ? $4
        AND ticket.choice_reports IS NOT DISTINCT FROM $14::jsonb
        AND ($18::uuid IS NULL OR NOT EXISTS (SELECT FROM ai_apply_answer_match_decisions
          WHERE suggestion_id=$18::uuid AND match_index=$19::smallint))
        AND ((CAST($8 AS uuid) IS NULL AND NOT EXISTS (SELECT FROM active) AND
          (SELECT COUNT(DISTINCT id) FROM candidate_application_facts WHERE candidate_id=$2) < ${maxFacts})
          OR ((SELECT count(*) FROM active)=1 AND EXISTS (
            SELECT FROM active WHERE id=$8 AND revision=$9 AND disposition <> 'declined')))
      ON CONFLICT (id,revision) DO NOTHING RETURNING id,revision
      )${links.length ? decisionLinkCte(draftId ? "$25" : "$24") : ""}, match_decision AS (
        INSERT INTO ai_apply_answer_match_decisions(suggestion_id,match_index,source_type,source_id,decided_by)
        SELECT $18::uuid,$19::smallint,$20,$21::uuid,$13::uuid FROM candidate_insert WHERE $18::uuid IS NOT NULL
        ON CONFLICT (suggestion_id,match_index) DO NOTHING RETURNING suggestion_id
      ), global_saved AS (
        INSERT INTO global_application_answers
          (question,question_key,value_kind,answer_value,source_ref,revision,state,created_by_user_id,updated_by_user_id)
        SELECT $4,$17,$6,$7::jsonb,$23,1,'active',$13::uuid,$13::uuid FROM candidate_insert
        WHERE NOT EXISTS (SELECT FROM global_conflict)
        ON CONFLICT (question_key) DO UPDATE SET
          revision=global_application_answers.revision+1,state='active',updated_by_user_id=EXCLUDED.updated_by_user_id,updated_at=now(),
          source_ref=EXCLUDED.source_ref,question=EXCLUDED.question
        WHERE (global_application_answers.state='revoked' OR
          (EXCLUDED.source_ref LIKE '${STAFF_REVIEW_PREFIX}%' AND global_application_answers.source_ref NOT LIKE '${STAFF_REVIEW_PREFIX}%'))
          AND global_application_answers.value_kind=EXCLUDED.value_kind
          AND global_application_answers.answer_value=EXCLUDED.answer_value
        RETURNING id,revision,question,question_key,value_kind,answer_value,source_ref
      ), global_event AS (
        INSERT INTO global_application_answer_events
          (answer_id,revision,action,question,question_key,value_kind,answer_value,source_ref,actor_user_id)
        SELECT id,revision,CASE WHEN revision=1 THEN 'created' ELSE 'updated' END,
          question,question_key,value_kind,answer_value,source_ref,$13::uuid FROM global_saved
        RETURNING id
      ) SELECT (SELECT id FROM candidate_insert LIMIT 1) AS id,
          (EXISTS (SELECT FROM candidate_insert) AND NOT EXISTS (SELECT FROM global_conflict)) AS "globalApplied",
          (EXISTS (SELECT FROM candidate_insert) AND EXISTS (SELECT FROM global_conflict)) AS "globalConflict",
          EXISTS (SELECT FROM match_decision) AS "matchDecisionSaved"`;
  const saveParams = [applicationId, run.candidate_id, run.id, draft.question, applicationQuestionKey(draft.question), draft.valueKind,
    JSON.stringify(draft.value), previous?.id ?? null, previous?.revision ?? null, draft.sourceRef, aliases,
    APPLICATION_PROFILE_NOTES_SECTION, actor, run.choice_reports == null ? null : JSON.stringify(run.choice_reports),
    previous?.question ?? draft.question, previous?.section ?? draft.section];
  const matchParams = [matchDecision?.suggestionId ?? null, matchDecision?.matchIndex ?? null,
    matchDecision?.sourceType ?? null, matchDecision?.sourceId ?? null];
  const candidateSaveParams = [...saveParams, ...matchParams, draft.sourceKind, ...(draftId ? [draftId] : []), ...linkParams];
  const globalSaveParams = [...saveParams, reviewOnly ? normalizeApplicationQuestion(draft.question) : applicationQuestionKey(draft.question),
    ...matchParams, draft.sourceKind, reviewOnly ? STAFF_REVIEW_PREFIX + draft.sourceRef : draft.sourceRef,
    ...(draftId ? [draftId] : []), ...linkParams];
  const save = (queryText: string, params: unknown[]) => sql().transaction<{ id: string | null; globalApplied: boolean; globalConflict: boolean; matchDecisionSaved: boolean }[]>(tx => [
    tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0)) WHERE $2::boolean",
      [`answer-match:${matchDecision?.suggestionId ?? ""}:${matchDecision?.matchIndex ?? ""}`, !!matchDecision]),
    tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0)) WHERE $2::boolean", [applicationQuestionKey(draft.question), applyGlobally]),
    tx.query("SELECT id FROM applications WHERE id = $1 FOR UPDATE", [applicationId]),
    tx.query("SELECT id FROM candidates WHERE id = $1 FOR UPDATE", [run.candidate_id]),
    tx.query<{ id: string | null; globalApplied: boolean; globalConflict: boolean }[]>(queryText, params),
  ]);
  let resultRows: { id: string | null; globalApplied: boolean; globalConflict: boolean; matchDecisionSaved: boolean }[];
  let globalUnavailable = false;
  try {
    const [, , , , rows] = await save(applyGlobally ? globalSaveSql : candidateSaveSql,
      applyGlobally ? globalSaveParams : candidateSaveParams);
    resultRows = rows;
  } catch (cause) {
    if (!applyGlobally || (cause as { code?: string } | null)?.code !== "42P01") throw cause;
    // Keep the candidate-scoped answer even if the optional global-library
    // migration has not been enabled on this deployment yet.
    const [, , , , rows] = await save(candidateSaveSql, candidateSaveParams);
    resultRows = rows;
    globalUnavailable = true;
  }
  const saved = resultRows[0];
  if (!saved?.id) throw new BrowserWorkerQueueError(409, "The ticket or answer changed. Refresh before approving.");
  if (matchDecision && !saved.matchDecisionSaved) {
    throw new BrowserWorkerQueueError(409, "This answer suggestion was already decided. Refresh the ticket.");
  }
  await deliverAiApplyStaffNotices({candidates:[run.candidate_id], answersChanged:true});
  const { afterAiAnswerApproval } = await import('./aiApplyStaffRecovery');
  await afterAiAnswerApproval(run.candidate_id,actor,{applicationId, runId:run.id});
  return { approved: true, ...(applyGlobally ? { globalApplied: saved.globalApplied,
    ...(saved.globalConflict ? { globalConflict: true } : {}), ...(globalUnavailable ? { globalUnavailable: true } : {}) } : {}) };
}
