import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { aiApplyAnswerHref, aiApplyReason, aiApplyRunHref, aiApplyState } from "@/lib/aiApplyQueueDisplay";
import { query } from "@/server/db/neon";
import { aiApplyNeedsAttention, aiApplyStateJoins, aiHandoffEventId, aiRunReasonSql } from "@/server/repositories/aiApplyQueueProjection";
import { candidateTeamEligibleSql } from "./candidateApplicationTeam";
import { answerEvidenceSql } from "./aiApplyRecoveryEvidence";
import { answerChecksEnabled } from "./aiApplyAgents/answerHandoff";

/** The entity namespace binds even historical notices to current team or ticket membership. */
export const AI_NOTICE_PREFIX = "ai_apply_attention:";
// A ticket assignment never grants candidate-wide access. Prefer the team copy when
// a person holds both roles, including while an owner is claiming a team question.
const eligibleTeam = `SELECT t.candidate_id,t.user_id,NULL::uuid AS application_id,
  extract(epoch FROM t.assigned_at)::text AS assignment_epoch
  FROM candidate_application_team t JOIN profiles p ON p.user_id=t.user_id
  WHERE ${candidateTeamEligibleSql("t","p")}`;
const ownerActive = `p.is_active AND p.role::text IN ('application_engineer','manager','admin')`;
export function backupManagerId() {
  const id = process.env.AI_APPLY_FALLBACK_MANAGER_ID;
  return id && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ? id : null;
}

// All reads and the insert-time access check use this same assignment rule.
function assignments(backup: string) {
  return `${eligibleTeam}
    UNION ALL
    SELECT a.candidate_id,p.user_id,a.id,'ticket:'||a.id::text
    FROM applications a JOIN profiles p ON p.user_id=a.assigned_to_user_id
    WHERE ${ownerActive} AND NOT EXISTS (SELECT FROM (${eligibleTeam}) member
      WHERE member.candidate_id=a.candidate_id AND member.user_id=p.user_id)
    UNION ALL
    SELECT a.candidate_id,backup.user_id,a.id,'backup:'||a.id::text
    FROM applications a JOIN profiles backup ON backup.user_id=${backup}::uuid
    LEFT JOIN profiles p ON p.user_id=a.assigned_to_user_id
    WHERE backup.is_active AND backup.role::text IN ('manager','admin')
      AND candidate_application_team_eligible('manager',backup.role::text,backup.role_variant)
      AND (${ownerActive}) IS NOT TRUE
      AND NOT EXISTS (SELECT FROM (${eligibleTeam}) member WHERE member.candidate_id=a.candidate_id)
      AND (EXISTS (SELECT FROM browser_worker_queue_jobs q WHERE q.application_id=a.id AND q.queue_lane='ai_apply')
        OR EXISTS (SELECT FROM browser_worker_queue_handoffs h WHERE h.application_id=a.id)
        OR EXISTS (SELECT FROM notifications n WHERE n.user_id=backup.user_id::text AND n.entity_type='ai_apply_attention:'||a.candidate_id::text||':backup:'||a.id::text))`;
}
export const aiNoticeVisibleSql = `notifications.entity_type IN (
  SELECT $2::text||assigned.candidate_id::text||':'||assigned.assignment_epoch
  FROM (${assignments("$3")}) assigned WHERE assigned.user_id=$1::text::uuid)`;
type Scope = { applications: string[] } | { candidates: string[]; answersChanged?: boolean } | { recipient: string; candidates: string[] };
interface PendingNotice {
  id: string; eventKey: string; eventId: string | null; applicationId: string; appNumber: number | null; assignmentEpoch: string;
  candidateId: string; candidate: string; job: string; userId: string;
  status: string; reason: string; questions: string[] | null; observedAt: Date | string; delivered: boolean;
  answerEvidence: string | null;
}

const currentIssueSql = (checkAnswers: boolean) => `SELECT a.id AS "applicationId", a.app_number AS "appNumber", a.candidate_id AS "candidateId",
  c.name AS candidate, j.title AS job, ai_state.status,
  CASE WHEN ai_state.status='routing_blocked' THEN ai_issue.reason ELSE ${aiRunReasonSql} END AS reason,
  CASE WHEN ai_state.status='routing_blocked' THEN e.id ELSE coalesce(ai_attempt.request_id,ai_job.id) END AS "eventId",
  CASE WHEN ai_state.status='routing_blocked' THEN ai_issue.created_at ELSE
    coalesce(ai_attempt.confirmed_at,ai_attempt.observed_at,ai_attempt.expires_at,ai_job.completed_at,
      CASE WHEN ai_job.status='queued' THEN coalesce(ai_job.pickup_after,ai_job.created_at)+interval '15 minutes' ELSE ai_job.lease_expires_at END,
      ai_job.created_at) END AS "observedAt",
  CASE WHEN ai_state.status='needs_human' THEN ai_job.result->'missingQuestions' END AS questions
  FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id
  ${aiApplyStateJoins(checkAnswers)}
  LEFT JOIN LATERAL (${aiHandoffEventId}) e ON true
  WHERE ${aiApplyNeedsAttention}`;

// A missing routing-event ID falls back to the same observed instant on every poll.
const issueEventKeySql = `md5(concat_ws('|',coalesce(b."eventId"::text,b."applicationId"::text||':'||extract(epoch FROM b."observedAt")::text),
  coalesce(b.reason,b.status)))::uuid`;

// A live connection sends invalidations only. Sample the caller's own inputs without
// running answer matching or creating a notification on every heartbeat.
export async function aiNoticeRevision(userId: string): Promise<string | null> {
  if (!isAiApplyQueueEnabled()) return null;
  const [row] = await query<{revision:string}>(`WITH mine AS MATERIALIZED (
      SELECT candidate_id,application_id,assignment_epoch FROM (${assignments("$2")}) recipients
      WHERE user_id=$1::uuid
    ), changes AS (
      SELECT concat_ws(':','member',candidate_id,assignment_epoch) AS change FROM mine
      UNION ALL
      SELECT concat_ws(':','notice',id,type,read_at,link) FROM notifications
        WHERE user_id=$1::text AND (read_at IS NULL OR starts_with(entity_type,'ai_apply_attention:'))
      UNION ALL
      SELECT concat_ws(':','job',a.id,a.assigned_to_user_id,a.application_stage,a.ae_stage,a.applied_at,a.ae_applied_at,
        q.id,q.status,q.completed_at,h.reason,h.created_at,attempt.status,attempt.confirmed_at)
      FROM mine m JOIN applications a ON a.candidate_id=m.candidate_id
        AND (m.application_id IS NULL OR m.application_id=a.id)
      LEFT JOIN LATERAL (SELECT id,status,completed_at FROM browser_worker_queue_jobs
        WHERE application_id=a.id AND queue_lane='ai_apply' ORDER BY created_at DESC,id DESC LIMIT 1) q ON true
      LEFT JOIN browser_worker_queue_handoffs h ON h.application_id=a.id
      LEFT JOIN browser_worker_submission_attempts attempt ON attempt.application_id=a.id
      WHERE (q.id IS NOT NULL OR h.application_id IS NOT NULL OR attempt.application_id IS NOT NULL)
        AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
    )
    SELECT md5(concat_ws(':',p.role,p.role_variant,(SELECT string_agg(change,',' ORDER BY change) FROM changes))) AS revision
    FROM profiles p WHERE p.user_id=$1::uuid AND p.is_active`,[userId,backupManagerId()]);
  return row?.revision ?? null;
}

export async function aiNoticeMembership(userId: string): Promise<string[]> {
  if (!isAiApplyQueueEnabled()) return [];
  try {
    const rows = await query<{ candidate_id: string }>(`SELECT DISTINCT candidate_id FROM (${assignments("$2")}) team
      WHERE team.user_id=$1 AND (application_id IS NULL
        OR EXISTS (SELECT FROM browser_worker_queue_jobs q WHERE q.application_id=team.application_id AND q.queue_lane='ai_apply')
        OR EXISTS (SELECT FROM browser_worker_queue_handoffs h WHERE h.application_id=team.application_id)
        OR EXISTS (SELECT FROM notifications n WHERE n.user_id=team.user_id::text AND n.entity_type='ai_apply_attention:'||team.candidate_id::text||':'||team.assignment_epoch))`, [userId,backupManagerId()]);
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
      SELECT * FROM (${assignments("$4")}) t
      WHERE ($2::uuid IS NULL OR t.user_id=$2::uuid) AND ${byApplication
        ? "t.candidate_id IN (SELECT candidate_id FROM applications WHERE id=ANY($1::uuid[]))"
        : "t.candidate_id=ANY($1::uuid[])"}
    ), blocked AS MATERIALIZED (
      SELECT b.* FROM (${currentIssueSql(checkAnswers)}) b
      JOIN (SELECT DISTINCT candidate_id FROM team) assigned ON assigned.candidate_id=b."candidateId"
    ), recipients AS (
      SELECT b.*,t.user_id AS "userId",t.assignment_epoch AS "assignmentEpoch",
        ${issueEventKeySql} AS "eventKey"
      FROM blocked b JOIN team t ON t.candidate_id=b."candidateId"
      WHERE t.application_id IS NULL OR b."applicationId"=t.application_id
    ), notices AS (
      SELECT r.*,md5(concat_ws(':','talentos-ai-apply',r."userId"::text,r."eventKey"::text,r."assignmentEpoch"))::uuid AS id FROM recipients r
    ), resolved AS (
      UPDATE notifications stale SET type='success',read_at=coalesce(stale.read_at,now()) FROM team t
      WHERE stale.user_id=t.user_id::text AND stale.type='warning'
        AND stale.entity_type=$3::text||t.candidate_id::text||':'||t.assignment_epoch
        AND NOT EXISTS (SELECT 1 FROM notices current_notice WHERE current_notice.id=stale.id)
      RETURNING stale.id
    )
    SELECT n.*,prior.id IS NOT NULL AS delivered,
      CASE WHEN jsonb_array_length(n.questions)>0 THEN ${answerEvidenceSql('n."candidateId"')} END AS "answerEvidence"
    FROM notices n LEFT JOIN notifications prior ON prior.id=n.id
    WHERE ${byApplication ? 'n."applicationId"' : 'n."candidateId"'}=ANY($1::uuid[])
      AND (prior.id IS NULL OR prior.type='success' OR jsonb_array_length(n.questions)>0)`,
  [ids, recipient, AI_NOTICE_PREFIX, backupManagerId()]);
  if (!rows.length) return;

  // Recheck question notices on every sync, including previously delivered ones. A teammate
  // may have approved answers while an earlier update was awaiting its evidence check.
  const questionIds = [...new Set(rows.filter(row => row.questions?.length).map(row => row.applicationId))];
  const pending = questionIds.length
    ? await (await import("./aiApplyTicketAnswers")).getAiTicketQuestionsForApplications(questionIds, undefined, { questionsOnly:true })
    : new Map<string,{ candidateId:string|null; questions:string[] }>();
  const notices = rows.flatMap(row => {
    const result = pending.get(row.applicationId);
    const questions = result && result.candidateId === row.candidateId ? result.questions : [];
    const resolved = Boolean(row.questions?.length && !questions.length);
    if (resolved && !row.delivered) return [];
    const runLink = row.eventId ? aiApplyRunHref(row.eventId) : `/application-queue?applicationId=${encodeURIComponent(row.applicationId)}`;
    const detail = resolved
      ? "Staff approved the requested answers. Only the ticket where the final answer was approved can resume automatically."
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
    SELECT n.id,n.user_id::text,CASE WHEN n.resolved THEN 'success' ELSE 'warning' END,n.title,n.body,n.link,$2::text||n.candidate_id::text||':'||n.assignment_epoch,n.event_key,n.observed_at,
      CASE WHEN n.resolved THEN now() END
    FROM jsonb_to_recordset($1::jsonb) AS n(id uuid,user_id uuid,candidate_id uuid,application_id uuid,event_key uuid,title text,body text,link text,observed_at timestamptz,assignment_epoch text,answer_evidence text,resolved boolean)
    WHERE EXISTS (SELECT 1 FROM (${currentIssueSql(checkAnswers)}) b
        WHERE b."applicationId"=n.application_id AND b."candidateId"=n.candidate_id AND ${issueEventKeySql}=n.event_key
          AND EXISTS (SELECT FROM (${assignments("$3")}) t
            WHERE t.candidate_id=n.candidate_id AND t.user_id=n.user_id AND t.assignment_epoch=n.assignment_epoch
              AND (t.application_id IS NULL OR t.application_id=n.application_id)))
      AND (n.answer_evidence IS NULL OR ${answerEvidenceSql("n.candidate_id")}=n.answer_evidence)
    ON CONFLICT (id) DO UPDATE SET type=EXCLUDED.type,title=EXCLUDED.title,body=EXCLUDED.body,link=EXCLUDED.link,
      read_at=CASE WHEN EXCLUDED.type='warning' AND (existing.type='success' OR existing.link IS DISTINCT FROM EXCLUDED.link)
        THEN NULL ELSE coalesce(existing.read_at,EXCLUDED.read_at) END
    WHERE (existing.type,existing.title,existing.body,existing.link) IS DISTINCT FROM (EXCLUDED.type,EXCLUDED.title,EXCLUDED.body,EXCLUDED.link)`,
  [JSON.stringify(notices), AI_NOTICE_PREFIX, backupManagerId()]);
}

/** Source outcomes have already committed. A notification outage must never cause a second submission. */
export async function deliverAiApplyStaffNotices(scope: Scope): Promise<void> {
  try {
    await syncAiApplyStaffNotices(scope);
  } catch (error) {
    console.error("[AI Apply] Staff notification delivery deferred to the notification feed", (error as {code?: string})?.code ?? "unknown");
  }
}
