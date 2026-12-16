import { createHash } from "node:crypto";
import { isEmailDeliveryConfigured, sendEmail } from "@/lib/emailService";
import { guardFactRequestDraft, parseFactRequestDraft, type FactRequestInput } from "@/lib/ai/ai-apply-agents/factRequestWriter";
import { containsSensitiveFactReplyContent, guardFactReply, parseFactReply, stripQuotedReplyHistory, type FactReplyInput } from "@/lib/ai/ai-apply-agents/factReplyParser";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { execute, query, queryOne, sql } from "@/server/db/neon";
import { approveAiTicketAnswer } from "@/server/services/aiApplyTicketAnswers";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { getAiApplyAgentSetting } from "./aiApplyAgentSettings";
import { getCurrentWorkerResultQuestionDetails, getCurrentWorkerResultQuestionEntries } from "./ticketContext";
import { emitTicketEvent, isCandidateQuestionThreadStoreAvailable } from "./ticketEvents";

const REQUEST_WRITER = "ai_apply_fact_request_writer" as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type SuggestionRow = {
  id: string; status: string; kind: string; payload: unknown; source_request_id: string | null;
  source_email_communication_id: string | null; source_question_index: number | null;
  application_id: string; candidate_id: string; assigned_to_user_id: string | null;
  candidate_name: string; candidate_email: string | null;
};

type QuestionFollowup = {
  applicationId: string; candidateId: string; candidateName: string; jobTitle: string; companyName: string;
  listingPlatformId: string | null; listingPlatformStatus: string | null; listingPlatformSource: string | null;
  applicationPlatformId: string | null; applicationPlatformStatus: string | null;
  requestId: string; questionIndex: number; question: string; sentAt: string;
  replyEmailCommunicationId: string | null; replyReceivedAt: string | null;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function assertUuid(value: unknown, message: string): asserts value is string {
  if (typeof value !== "string" || !UUID.test(value)) throw new BrowserWorkerQueueError(400, message);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

function htmlBody(plainText: string): string {
  return `<div>${plainText.split(/\r?\n/).map(escapeHtml).join("<br>")}</div>`;
}

async function assignedSuggestion(input: { suggestionId: string; viewerId: string; canManage: boolean }): Promise<SuggestionRow> {
  const row = await queryOne<SuggestionRow>(
    `SELECT s.id::text, s.status, s.kind, s.payload, s.source_request_id::text,
            s.source_email_communication_id::text, s.source_question_index,
            app.id::text AS application_id, app.candidate_id::text, app.assigned_to_user_id::text,
            c.name AS candidate_name, c.email AS candidate_email
       FROM ai_apply_agent_suggestions s
       JOIN applications app ON app.id=s.application_id AND app.candidate_id=s.candidate_id
       JOIN candidates c ON c.id=app.candidate_id
      WHERE s.id=$1::uuid AND s.automation_id=$2 AND ($4::boolean OR app.assigned_to_user_id=$3::uuid)
      LIMIT 1`, [input.suggestionId, REQUEST_WRITER, input.viewerId, input.canManage],
  );
  if (!row) throw new BrowserWorkerQueueError(404, "Candidate question suggestion was not found for this ticket.");
  return row;
}

/**
 * Send one writer proposal only after an assigned AE explicitly accepts it.
 * The unique reservation is written before delivery; ambiguous sends never retry
 * automatically, so a network timeout cannot produce a duplicate candidate email.
 */
export async function sendCandidateQuestionSuggestion(input: {
  suggestionId: string; viewerId: string; canManage: boolean;
}): Promise<{ sent: true; duplicate: boolean }> {
  assertUuid(input.suggestionId, "Invalid question suggestion ID.");
  if (!isEmailDeliveryConfigured()) {
    throw new BrowserWorkerQueueError(503, "Candidate email delivery is not configured; no message was sent.");
  }
  const suggestion = await assignedSuggestion(input);
  if (suggestion.kind !== "candidate_fact_request") throw new BrowserWorkerQueueError(409, "This suggestion is not a candidate question request.");
  if (!suggestion.source_request_id || suggestion.source_question_index === null || !suggestion.candidate_email) {
    throw new BrowserWorkerQueueError(409, "The request is missing its candidate, worker question, or source binding.");
  }
  if (suggestion.status === "accepted") {
    const sent = await queryOne<{ id: string }>(
      `SELECT id::text FROM ai_apply_candidate_question_sends WHERE suggestion_id=$1::uuid AND state='sent' LIMIT 1`,
      [suggestion.id],
    );
    if (sent) return { sent: true, duplicate: true };
  }
  if (suggestion.status !== "proposed") throw new BrowserWorkerQueueError(409, "This question request is already being sent or was already decided.");
  const setting = await getAiApplyAgentSetting(REQUEST_WRITER);
  if (setting.mode !== "suggest" && setting.mode !== "auto") {
    throw new BrowserWorkerQueueError(409, "Candidate question sending is available only when the writer is in suggest or auto mode.");
  }
  const detail = await getCurrentWorkerResultQuestionDetails({ requestId: suggestion.source_request_id,
    applicationId: suggestion.application_id,candidateId: suggestion.candidate_id,
    questionIndex:suggestion.source_question_index });
  const question = detail?.question;
  if (!detail || !question) throw new BrowserWorkerQueueError(409, "The worker question is no longer current. Refresh the ticket.");
  const firstName = suggestion.candidate_name.trim().split(/\s+/)[0];
  if (!firstName || !/^[\p{L}][\p{L}'’-]*$/u.test(firstName)) throw new BrowserWorkerQueueError(409, "The candidate name cannot be used safely in a message.");
  const requestInput: FactRequestInput = { candidateFirstName: firstName, agencySenderName: "Skarion",
    questions: [{ questionKey: `worker-question-${suggestion.source_question_index}`, displayQuestion: question,
      ...(detail.options.length ? { options: detail.options } : {}) }] };
  const parsed = parseFactRequestDraft(JSON.stringify(suggestion.payload));
  if ("error" in parsed) throw new BrowserWorkerQueueError(409, "The candidate question draft is invalid; no email was sent.");
  const guarded = guardFactRequestDraft(parsed, requestInput);
  if ("reject" in guarded) throw new BrowserWorkerQueueError(409, "The candidate question draft did not pass its exact-content checks; no email was sent.");
  const bodyHash = createHash("sha256").update(guarded.bodyText, "utf8").digest("hex");
  const reservation = await queryOne<{ id: string }>(
    `INSERT INTO ai_apply_candidate_question_sends
       (suggestion_id,application_id,candidate_id,request_id,question_index,state,body_sha256,sent_by)
     SELECT s.id,s.application_id,s.candidate_id,s.source_request_id,s.source_question_index,'sending',$4,$3::uuid
       FROM ai_apply_agent_suggestions s JOIN applications app ON app.id=s.application_id
      WHERE s.id=$1::uuid AND s.status='proposed' AND s.kind='candidate_fact_request'
        AND s.application_id=$2::uuid AND s.automation_id=$5 AND ($6::boolean OR app.assigned_to_user_id=$3::uuid)
     ON CONFLICT DO NOTHING RETURNING id::text`,
    [suggestion.id, suggestion.application_id, input.viewerId, bodyHash, REQUEST_WRITER, input.canManage],
  );
  if (!reservation) {
    const sent = await queryOne<{ id: string }>(
      `SELECT id::text FROM ai_apply_candidate_question_sends WHERE suggestion_id=$1::uuid AND state='sent' LIMIT 1`, [suggestion.id]);
    if (sent) return { sent: true, duplicate: true };
    throw new BrowserWorkerQueueError(409, "A send is already reserved for this request; check its delivery state before trying again.");
  }
  const claimed = await execute(
    `UPDATE ai_apply_agent_suggestions s SET status='sending',decided_by=$2::uuid,decided_at=now()
       FROM applications app WHERE s.id=$1::uuid AND s.application_id=app.id AND s.status='proposed'
        AND ($3::boolean OR app.assigned_to_user_id=$2::uuid)`, [suggestion.id, input.viewerId,input.canManage]);
  if (claimed.rowCount !== 1) {
    await execute(`UPDATE ai_apply_candidate_question_sends SET state='failed',failure_code='suggestion_changed',updated_at=now() WHERE id=$1::uuid`, [reservation.id]);
    throw new BrowserWorkerQueueError(409, "The question suggestion changed before delivery; no email was sent.");
  }

  const sent = await sendEmail({ to: suggestion.candidate_email, subject: guarded.subject,
    body: htmlBody(guarded.bodyText), candidateId: suggestion.candidate_id, sentBy: input.viewerId,
    channel: "ai_apply_candidate_question" });
  if (!sent.success || !sent.logId) {
    await sql().transaction(tx => [
      tx.query(`UPDATE ai_apply_candidate_question_sends SET state='failed',email_log_id=$2::uuid,
        failure_code='outbound_delivery_failed',updated_at=now() WHERE id=$1::uuid`, [reservation.id, sent.logId ?? null]),
      tx.query(`UPDATE ai_apply_agent_suggestions SET status='rejected',decided_by=$2::uuid,decided_at=now()
        WHERE id=$1::uuid AND status='sending'`, [suggestion.id, input.viewerId]),
    ]);
    throw new BrowserWorkerQueueError(502, "Candidate email delivery failed. The request is locked against duplicate sends; review the outbound email log.");
  }
  await sql().transaction(tx => [
    tx.query(`UPDATE ai_apply_candidate_question_sends SET state='sent',email_log_id=$2::uuid,updated_at=now()
      WHERE id=$1::uuid AND state='sending'`, [reservation.id, sent.logId]),
    tx.query(`UPDATE ai_apply_agent_suggestions SET status='accepted',decided_by=$2::uuid,decided_at=now()
      WHERE id=$1::uuid AND status='sending'`, [suggestion.id, input.viewerId]),
  ]);
  return { sent: true, duplicate: false };
}

/** List sent candidate questions and candidate-origin inbound messages without exposing message bodies. */
export async function listCandidateQuestionFollowups(viewerId: string, canManage: boolean): Promise<QuestionFollowup[]> {
  return query<QuestionFollowup>(
    `SELECT app.id::text AS "applicationId", c.id::text AS "candidateId", c.name AS "candidateName",
            j.title AS "jobTitle", j.company AS "companyName", s.request_id::text AS "requestId",
            to_jsonb(j)->>'listing_platform_id' AS "listingPlatformId",
            to_jsonb(j)->>'listing_platform_status' AS "listingPlatformStatus",
            to_jsonb(j)->>'listing_platform_source' AS "listingPlatformSource",
            to_jsonb(j)->>'application_platform_id' AS "applicationPlatformId",
            to_jsonb(j)->>'application_platform_status' AS "applicationPlatformStatus",
            s.question_index AS "questionIndex", q.result->'missingQuestions'->>s.question_index AS question,
            s.updated_at::text AS "sentAt", reply.id::text AS "replyEmailCommunicationId",
            reply.sent_at::text AS "replyReceivedAt"
       FROM ai_apply_candidate_question_sends s
       JOIN applications app ON app.id=s.application_id AND app.candidate_id=s.candidate_id
       JOIN candidates c ON c.id=s.candidate_id JOIN jobs j ON j.id=app.job_id
       JOIN browser_worker_queue_jobs q ON q.id=s.request_id AND q.application_id=app.id AND q.candidate_id=c.id
       LEFT JOIN LATERAL (
         SELECT e.id,e.sent_at FROM email_communications e
          WHERE e.candidate_id=c.id AND e.direction='inbound' AND lower(e.from_email)=lower(c.email)
            AND e.sent_at >= s.updated_at
            AND NOT EXISTS (SELECT FROM ai_apply_candidate_question_threads t
              WHERE t.email_communication_id=e.id AND t.request_id=s.request_id AND t.question_index=s.question_index AND t.active)
          ORDER BY e.sent_at,e.id LIMIT 1
       ) reply ON true
      WHERE s.state='sent' AND ($2::boolean OR app.assigned_to_user_id=$1::uuid)
        AND NOT EXISTS (SELECT FROM ai_apply_candidate_question_threads bound
          WHERE bound.request_id=s.request_id AND bound.question_index=s.question_index AND bound.active)
      ORDER BY s.updated_at DESC,s.id LIMIT 100`, [viewerId, canManage],
  );
}

/** Bind one explicitly selected inbound message to a sent question, then queue parsing idempotently. */
export async function bindCandidateQuestionReply(input: {
  applicationId: string; requestId: string; questionIndex: number; emailCommunicationId: string;
  viewerId: string; canManage: boolean;
}): Promise<{ bound: true; duplicate: boolean }> {
  assertUuid(input.applicationId, "Invalid application ID.");
  assertUuid(input.requestId, "Invalid worker request ID.");
  assertUuid(input.emailCommunicationId, "Invalid candidate email ID.");
  if (!Number.isSafeInteger(input.questionIndex) || input.questionIndex < 0 || input.questionIndex > 49) {
    throw new BrowserWorkerQueueError(400, "Invalid worker question index.");
  }
  if (!await isCandidateQuestionThreadStoreAvailable()) {
    throw new BrowserWorkerQueueError(503, "Candidate reply binding is not enabled on this deployment.");
  }
  const ticket = await queryOne<{ candidateId: string; assignedTo: string | null }>(
    `SELECT candidate_id::text AS "candidateId",assigned_to_user_id::text AS "assignedTo"
       FROM applications WHERE id=$1::uuid LIMIT 1`, [input.applicationId]);
  if (!ticket) throw new BrowserWorkerQueueError(404, "Application ticket was not found.");
  if (!input.canManage && ticket.assignedTo !== input.viewerId) {
    throw new BrowserWorkerQueueError(403, "Only the assigned application engineer or a manager can bind a candidate reply.");
  }
  const question = (await getCurrentWorkerResultQuestionEntries({ requestId: input.requestId,
    applicationId: input.applicationId, candidateId: ticket.candidateId }))
    .find(entry => entry.rawIndex === input.questionIndex)?.question;
  if (!question) throw new BrowserWorkerQueueError(409, "The question is not part of the current worker result.");
  const sent = await queryOne<{ sentAt: string }>(
    `SELECT updated_at::text AS "sentAt" FROM ai_apply_candidate_question_sends
      WHERE application_id=$1::uuid AND candidate_id=$2::uuid AND request_id=$3::uuid
        AND question_index=$4 AND state='sent' LIMIT 1`,
    [input.applicationId, ticket.candidateId, input.requestId, input.questionIndex]);
  if (!sent) throw new BrowserWorkerQueueError(409, "No successfully sent candidate question exists for this request and question.");
  const email = await queryOne<{ threadId: string }>(
    `SELECT e.gmail_thread_id AS "threadId"
       FROM email_communications e JOIN candidates c ON c.id=e.candidate_id
      WHERE e.id=$1::uuid AND e.candidate_id=$2::uuid AND e.direction='inbound'
        AND lower(e.from_email)=lower(c.email) AND e.sent_at >= $3::timestamptz
      LIMIT 1`, [input.emailCommunicationId, ticket.candidateId, sent.sentAt]);
  if (!email?.threadId) throw new BrowserWorkerQueueError(409, "Choose an inbound email sent by this candidate after the question was sent.");
  const inserted = await execute(
    `INSERT INTO ai_apply_candidate_question_threads
       (application_id,candidate_id,request_id,gmail_thread_id,email_communication_id,question_index,created_by)
     SELECT $1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6,$7::uuid
       FROM applications app WHERE app.id=$1::uuid AND app.candidate_id=$2::uuid
         AND ($8::boolean OR app.assigned_to_user_id=$7::uuid)
     ON CONFLICT DO NOTHING`,
    [input.applicationId,ticket.candidateId,input.requestId,email.threadId,input.emailCommunicationId,input.questionIndex,input.viewerId,input.canManage],
  );
  let duplicate = inserted.rowCount === 0;
  if (inserted.rowCount === 0) {
    const access = await queryOne<{ assignedTo: string | null }>(`SELECT assigned_to_user_id::text AS "assignedTo" FROM applications WHERE id=$1::uuid`,[input.applicationId]);
    if (!access || (!input.canManage && access.assignedTo !== input.viewerId)) {
      throw new BrowserWorkerQueueError(403,"The ticket was reassigned before this reply could be bound.");
    }
    const existingBinding = await queryOne<{ emailCommunicationId: string }>(
      `SELECT email_communication_id::text AS "emailCommunicationId"
         FROM ai_apply_candidate_question_threads
        WHERE application_id=$1::uuid AND candidate_id=$2::uuid AND request_id=$3::uuid
          AND question_index=$4 AND active=true LIMIT 1`,
      [input.applicationId,ticket.candidateId,input.requestId,input.questionIndex],
    );
    if (existingBinding?.emailCommunicationId !== input.emailCommunicationId) {
      throw new BrowserWorkerQueueError(409,"A different inbound reply is already bound to this question; review it before replacing the binding.");
    }
  }
  await sql().transaction(tx => [emitTicketEvent(tx, {
    applicationId: input.applicationId, candidateId: ticket.candidateId, requestId: input.emailCommunicationId,
    stage: "candidate_questions", eventType: "candidate_reply_ingested", actorType: "ae", actorId: input.viewerId,
    idempotencyKey: `candidate_reply_ingested:${input.emailCommunicationId}:${input.requestId}:${input.questionIndex}`,
    payload: { questionRequestId: input.requestId, questionIndices: [input.questionIndex],
      threadMatchedBySystem: true, candidateMatchedBySystem: true },
  })]);
  return { bound: true, duplicate };
}

/** Human approval is required. The proposal is claimed once before the answer service is called. */
export async function approveCandidateReplySuggestion(input: {
  suggestionId: string; viewerId: string; canManage: boolean;
}): Promise<{ approved: true; idempotent: boolean }> {
  assertUuid(input.suggestionId, "Invalid suggestion ID.");
  const suggestion = await queryOne<SuggestionRow>(
    `SELECT s.id::text,s.status,s.kind,s.payload,s.source_request_id::text,
            s.source_email_communication_id::text,s.source_question_index,
            app.id::text AS application_id,app.candidate_id::text,app.assigned_to_user_id::text,
            c.name AS candidate_name,c.email AS candidate_email
       FROM ai_apply_agent_suggestions s
       JOIN applications app ON app.id=s.application_id AND app.candidate_id=s.candidate_id
       JOIN candidates c ON c.id=app.candidate_id
      WHERE s.id=$1::uuid AND s.automation_id='ai_apply_fact_reply_parser'
        AND ($3::boolean OR app.assigned_to_user_id=$2::uuid) LIMIT 1`,
    [input.suggestionId,input.viewerId,input.canManage]);
  if (!suggestion || suggestion.kind !== "candidate_email_answer") throw new BrowserWorkerQueueError(404, "Candidate reply suggestion was not found for this ticket.");
  if (suggestion.status === "accepted") return { approved: true, idempotent: true };
  if (suggestion.status !== "proposed") throw new BrowserWorkerQueueError(409, "This parsed reply is already being reviewed or was decided.");
  if (!suggestion.source_request_id || !suggestion.source_email_communication_id || suggestion.source_question_index === null) {
    throw new BrowserWorkerQueueError(409, "The parsed answer has no verified question and email binding.");
  }
  const questionIndex = suggestion.source_question_index;
  const detail = await getCurrentWorkerResultQuestionDetails({ requestId: suggestion.source_request_id,
    applicationId: suggestion.application_id,candidateId: suggestion.candidate_id,questionIndex });
  const label = detail?.question;
  if (!detail || !label) throw new BrowserWorkerQueueError(409, "The question is no longer waiting on this worker result.");
  const bound = await queryOne<{ body: string; sender: string; email: string; requestId: string; questionIndex: number }>(
    `SELECT e.body_text AS body,e.from_email AS sender,c.email AS email,t.request_id::text AS "requestId",
            t.question_index AS "questionIndex"
       FROM email_communications e JOIN candidates c ON c.id=e.candidate_id
       JOIN ai_apply_candidate_question_threads t ON t.email_communication_id=e.id AND t.gmail_thread_id=e.gmail_thread_id
      WHERE e.id=$1::uuid AND e.candidate_id=$2::uuid AND e.direction='inbound'
        AND lower(e.from_email)=lower(c.email) AND t.active AND t.application_id=$3::uuid
        AND t.request_id=$4::uuid AND t.question_index=$5 LIMIT 1`,
    [suggestion.source_email_communication_id,suggestion.candidate_id,suggestion.application_id,
      suggestion.source_request_id,questionIndex]);
  if (!bound || bound.sender.toLowerCase() !== bound.email.toLowerCase() || bound.requestId !== suggestion.source_request_id || bound.questionIndex !== questionIndex) {
    throw new BrowserWorkerQueueError(409, "The candidate reply no longer matches the AE-approved message, candidate, and question binding.");
  }
  const payload = record(suggestion.payload);
  if (!payload || !Array.isArray(payload.answers) || payload.answers.length !== 1 || !Array.isArray(payload.unanswered)) {
    throw new BrowserWorkerQueueError(409, "The parser did not produce exactly one answer for this question.");
  }
  const questionKey = `worker-question-${questionIndex}`;
  const answerRow = record(payload.answers[0]);
  if (!answerRow || answerRow.questionKey !== questionKey) throw new BrowserWorkerQueueError(409, "The parsed answer is not bound to this question.");
  if (answerRow.valueKind !== detail.valueKind) throw new BrowserWorkerQueueError(409, "The parsed answer type differs from the current portal question.");
  const replyInput: FactReplyInput = { threadMatchedBySystem: true, candidateMatchedBySystem: true,
    replyText: stripQuotedReplyHistory(bound.body ?? ""), questions: [{ questionKey,
      valueKind: detail.valueKind, displayQuestion: label,
      ...(detail.options.length ? { options: detail.options } : {}) }] };
  if (containsSensitiveFactReplyContent(replyInput)) throw new BrowserWorkerQueueError(409, "This reply contains a secret or sensitive value and cannot be saved as an application answer.");
  const parsed = parseFactReply(JSON.stringify({ answers: payload.answers, unanswered: payload.unanswered }));
  if ("error" in parsed) throw new BrowserWorkerQueueError(409, "The parsed reply no longer passes its schema checks.");
  const guarded = guardFactReply(parsed, replyInput);
  if ("reject" in guarded) throw new BrowserWorkerQueueError(409, "The parsed reply no longer passes quote, question, or answer checks.");
  const answer = guarded.answers[0];
  if (!answer || answer.confidence < 0.8) throw new BrowserWorkerQueueError(409, "The parsed answer is too uncertain to approve from the candidate email.");

  const claim = await execute(
    `UPDATE ai_apply_agent_suggestions s SET status='accepting',decided_by=$2::uuid,decided_at=now()
       FROM applications app WHERE s.id=$1::uuid AND s.application_id=app.id AND s.status='proposed'
         AND ($3::boolean OR app.assigned_to_user_id=$2::uuid)`,[suggestion.id,input.viewerId,input.canManage]);
  if (claim.rowCount !== 1) throw new BrowserWorkerQueueError(409, "Another AE is already reviewing this candidate reply.");
  let value: unknown = answer.value;
  if (answer.valueKind === "boolean") {
    const normalized = answer.value.trim().toLowerCase();
    if (["yes","true"].includes(normalized)) value = true;
    else if (["no","false"].includes(normalized)) value = false;
    else {
      await execute(`UPDATE ai_apply_agent_suggestions SET status='proposed',decided_by=NULL,decided_at=NULL WHERE id=$1::uuid AND status='accepting'`,[suggestion.id]);
      throw new BrowserWorkerQueueError(409, "The candidate's yes/no answer is ambiguous; ask an AE to enter the fact manually.");
    }
  }
  try {
    await approveAiTicketAnswer(suggestion.application_id,input.viewerId,{
      question:label,valueType:answer.valueKind,answer:value,runId:suggestion.source_request_id,applyGlobally:false,
    },undefined,{ sourceKind:"candidate_attested",sourceRef:`candidate-reply:${suggestion.source_email_communication_id}` });
    await execute(`UPDATE ai_apply_agent_suggestions SET status='accepted',decided_by=$2::uuid,decided_at=now()
      WHERE id=$1::uuid AND status='accepting'`,[suggestion.id,input.viewerId]);
    return { approved:true,idempotent:false };
  } catch (error) {
    // Stay in `accepting`: if a write or recovery failed after the fact was saved,
    // a second request must not approve/requeue it a second time.
    throw error;
  }
}

export function isQuestionLoopUuid(value: unknown): value is string { return typeof value === "string" && isApplicationFactUuid(value); }
