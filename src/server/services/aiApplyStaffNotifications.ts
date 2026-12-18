import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { aiApplyAnswerHref, aiApplyReason, aiApplyRunHref, aiApplyState } from "@/lib/aiApplyQueueDisplay";
import { query } from "@/server/db/neon";
import { aiApplyNeedsAttention, aiApplyStateJoins, aiHandoffEventId, aiRunReasonSql } from "@/server/repositories/aiApplyQueueProjection";
import { candidateTeamEligibleSql } from "./candidateApplicationTeam";
import { answerEvidenceSql } from "./aiApplyRecoveryEvidence";
import { answerChecksEnabled } from "./aiApplyAgents/answerHandoff";

/** The entity namespace binds even historical notices to current team or ticket membership. */
export const AI_NOTICE_PREFIX = "ai_apply_attention:";
// Include the assignment epoch so removing and later reassigning the same person
// restores access only to work still needing attention during the new assignment.
export const aiNoticeEntitySql = `$2::text||t.candidate_id::text||':'||extract(epoch FROM t.assigned_at)::text`;
// An AE can be assigned a specific application without being on the candidate's team.
// Scope the notice to this ticket only. An assignment never grants candidate-wide access.
const activeOwner = `p.is_active AND p.role::text IN ('application_engineer','manager','admin')`;
const ownerEpoch = `'ticket:'||a.id::text`;
const assignedTickets = `SELECT a.candidate_id,p.user_id,a.id AS application_id,${ownerEpoch} AS assignment_epoch
  FROM applications a JOIN profiles p ON p.user_id=a.assigned_to_user_id WHERE ${activeOwner}`;

export const aiNoticeVisibleSql = `EXISTS (SELECT 1 FROM candidate_application_team t
    JOIN profiles p ON p.user_id=t.user_id WHERE t.user_id=$1::text::uuid
    AND notifications.entity_type=${aiNoticeEntitySql} AND ${candidateTeamEligibleSql("t","p")}
    AND (notifications.link NOT LIKE '%aiApplyTicket=%' OR EXISTS (
      SELECT 1 FROM applications a LEFT JOIN profiles p ON p.user_id=a.assigned_to_user_id
      WHERE a.candidate_id=t.candidate_id AND notifications.link LIKE '%aiApplyTicket='||a.id::text||'#%'
        AND (${activeOwner}) IS NOT TRUE)))
  OR EXISTS (SELECT 1 FROM (${assignedTickets}) owner
    WHERE owner.user_id=$1::text::uuid
      AND notifications.entity_type=$2::text||owner.candidate_id::text||':'||owner.assignment_epoch)`;
type Scope = { applications: string[] } | { candidates: string[]; answersChanged?: boolean } | { recipient: string; candidates: string[] };
interface PendingNotice {
  id: string; eventKey: string; eventId: string | null; applicationId: string; appNumber: number | null; assignmentEpoch: string;
  candidateId: string; candidate: string; job: string; userId: string;
  status: string; reason: string; questions: string[] | null; observedAt: Date | string; delivered: boolean;
  answerEvidence: string | null;
}

const currentIssueSql = (checkAnswers: boolean) => `SELECT a.id AS "applicationId", a.app_number AS "appNumber", a.candidate_id AS "candidateId",
  c.name AS candidate, j.title AS job, ai_state.status,
  CASE WHEN ai_state.status='needs_human' AND ai_job.result->>'reason' IN ('missing_required_answers','missing_verified_contact')
    AND ${activeOwner} THEN a.assigned_to_user_id END AS "answerOwnerId",
  CASE WHEN ai_state.status='routing_blocked' THEN ai_issue.reason ELSE ${aiRunReasonSql} END AS reason,
  CASE WHEN ai_state.status='routing_blocked' THEN e.id ELSE coalesce(ai_attempt.request_id,ai_job.id) END AS "eventId",
  CASE WHEN ai_state.status='routing_blocked' THEN ai_issue.created_at ELSE
    coalesce(ai_attempt.confirmed_at,ai_attempt.observed_at,ai_attempt.expires_at,ai_job.completed_at,
      CASE WHEN ai_job.status='queued' THEN coalesce(ai_job.pickup_after,ai_job.created_at)+interval '15 minutes' ELSE ai_job.lease_expires_at END,
      ai_job.created_at) END AS "observedAt",
  CASE WHEN ai_state.status='needs_human' THEN ai_job.result->'missingQuestions' END AS questions
  FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id
  LEFT JOIN profiles p ON p.user_id=a.assigned_to_user_id
  ${aiApplyStateJoins(checkAnswers)}
  LEFT JOIN LATERAL (${aiHandoffEventId}) e ON true
  WHERE ${aiApplyNeedsAttention}`;

// A missing routing-event ID falls back to the same observed instant on every poll.
const issueEventKeySql = `md5(concat_ws('|',coalesce(b."eventId"::text,b."applicationId"::text||':'||extract(epoch FROM b."observedAt")::text),
  coalesce(b.reason,b.status)))::uuid`;

export async function aiNoticeMembership(userId: string): Promise<string[]> {
  if (!isAiApplyQueueEnabled()) return [];
  try {
    const rows = await query<{ candidate_id: string }>(`SELECT t.candidate_id FROM candidate_application_team t
      JOIN profiles p ON p.user_id=t.user_id WHERE t.user_id=$1 AND ${candidateTeamEligibleSql("t","p")}
      UNION SELECT a.candidate_id FROM (${assignedTickets}) a WHERE a.user_id=$1
        AND EXISTS (SELECT 1 FROM browser_worker_queue_jobs q WHERE q.application_id=a.application_id
          AND q.queue_lane='ai_apply' AND q.status='needs_human'
          AND q.result->>'reason' IN ('missing_required_answers','missing_verified_contact'))`, [userId]);
    return rows.map(row => row.candidate_id);
  } catch (error) {
    // During a rolling deploy the existing notification feed must still work before migration 156.
    if ((error as { code?: string }).code === "42P01") return [];
    throw error;
  }
}

export async function syncAiApplyStaffNotices(scope: Scope): Promise<void> {
  const byApplication = "applications" in scope;
  const ids = byApplication ? scope.applications : scope.candidates;
  if (!ids.length || !isAiApplyQueueEnabled()) return;
  const recipient = "recipient" in scope ? scope.recipient : null;
  const checkAnswers = await answerChecksEnabled();
  const rows = await query<PendingNotice>(`WITH team AS MATERIALIZED (
      SELECT t.candidate_id,t.user_id,NULL::uuid AS application_id,extract(epoch FROM t.assigned_at)::text AS assignment_epoch
      FROM candidate_application_team t
      JOIN profiles p ON p.user_id=t.user_id WHERE ${candidateTeamEligibleSql("t","p")}
        AND ($2::uuid IS NULL OR t.user_id=$2::uuid) AND ${byApplication
          ? "t.candidate_id IN (SELECT candidate_id FROM applications WHERE id=ANY($1::uuid[]))"
          : "t.candidate_id=ANY($1::uuid[])"}
      UNION ALL
      SELECT * FROM (${assignedTickets}) a WHERE ($2::uuid IS NULL OR a.user_id=$2::uuid)
        AND ${byApplication ? "a.application_id" : "a.candidate_id"}=ANY($1::uuid[])
    ), blocked AS MATERIALIZED (
      SELECT b.* FROM (${currentIssueSql(checkAnswers)}) b
      JOIN (SELECT DISTINCT candidate_id FROM team) assigned ON assigned.candidate_id=b."candidateId"
    ), recipients AS (
      SELECT b.*,t.user_id AS "userId",t.assignment_epoch AS "assignmentEpoch",
        ${issueEventKeySql} AS "eventKey"
      FROM blocked b JOIN team t ON t.candidate_id=b."candidateId"
      WHERE (b."answerOwnerId" IS NULL AND t.application_id IS NULL)
         OR (b."answerOwnerId"=t.user_id AND b."applicationId"=t.application_id)
    ), notices AS (
      SELECT r.*,md5(concat_ws(':','talentos-ai-apply',r."userId"::text,r."eventKey"::text,r."assignmentEpoch"))::uuid AS id FROM recipients r
    ), resolved AS (
      UPDATE notifications stale SET read_at=now() FROM team t
      WHERE stale.user_id=t.user_id::text AND stale.read_at IS NULL
        AND stale.entity_type=$3::text||t.candidate_id::text||':'||t.assignment_epoch
        AND NOT EXISTS (SELECT 1 FROM notices current_notice WHERE current_notice.id=stale.id)
      RETURNING stale.id
    )
    SELECT n.*,prior.id IS NOT NULL AS delivered,
      CASE WHEN jsonb_array_length(n.questions)>0 THEN ${answerEvidenceSql('n."candidateId"')} END AS "answerEvidence"
    FROM notices n LEFT JOIN notifications prior ON prior.id=n.id
    WHERE ${byApplication ? 'n."applicationId"' : 'n."candidateId"'}=ANY($1::uuid[])
      AND (prior.id IS NULL OR jsonb_array_length(n.questions)>0)`,
  [ids, recipient, AI_NOTICE_PREFIX]);
  if (!rows.length) return;

  // Recheck question notices on every sync, including previously delivered ones. A teammate
  // may have approved answers while an earlier update was awaiting its evidence check.
  const questionsByApp = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.questions?.length || questionsByApp.has(row.applicationId)) continue;
    const { getAiTicketQuestions } = await import("./aiApplyTicketAnswers");
    const { candidateId, questions } = await getAiTicketQuestions(row.applicationId);
    questionsByApp.set(row.applicationId, candidateId === row.candidateId ? questions : []);
  }
  const notices = rows.flatMap(row => {
    const questions = questionsByApp.get(row.applicationId) ?? [];
    const resolved = Boolean(row.questions?.length && !questions.length);
    if (resolved && !row.delivered) return [];
    const runLink = row.eventId ? aiApplyRunHref(row.eventId) : `/application-queue?applicationId=${encodeURIComponent(row.applicationId)}`;
    const detail = resolved
      ? "Staff approved the requested answers. Eligible tickets return to the registered worker automatically."
      : aiApplyReason(row.reason ?? row.status);
    return [{ id: row.id, user_id: row.userId, candidate_id: row.candidateId, application_id: row.applicationId, event_key: row.eventKey,
      title: `${resolved ? "Answers approved" : questions.length ? "Answer needed" : aiApplyState(row.status)[0]} · ${row.candidate}${row.appNumber ? ` · A#${row.appNumber}` : ""}`,
      body: [row.job,detail,questions[0]].filter(Boolean).join(" — "),
      link: questions.length ? aiApplyAnswerHref(row.candidateId,row.applicationId,questions[0]) : runLink,
      observed_at: row.observedAt, assignment_epoch:row.assignmentEpoch, answer_evidence:row.answerEvidence, resolved }];
  });
  if (!notices.length) return;
  // Recheck both membership and the canonical issue after resolving questions. A newer
  // worker result or a staff action must not recreate an obsolete unread notification.
  await query(`INSERT INTO notifications AS existing(id,user_id,type,title,body,link,entity_type,entity_id,created_at,read_at)
    SELECT n.id,n.user_id::text,'warning',n.title,n.body,n.link,$2::text||n.candidate_id::text||':'||n.assignment_epoch,n.event_key,n.observed_at,
      CASE WHEN n.resolved THEN now() END
    FROM jsonb_to_recordset($1::jsonb) AS n(id uuid,user_id uuid,candidate_id uuid,application_id uuid,event_key uuid,title text,body text,link text,observed_at timestamptz,assignment_epoch text,answer_evidence text,resolved boolean)
    WHERE EXISTS (SELECT 1 FROM (${currentIssueSql(checkAnswers)}) b
        WHERE b."applicationId"=n.application_id AND b."candidateId"=n.candidate_id AND ${issueEventKeySql}=n.event_key
          AND CASE WHEN b."answerOwnerId" IS NOT NULL THEN
            b."answerOwnerId"=n.user_id AND n.assignment_epoch='ticket:'||n.application_id::text
          ELSE EXISTS (SELECT 1 FROM candidate_application_team t JOIN profiles p ON p.user_id=t.user_id
            WHERE t.candidate_id=n.candidate_id AND t.user_id=n.user_id AND ${candidateTeamEligibleSql("t","p")}
              AND extract(epoch FROM t.assigned_at)::text=n.assignment_epoch)
          END)
      AND (n.answer_evidence IS NULL OR ${answerEvidenceSql("n.candidate_id")}=n.answer_evidence)
    ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title, body=EXCLUDED.body, link=EXCLUDED.link, read_at=coalesce(existing.read_at,EXCLUDED.read_at)
    WHERE (existing.title,existing.body,existing.link) IS DISTINCT FROM (EXCLUDED.title,EXCLUDED.body,EXCLUDED.link)`,
  [JSON.stringify(notices), AI_NOTICE_PREFIX]);
}

/** Source outcomes have already committed. A notification outage must never cause a second submission. */
export async function deliverAiApplyStaffNotices(scope: Scope): Promise<void> {
  try {
    await syncAiApplyStaffNotices(scope);
  } catch (error) {
    console.error("[AI Apply] Staff notification delivery deferred to the notification feed", (error as {code?: string})?.code ?? "unknown");
  }
}
