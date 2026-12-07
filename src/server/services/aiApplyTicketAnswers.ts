import {
  APPLICATION_PROFILE_NOTES_SECTION, applicationQuestionAliases, applicationQuestionKey,
  isApplicationFactUuid, parseApplicationFactDraft,
} from "@/lib/candidateApplicationFacts";
import { exactReportedOption, parseReportedQuestionChoices } from "@/lib/applicationQuestionChoices";
import { pinnedJobUrlSql } from "./browserWorkerEmployerPolicy";
import { noLaterStaffResetSql } from "./aiApplyRecoveryEvidence";
import { deliverAiApplyStaffNotices } from "./aiApplyStaffNotifications";
import { queryOne, sql } from "@/server/db/neon";
import { BrowserWorkerQueueError } from "./browserWorkerQueueService";
import { listCandidateApplicationFacts, loadApplicationFactProfile, pendingReportedQuestions } from "./candidateApplicationFactsService";

// Choose the latest attempt before testing its status. An old block must not grant
// write access after a different PC takes the ticket or the posting changes.
const currentBlock = `SELECT a.candidate_id, a.job_id, q.id, q.completed_at, q.result->'missingQuestions' AS questions,
  q.result->'missingQuestionChoices' AS choice_reports, q.result->>'reason' AS reason,
  CASE WHEN q.result->>'reason'='missing_required_answers' THEN q.completed_at END AS screening_reported_at
  FROM applications a JOIN jobs j ON j.id = a.job_id
  JOIN LATERAL (SELECT * FROM browser_worker_queue_jobs WHERE application_id = a.id
    ORDER BY created_at DESC, id DESC LIMIT 1) q ON true
  WHERE a.id = $1 AND q.queue_lane = 'ai_apply' AND q.status = 'needs_human'
    AND q.result->>'reason' IN ('missing_required_answers','missing_verified_contact')
    AND ${noLaterStaffResetSql("q")}
    AND q.candidate_id = a.candidate_id AND q.job_id = a.job_id AND q.job_url = ${pinnedJobUrlSql()}
    AND j.is_active AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
    AND COALESCE(a.application_stage,a.ae_stage) = 'ready_for_application'`;

async function ticketQuestions(applicationId: string) {
  const run = await queryOne<{
    candidate_id: string; job_id: string; id: string; completed_at: string | Date;
    questions: string[]; choice_reports: unknown; screening_reported_at: string | Date | null;
    reason: "missing_required_answers" | "missing_verified_contact";
  }>(currentBlock, [applicationId]);
  if (!run || !Array.isArray(run.questions)) return null;
  const [profile, facts] = await Promise.all([loadApplicationFactProfile(run.candidate_id), listCandidateApplicationFacts(run.candidate_id)]);
  if (!profile) return null;
  const reported = [...new Set(run.questions.filter(q => typeof q === "string" && q.trim() && q.length <= 400))];
  const choiceReports = parseReportedQuestionChoices(run.choice_reports, reported);
  if (!choiceReports) return null;
  const choicesByKey = new Map(choiceReports.map(report => [applicationQuestionKey(report.question), report]));
  const observed = run.screening_reported_at ? new Date(run.screening_reported_at).getTime() : null;
  const screeningReportedAt = new Map<string, number>();
  if (observed !== null) for (const question of reported) screeningReportedAt.set(applicationQuestionKey(question), observed);
  for (const key of choicesByKey.keys()) screeningReportedAt.set(key, new Date(run.completed_at).getTime());
  const pending = pendingReportedQuestions(run.candidate_id, profile, facts, reported, screeningReportedAt, choicesByKey);
  return { run, facts, reported, choiceReports, pending: reported.filter(q => pending.has(q)) };
}

export async function getAiTicketQuestions(applicationId: string) {
  const data = await ticketQuestions(applicationId);
  const choices = data?.choiceReports.filter(report => data.pending.includes(report.question)) ?? [];
  return { candidateId: data?.run.candidate_id ?? null, questions: data?.pending ?? [],
    ...(data && choices.length ? { runId: data.run.id, missingQuestionChoices: choices } : {}),
  };
}

export async function isAiRunAnswerSetReady(applicationId: string, runId: string) {
  const data = await ticketQuestions(applicationId);
  if (!data || data.run.id !== runId || !data.reported.length || data.pending.length) return false;
  const keys = new Set(data.reported.map(applicationQuestionKey));
  return data.facts.some(f => f.reviewState === 'approved' && f.reviewedAt && keys.has(applicationQuestionKey(f.question)) &&
    Date.parse(f.reviewedAt) > new Date(data.run.completed_at).getTime());
}

export async function approveAiTicketAnswer(applicationId: string, actor: string, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !["question", "valueType", "answer", "runId"].includes(key))) {
    throw new BrowserWorkerQueueError(400, "Provide a question and a typed answer.");
  }
  const body = input as Record<string, unknown>;
  const data = await ticketQuestions(applicationId);
  if (!data || typeof body.question !== "string" || !data.pending.includes(body.question)) {
    throw new BrowserWorkerQueueError(409, "This ticket no longer needs that answer. Refresh the ticket.");
  }
  const { run } = data;
  const choiceReport = data.choiceReports.find(report => report.question === body.question);
  if ((choiceReport || body.runId !== undefined) && (!isApplicationFactUuid(body.runId) || body.runId.toLowerCase() !== run.id)) {
    throw new BrowserWorkerQueueError(409, "These choices belong to an earlier run. Refresh the ticket.");
  }
  const selectedOption = choiceReport ? exactReportedOption(choiceReport, body.answer) : undefined;
  if (choiceReport && (body.valueType !== "option" || !selectedOption)) {
    throw new BrowserWorkerQueueError(400, "Choose one of the unambiguous options offered for this question.");
  }
  const defaultSection = run.reason === "missing_verified_contact" ? "Contact" : "Screening";
  const draft = parseApplicationFactDraft({ section: defaultSection, question: body.question, disposition: "known",
    valueKind: body.valueType, value: selectedOption ?? body.answer,
    sourceKind: "document", sourceRef: `staff-entry:${actor}:worker-request:${run.id}` });
  if (!draft) throw new BrowserWorkerQueueError(400, "The answer does not match the selected value type.");
  const aliases = applicationQuestionAliases(draft.question);
  const active = data.facts.filter(f => f.section !== APPLICATION_PROFILE_NOTES_SECTION && f.reviewState !== "revoked" &&
    applicationQuestionKey(f.question) === applicationQuestionKey(draft.question));
  if (active.length > 1 || active.some(f => f.disposition === "declined")) {
    throw new BrowserWorkerQueueError(409, "Review this candidate’s conflicting or declined answers in Profile Overview.");
  }
  const previous = active[0];
  const [, , rows] = await sql().transaction<{ id: string }[]>(tx => [
    tx.query("SELECT id FROM applications WHERE id = $1 FOR UPDATE", [applicationId]),
    tx.query("SELECT id FROM candidates WHERE id = $1 FOR UPDATE", [run.candidate_id]),
    tx.query<{ id: string }[]>(`WITH ticket AS (${currentBlock}), latest AS (
        SELECT DISTINCT ON (id) id, revision, review_state, disposition FROM candidate_application_facts
        WHERE candidate_id = $2 AND section <> $12 AND question_key = ANY($11::text[]) ORDER BY id, revision DESC
      ), active AS (SELECT * FROM latest WHERE review_state <> 'revoked')
      INSERT INTO candidate_application_facts (id, revision, candidate_id, job_id, section, question, question_key,
        value_kind, disposition, answer_value, source_kind, source_ref, created_by_user_id, review_state, reviewed_by_user_id, reviewed_at)
      SELECT COALESCE($8::uuid,gen_random_uuid()), COALESCE($9::integer,0)+1, ticket.candidate_id, NULL,
        $16,$15,$5,$6,'known',$7::jsonb,'document',$10,$13::uuid,'approved',$13::uuid,now()
      FROM ticket WHERE ticket.candidate_id=$2 AND ticket.id=$3 AND ticket.questions ? $4
        AND ticket.choice_reports IS NOT DISTINCT FROM $14::jsonb
        AND ((CAST($8 AS uuid) IS NULL AND NOT EXISTS (SELECT FROM active) AND
          (SELECT COUNT(DISTINCT id) FROM candidate_application_facts WHERE candidate_id=$2) < 500)
          OR ((SELECT count(*) FROM active)=1 AND EXISTS (
            SELECT FROM active WHERE id=$8 AND revision=$9 AND disposition <> 'declined')))
      ON CONFLICT (id,revision) DO NOTHING RETURNING id`,
      [applicationId, run.candidate_id, run.id, draft.question, applicationQuestionKey(draft.question), draft.valueKind,
        JSON.stringify(draft.value), previous?.id ?? null, previous?.revision ?? null, draft.sourceRef, aliases,
        APPLICATION_PROFILE_NOTES_SECTION, actor, run.choice_reports == null ? null : JSON.stringify(run.choice_reports),
        previous?.question ?? draft.question, previous?.section ?? draft.section]),
  ]);
  if (!rows.length) throw new BrowserWorkerQueueError(409, "The ticket or answer changed. Refresh before approving.");
  await deliverAiApplyStaffNotices({candidates:[run.candidate_id], answersChanged:true});
  const { afterAiAnswerApproval } = await import('./aiApplyStaffRecovery');
  await afterAiAnswerApproval(run.candidate_id,actor);
  return { approved: true };
}
