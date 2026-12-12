import { queryOne, sql } from "@/server/db/neon";
import { emitTicketEvent, isTicketEventRecordingAvailable } from "./ticketEvents";
import { isCandidateQuestionRequest } from "./eventSourceContracts";

export async function emitCandidateQuestionRequested(input: {
  applicationId: string; candidateId: string; requestId: string; actorId: string; questionIndex: number;
}): Promise<boolean> {
  if (!await isTicketEventRecordingAvailable()) return false;
  const row = await queryOne<{ id: string; status: string; reason: string; questions: unknown; question: string | null }>(
    `SELECT q.id::text AS id, q.status, q.result->>'reason' AS reason,
            q.result->'missingQuestions' AS questions,
            q.result->'missingQuestions'->>$4::int AS question
       FROM browser_worker_queue_jobs q
      WHERE q.id=$1::uuid AND q.application_id=$2::uuid AND q.candidate_id=$3::uuid
        AND q.status='needs_human' AND q.result->>'status'='needs_human'
        AND q.result->>'reason' IN ('missing_required_answers','missing_verified_contact')
        AND jsonb_typeof(q.result->'missingQuestions')='array'
        AND jsonb_array_length(q.result->'missingQuestions') BETWEEN 1 AND 20
      LIMIT 1`, [input.requestId, input.applicationId, input.candidateId, input.questionIndex]);
  if (!row || !row.question || !isCandidateQuestionRequest({ status: row.status, reason: row.reason,
    questions: row.questions, index: input.questionIndex })) return false;
  await sql().transaction(tx => [emitTicketEvent(tx, {
      applicationId: input.applicationId, candidateId: input.candidateId, requestId: input.requestId,
      stage: "candidate_questions", eventType: "candidate_question_requested", actorType: "ae", actorId: input.actorId,
      idempotencyKey: `candidate_question_requested:${input.requestId}:${input.questionIndex}`,
      payload: { questionIndex: input.questionIndex, questionCount: (row.questions as unknown[]).length },
    })]);
  return true;
}
