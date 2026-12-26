import { writtenAnswerIssue } from "@/lib/writtenAnswer";
import { query, sql } from "@/server/db/neon";
import { candidateTeamEligibleSql } from "./candidateApplicationTeam";
import { answerRunUrlSql, noLaterStaffResetSql } from "./aiApplyRecoveryEvidence";
import { parseReportedQuestionChoices, exactReportedOption } from "@/lib/applicationQuestionChoices";
import {
  applicationQuestionKey, applicationQuestionAliases, APPLICATION_PROFILE_NOTES_SECTION,
  isApplicationFactUuid, parseApplicationFactDraft, resolveApplicationFacts, type CandidateApplicationFact,
} from "@/lib/candidateApplicationFacts";
import { BrowserWorkerQueueError } from "./browserWorkerQueueService";
import {
  listCandidateApplicationFactsForCandidates, loadApplicationFactProfiles, listGlobalApplicationAnswers, maxFacts,
} from "./candidateApplicationFactsService";
import { staffAnswerDefaults } from "./staffAnswerDefaults";

type Viewer = { actor: string; manager: boolean };
type Observation = {
  id: string; candidateId: string; candidateName: string; question: string;
  isAnswered: boolean; jobId: string; jobTitle: string | null; detectedAt: string | Date;
  choiceReport: unknown; live: boolean;
};

// A ticket assignment is limited to that ticket. Once it is deleted the
// candidate's current team or a manager can still resolve the observation.
const access = `($2::boolean OR EXISTS (
    SELECT 1 FROM applications a WHERE a.id=h.application_id AND a.candidate_id=h.candidate_id
      AND a.job_id=h.job_id AND a.assigned_to_user_id=$1::uuid
  ) OR EXISTS (
    SELECT 1 FROM candidate_application_team t JOIN profiles p ON p.user_id=t.user_id
      WHERE t.candidate_id=h.candidate_id AND t.user_id=$1::uuid AND ${candidateTeamEligibleSql("t","p")}
  ))`;

// Active ticket questions continue to use the run-bound approval path.
const live = () => `(h.source='queue_missing' AND EXISTS (
    SELECT 1 FROM browser_worker_queue_jobs q
    JOIN applications a ON a.id=q.application_id AND a.job_id=q.job_id AND a.candidate_id=q.candidate_id
    JOIN jobs j ON j.id=q.job_id
    WHERE q.id=h.request_id AND q.application_id=h.application_id AND q.candidate_id=h.candidate_id
      AND q.queue_lane='ai_apply' AND q.status='needs_human' AND j.is_active
      AND q.job_url=${answerRunUrlSql()} AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
      AND COALESCE(a.application_stage,a.ae_stage)='ready_for_application'
      AND ${noLaterStaffResetSql("q")}
      AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_jobs n WHERE n.application_id=q.application_id
        AND (n.created_at,n.id)>(q.created_at,q.id))
  ))`;

async function observations(viewer: Viewer, candidateId?: string) {
  try {
    return await query<Observation>(
      `SELECT h.id,h.candidate_id AS "candidateId",c.name AS "candidateName",h.question,h.job_id AS "jobId",
          h.job_title AS "jobTitle",h.detected_at AS "detectedAt",h.choice_report AS "choiceReport",
          h.is_answered AS "isAnswered",${live()} AS live
        FROM candidate_portal_questions h JOIN candidates c ON c.id=h.candidate_id
        WHERE ($3::uuid IS NULL OR h.candidate_id=$3) AND ${access}
        ORDER BY h.detected_at DESC,h.id DESC`,
      [viewer.actor,viewer.manager,candidateId ?? null],
    );
  } catch (error) {
    // The candidate answer bank is independently deployable before migration 198.
    if ((error as {code?:string}).code === "42P01") return [];
    throw error;
  }
}

function unanswered(rows: Observation[], facts: readonly CandidateApplicationFact[]) {
  const seen = new Set(rows.filter(row => row.live).map(row => applicationQuestionKey(row.question)));
  for (const fact of facts) {
    if (fact.section !== APPLICATION_PROFILE_NOTES_SECTION && fact.reviewState !== "revoked") {
      // Active candidate answers and drafts have their own review controls.
      seen.add(applicationQuestionKey(fact.question));
    }
  }
  return rows.flatMap(row => {
    const key = applicationQuestionKey(row.question);
    if (!key || seen.has(key)) return [];
    const choices = parseReportedQuestionChoices(row.choiceReport ? [row.choiceReport] : [], [row.question]);
    if (!choices) return [];
    seen.add(key);
    const { choiceReport: _report, live: _live, ...safe } = row;
    return [{...safe, detectedAt: new Date(row.detectedAt).toISOString(), ...choices[0]}];
  });
}

export async function profileHistoryQuestions(actor: string, candidateId: string, facts: CandidateApplicationFact[]) {
  const rows = await observations({ actor,manager:true }, candidateId);
  return unanswered(rows, facts).map(({jobId,jobTitle,detectedAt,question,choices,ambiguousChoices}) => ({
    historical: true, jobId, ...(jobTitle ? { jobTitle } : {}), detectedAt, question,
    ...(choices ? { choices, ...(ambiguousChoices ? { ambiguousChoices } : {}) } : {}),
  }));
}

export async function portalQuestionDesk(viewer: Viewer, candidateId?: string) {
  const rows = await observations(viewer,candidateId);
  const grouped = new Map<string,Observation[]>();
  for (const row of rows) {
    const group = grouped.get(row.candidateId) ?? [];
    group.push(row);
    grouped.set(row.candidateId,group);
  }
  const onFile: Array<{id:string;candidateName:string;question:string;jobTitle:string|null;approved:boolean}> = [];
  if (!grouped.size) return {questions:[],onFile};
  const ids = [...grouped.keys()];
  const [allFacts, profiles, defaults] = await Promise.all([
    listCandidateApplicationFactsForCandidates(ids), loadApplicationFactProfiles(ids),
    listGlobalApplicationAnswers(rows.map(row => row.question)),
  ]);
  const questions = ids.flatMap(id => {
    const facts = allFacts.get(id) ?? [];
    const history = grouped.get(id)!;
    const pending = unanswered(history, facts);
    // Keep answered labels discoverable without exposing profile values.
    const current = resolveApplicationFacts(facts, id, "", profiles.get(id) ?? {}, history.map(row => row.question));
    const displayed = new Set<string>();
    for (const row of history) {
      const key = applicationQuestionKey(row.question);
      if (displayed.has(key)) continue;
      const local = facts.filter(fact => fact.section !== APPLICATION_PROFILE_NOTES_SECTION &&
        fact.reviewState !== "revoked" && applicationQuestionKey(fact.question) === key);
      if (!local.length) continue;
      displayed.add(key);
      const approved = Object.hasOwn(current.evidence, row.question);
      onFile.push({id:row.id,candidateName:row.candidateName,question:row.question,jobTitle:row.jobTitle,approved});
    }
    const reports = new Map(pending.flatMap(q => q.choices ?
      [[applicationQuestionKey(q.question), {question:q.question,choices:q.choices,ambiguousChoices:q.ambiguousChoices}] as const] : []));
    const prefills = staffAnswerDefaults(id,profiles.get(id) ?? {},facts,pending,reports,defaults);
    return pending.map(q => ({...q, reusableAnswer:prefills.find(p => p.question === q.question)}));
  });
  return {questions,onFile};
}

export async function previousPortalQuestions(viewer: Viewer, candidateId?: string) {
  return (await portalQuestionDesk(viewer,candidateId)).questions;
}

// Approve a NEW candidate fact only. An archived row cannot authorize a
// ticket reset, overwrite an answer, share a value, or operate a browser.
export async function approvePreviousPortalQuestion(viewer: Viewer, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(k => !["id","candidateId","question","valueType","answer"].includes(k))) {
    throw new BrowserWorkerQueueError(400,"Provide a previous portal question and a typed answer.");
  }
  const { id,candidateId,question,valueType,answer } = input as Record<string, unknown>;
  if (!isApplicationFactUuid(id) || !isApplicationFactUuid(candidateId) || typeof question !== "string") {
    throw new BrowserWorkerQueueError(400,"Invalid question or candidate.");
  }
  const stale = () => new BrowserWorkerQueueError(409,"This question or its assignment changed. Refresh previous questions.");
  const current = (await previousPortalQuestions(viewer,candidateId)).find(q => q.id===id && q.question===question);
  if (!current) throw stale();
  const exact = current.choices ? exactReportedOption({question,choices:current.choices,ambiguousChoices:current.ambiguousChoices},answer) : undefined;
  if (current.choices && (valueType!=="option" || !exact)) throw new BrowserWorkerQueueError(400,"Choose an offered option.");
  const draft = parseApplicationFactDraft({section:"Screening",question,disposition:"known",valueKind:valueType,value:exact ?? answer,
    sourceKind:"document",sourceRef:`staff-entry:${viewer.actor}:portal-question:${id}`});
  if (!draft) throw new BrowserWorkerQueueError(400,"The answer does not match its type.");
  const issue = !current.choices && writtenAnswerIssue(question,draft.value);
  if (issue) throw new BrowserWorkerQueueError(400,issue);
  const key = applicationQuestionKey(question);
  const [,saved] = await sql().transaction<{id:string}[]>(tx => [
    tx.query("SELECT id FROM candidates WHERE id=$1 FOR UPDATE",[candidateId]),
    tx.query<{id:string}[]>(`INSERT INTO candidate_application_facts
        (candidate_id,job_id,section,question,question_key,value_kind,disposition,answer_value,source_kind,
         source_ref,created_by_user_id,review_state,reviewed_by_user_id,reviewed_at)
      SELECT h.candidate_id,NULL,'Screening',h.question,$6,$7,'known',$8::jsonb,'document',$9,$1,'approved',$1,now()
      FROM candidate_portal_questions h
      WHERE h.candidate_id=$3 AND h.id=$4 AND h.question=$5 AND ${access} AND NOT ${live()}
        AND NOT EXISTS (SELECT FROM candidate_portal_questions later WHERE later.candidate_id=h.candidate_id
          AND lower(later.question)=lower(h.question) AND (later.detected_at,later.id)>(h.detected_at,h.id))
        AND (SELECT count(DISTINCT id) FROM candidate_application_facts WHERE candidate_id=$3)<${maxFacts}
        AND NOT EXISTS (SELECT FROM candidate_application_facts f WHERE f.candidate_id=$3
          AND f.section<>$10 AND f.question_key=ANY($11::text[]) AND f.review_state<>'revoked'
          AND NOT EXISTS (SELECT FROM candidate_application_facts n WHERE n.id=f.id AND n.revision>f.revision))
      RETURNING id`,[viewer.actor,viewer.manager,candidateId,id,question,key,draft.valueKind,
        JSON.stringify(draft.value),draft.sourceRef,APPLICATION_PROFILE_NOTES_SECTION,applicationQuestionAliases(question)]),
  ]);
  if (!saved.length) throw stale();
  return {approved:true};
}
