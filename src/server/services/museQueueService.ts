import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { isOnCompanyList, STARTING_VERY_LARGE_COMPANIES } from "@/lib/veryLargeCompanies";
import { isVeryLargeCompany, listVeryLargeCompanies } from "@/server/services/veryLargeCompanyService";
import { sameOpeningSql } from "@/server/services/ticketGate";
import {
  canMoveMuseStage, GRUNTER_STAGE, MUSE_STAGE, museNumberFromName,
  type MuseQueueData, type MuseQueueEvent, type FromMuse, type MuseTicket, type AeRowDetails,
} from "@/lib/museQueue";
import { labWorkerWaitingSql, museHandedOverSql, museStuckReasonSql, museStuckSql } from "@/server/repositories/museStuckSql";
import { autoHandOver, handoverBlockers } from "@/server/services/museHandoverService";
import { query, queryOne, sql } from "@/server/db/neon";
import { APPROVED_RESUME_PDF_JOIN } from "@/server/repositories/applicationsRepository";
import { manualApplyBlockedFor, museMoveBlockedSql } from "@/server/repositories/aiApplyQueueProjection";
import { easyApplyProjectionSql } from "@/server/repositories/jobEasyApplyRepository";

export class MuseQueueError extends Error {
  /** True when confirming the saved résumé would clear the refusal. */
  needsResumeApproval = false;
  constructor(message: string, public status = 409) { super(message); }
}

export interface MuseActor { userId: string; name: string }

export const EASY_APPLY_REASON = "LinkedIn Easy Apply. A person has to apply.";
/** True only for a job verified as LinkedIn Easy Apply. Needs the job joined as "j". */
export const linkedInEasyApply = () => `COALESCE((${easyApplyProjectionSql("j")}) @> '{"mode":"native","platform":"linkedin"}'::jsonb, FALSE)`;

const STAGE = "COALESCE(a.application_stage, a.ae_stage)";
/** Refuses work on a ticket another Muse worker holds. Staff release it first; a Muse claims it first. */
export async function assertMuseCanAct(applicationId: string, actorName: string) {
  const ticket = await queryOne<{ stage: string; claimed_by_muse: number | null }>(
    `SELECT ${STAGE} AS stage, k.muse_number AS claimed_by_muse
       FROM applications a LEFT JOIN muse_claims k ON k.application_id = a.id WHERE a.id = $1`,
    [applicationId],
  );
  if (ticket?.stage !== MUSE_STAGE) return;
  const muse = museNumberFromName(actorName);
  if (ticket.claimed_by_muse && ticket.claimed_by_muse !== muse) {
    throw new MuseQueueError(`Muse ${ticket.claimed_by_muse} has claimed this ticket. Press Release first.`);
  }
  if (!ticket.claimed_by_muse && muse) throw new MuseQueueError("Claim this ticket first.");
}

/** Muse never takes work for a candidate who is inactive, paused or dropped. Needs the candidate joined as "c". */
const WORKING = "(c.status = 'active' AND c.pipeline_stage IS DISTINCT FROM 'dropped' AND c.pipeline_stage IS DISTINCT FROM 'paused')";

const OPEN = `a.applied_at IS NULL AND a.ae_applied_at IS NULL
  AND a.status NOT IN ('applied','rejected','withdrawn','closed') AND a.source_type IS DISTINCT FROM 'custom_interview'`;

/** Moves one ticket between Ready for AE Application, the Muse queue and the AE queue. */
export async function moveMuseStage(applicationId: string, to: string, actor: MuseActor, reason?: string) {
  await assertMuseCanAct(applicationId, actor.name);
  const ticket = await queryOne<{ stage: string; export_id: string | null; open: boolean; easy_apply: boolean; working: boolean }>(
    `SELECT ${STAGE} AS stage, approved_pdf.id::text AS export_id, (${OPEN}) AS open,
         ${linkedInEasyApply()} AS easy_apply, ${WORKING} AS working
       FROM applications a
       LEFT JOIN jobs j ON j.id = a.job_id
       LEFT JOIN candidates c ON c.id = a.candidate_id
       LEFT JOIN application_resume_versions rv ON rv.id = a.tailored_resume_version_id
       ${APPROVED_RESUME_PDF_JOIN}
      WHERE a.id = $1`,
    [applicationId],
  );
  if (!ticket) throw new MuseQueueError("Application not found", 404);
  if (!canMoveMuseStage(ticket.stage, to)) {
    throw new MuseQueueError(to !== MUSE_STAGE ? "This ticket cannot move there from its current stage."
      : !ticket.open ? "This ticket is already applied or closed."
      : ticket.stage === "in_ai_pipeline" ? "The résumé is still in the AI pipeline. Pick Muse once it reaches Ready for AE Review."
      : "Move the ticket to the AE Queue first, then send it to Muse.");
  }
  if (!ticket.open) throw new MuseQueueError("This ticket is already applied or closed.");
  if (to === MUSE_STAGE && !ticket.working) {
    throw new MuseQueueError("This candidate is inactive, paused or dropped, so Muse does not apply for them.");
  }
  if (to === MUSE_STAGE && ticket.easy_apply) {
    throw new MuseQueueError("This is a LinkedIn Easy Apply job, so it is on the AE queue instead of going to Muse.");
  }
  if (to === MUSE_STAGE && !ticket.export_id) {
    throw Object.assign(new MuseQueueError("This ticket has no approved résumé PDF, so Muse cannot apply. Approve the résumé first."),
      { needsResumeApproval: true });
  }
  let note = reason?.trim().slice(0, 1000) || null;
  if (to === GRUNTER_STAGE && !note) {
    // A Muse login must say what stopped it. Staff picking the stage in the Application Queue have no box for a reason.
    if (museNumberFromName(actor.name)) throw new MuseQueueError("Say why Muse is stuck.", 400);
    note = `Moved by ${actor.name}.`;
  }

  // A worker holding the ticket, or a submission nobody has confirmed, could mean two applications.
  const queue = isAiApplyQueueEnabled();
  const toMuse = to === MUSE_STAGE;
  const parked = `EXISTS (SELECT 1 FROM browser_worker_queue_jobs p WHERE p.application_id = a.id
    AND p.queue_lane = 'ai_apply' AND p.status = 'parked')`;
  const blocked = queue ? `AND NOT (${museMoveBlockedSql("a")}${toMuse ? ` OR ${parked}` : ""})` : "";
  const connection = sql();
  const actorMuse = museNumberFromName(actor.name);
  // Recheck ownership after the ticket lock: a claim may have arrived since
  // assertMuseCanAct read the ticket. Claiming uses this same application lock.
  const ownerCheck = `AND ($3 <> '${MUSE_STAGE}' OR (
    NOT EXISTS (SELECT 1 FROM muse_claims k WHERE k.application_id=a.id
      AND ($7::int IS NULL OR k.muse_number <> $7))
    AND ($7::int IS NULL OR EXISTS (SELECT 1 FROM muse_claims k WHERE k.application_id=a.id AND k.muse_number=$7))))`;
  const results = await connection.transaction<{ id: string }[]>([
    connection.query("SELECT id FROM applications WHERE id = $1 FOR UPDATE", [applicationId]),
    // A PC claiming this ticket right now either finishes first, and blocks the move, or waits.
    ...(queue ? [connection.query(
      "SELECT id FROM browser_worker_queue_jobs WHERE application_id = $1 AND queue_lane = 'ai_apply' FOR UPDATE", [applicationId])] : []),
    connection.query(
      `WITH moved AS (
         UPDATE applications a SET application_stage = $2, ae_stage = $2, status = 'in_progress',
           application_stage_changed_at = now(), application_stage_changed_by_user_id = $4, application_stage_changed_by_name = $5,
           ae_stage_updated_at = now(), ae_stage_updated_by_user_id = $4, ae_stage_updated_by_name = $5, updated_at = now()
         WHERE a.id = $1 AND ${STAGE} = $3 AND ${OPEN} ${blocked} ${ownerCheck}
         RETURNING a.id
       ), unclaimed AS (
         DELETE FROM muse_claims WHERE application_id IN (SELECT id FROM moved)
       ), history AS (
         INSERT INTO application_stage_history (application_id, from_stage, to_stage, changed_by_user_id, changed_by_name, reason, source)
         SELECT id, $3, $2, $4, $5, $6, 'queue' FROM moved
       )${queue ? `, cancelled_handoffs AS (
         DELETE FROM browser_worker_queue_handoffs WHERE application_id IN (SELECT id FROM moved)
           AND reason IN ('review_handoff_pending'${toMuse ? ", 'staff_reset_waiting_worker'" : ""})
       )${toMuse ? `, cancelled_jobs AS (
         UPDATE browser_worker_queue_jobs SET status='failed', completed_at=now(),
           result='{"status":"failed","reason":"worker_pickup_timed_out"}'::jsonb,
           result_hash=encode(sha256(convert_to('worker_pickup_timed_out', 'UTF8')), 'hex')
         WHERE application_id IN (SELECT id FROM moved) AND queue_lane='ai_apply' AND status='queued'
       )` : ""}` : ""}
       SELECT id FROM moved`,
      [applicationId, to, ticket.stage, actor.userId, actor.name, note, actorMuse],
    ),
  ]);
  const moved = results[results.length - 1][0];
  if (!moved) {
    await assertMuseCanAct(applicationId, actor.name);
    throw new MuseQueueError("AI Apply is working on this ticket, or its submission is not confirmed. Check it in AI Apply Queue, then try again.");
  }
  const handover = to === GRUNTER_STAGE && reason?.trim() ? await autoHandOver(applicationId, actor) : null;
  return { id: moved.id, stage: handover?.sent ? "ready_for_application" : to, handover };
}

/** Gives one free ticket to one Muse worker. The primary key makes two claims on a ticket impossible. */
export async function claimMuseTicket(applicationId: string, muse: number, actor: MuseActor) {
  const connection = sql();
  const results = await connection.transaction<{ id: string }[]>([
    connection.query("SELECT id FROM applications WHERE id=$1 FOR UPDATE", [applicationId]),
    connection.query(
    `INSERT INTO muse_claims (application_id, muse_number, claimed_by)
     SELECT a.id, $2, $3 FROM applications a JOIN candidates c ON c.id = a.candidate_id
      WHERE a.id = $1 AND ${STAGE} = '${MUSE_STAGE}' AND ${OPEN} AND ${WORKING}
     ON CONFLICT (application_id) DO NOTHING
     RETURNING application_id AS id`,
    [applicationId, muse, actor.userId]),
  ]);
  const claimed = results[results.length - 1][0];
  if (claimed) return;
  const holder = await queryOne<{ muse_number: number }>("SELECT muse_number FROM muse_claims WHERE application_id = $1", [applicationId]);
  if (holder?.muse_number === muse) return;
  throw new MuseQueueError(holder ? `Muse ${holder.muse_number} already claimed this ticket. Pick another.` : "This ticket cannot be claimed. It left the Muse queue, or its candidate is paused or dropped.");
}

export async function releaseMuseTicket(applicationId: string) {
  await query("DELETE FROM muse_claims WHERE application_id = $1", [applicationId]);
}

/** Another ticket for the same opening is already applied or queued. Needs the application "a" and its job "j". */
export const APPLIED_OR_QUEUED_ELSEWHERE = `EXISTS (SELECT 1 FROM applications o LEFT JOIN jobs oj ON oj.id = o.job_id
  WHERE o.candidate_id = a.candidate_id AND o.id <> a.id
    AND (o.applied_at IS NOT NULL OR COALESCE(o.application_stage, o.ae_stage) IN ('${MUSE_STAGE}', '${GRUNTER_STAGE}')
      -- Handed to a lab worker it sits in Ready for AE Application again, and still counts.
      OR (${museStuckSql("o")} AND o.status NOT IN ('rejected','withdrawn','closed')))
    AND (o.job_id = a.job_id OR ${sameOpeningSql("oj", "j")}))`;

/**
 * Puts a ticket whose review just finished into the Muse queue. It stays in Ready for AE Application
 * when Muse must not take it: LinkedIn Easy Apply, a very large company, a duplicate, an inactive or
 * dropped candidate, or no approved résumé. Returns whether it moved. "held" hears why it did not.
 */
export async function autoSendToMuse(applicationId: string, actor: MuseActor, beforeMove: () => Promise<unknown>,
  held: (why: string) => void = () => {}) {
  try {
    const ticket = await queryOne<{ company: string | null; working: boolean; easy_apply: boolean; duplicate: boolean }>(
      `SELECT j.company, ${WORKING} AS working, ${linkedInEasyApply()} AS easy_apply,
         ${APPLIED_OR_QUEUED_ELSEWHERE} AS duplicate
       FROM applications a JOIN candidates c ON c.id = a.candidate_id LEFT JOIN jobs j ON j.id = a.job_id
       WHERE a.id = $1 AND a.source_type IS DISTINCT FROM 'custom_interview'`,
      [applicationId],
    );
    const why = !ticket ? "Muse does not apply for this ticket."
      : !ticket.working ? "This candidate is inactive, paused or dropped, so Muse does not apply for them."
      : ticket.easy_apply ? "This is a LinkedIn Easy Apply job, so a person has to apply."
      : ticket.duplicate ? "Another ticket for the same job is already applied or queued."
      : await isVeryLargeCompany(ticket.company) ? "This is a very large company, so an AE applies."
      : null;
    if (why) { held(why); return false; }
    await beforeMove();
    await moveMuseStage(applicationId, MUSE_STAGE, actor, "Review finished");
    return true;
  } catch (error) {
    console.warn("[muse-queue] Reviewed ticket stays in Ready for AE Application", applicationId,
      error instanceof Error ? error.message : typeof error);
    held(error instanceof MuseQueueError ? error.message : "It could not be sent to Muse. Try the stage again.");
    return false;
  }
}

export async function askMuseQuestion(applicationId: string, question: string, actor: MuseActor) {
  await assertMuseCanAct(applicationId, actor.name);
  const text = question.trim();
  if (!text || text.length > 2000) throw new MuseQueueError("Type the question (up to 2,000 characters).", 400);
  const saved = await queryOne<{ id: string }>(
    `INSERT INTO muse_questions (application_id, question, asked_by)
     SELECT a.id, $2, $3 FROM applications a WHERE a.id = $1 AND ${STAGE} = '${MUSE_STAGE}'
     RETURNING id`,
    [applicationId, text, actor.userId],
  );
  if (!saved) throw new MuseQueueError("This ticket is no longer in the Muse queue.");
  return saved;
}

export async function answerMuseQuestion(questionId: string, answer: string, actor: MuseActor) {
  // Muse must never answer its own question: that would be a guess.
  if (museNumberFromName(actor.name)) throw new MuseQueueError("A staff member has to answer this question.", 403);
  const text = answer.trim();
  if (!text || text.length > 4000) throw new MuseQueueError("Type the answer (up to 4,000 characters).", 400);
  const saved = await queryOne<{ id: string }>(
    `UPDATE muse_questions SET answer = $2, answered_by = $3, answered_by_name = $4, answered_at = now()
      WHERE id = $1 RETURNING id`,
    [questionId, text, actor.userId, actor.name],
  );
  if (!saved) throw new MuseQueueError("Question not found", 404);
}

const QUESTIONS_JSON = `COALESCE((SELECT json_agg(json_build_object('id', q.id, 'question', q.question, 'askedAt', q.asked_at,
    'answer', q.answer, 'answeredBy', q.answered_by_name, 'answeredAt', q.answered_at) ORDER BY q.asked_at)
  FROM muse_questions q WHERE q.application_id = a.id), '[]'::json)`;

const AI_APPLY_QUEUED = `EXISTS (SELECT 1 FROM browser_worker_queue_jobs r WHERE r.application_id = a.id
  AND r.queue_lane = 'ai_apply' AND r.status = 'queued')`;

/** A failed check must not take the whole queue down; the row then offers no send button. */
const labBlockers = (ids: string[]) => handoverBlockers(ids).catch(error => {
  console.warn("[muse-handover] Could not check tickets", error instanceof Error ? error.message : typeof error);
  return new Map<string, null>();
});

/** The AE Queue's own details for the rows of one page. */
export async function aeRowDetails(applicationIds: string[]): Promise<Map<string, AeRowDetails>> {
  if (!applicationIds.length) return new Map();
  const queue = isAiApplyQueueEnabled();
  const rows = await query<AeRowDetails & { id: string; company: string | null }>(
    `SELECT a.id, j.company, ${museStuckSql("a")} AS "museStuck", ${museStuckReasonSql("a")} AS "stuckReason",
        ${museHandedOverSql("a")} AS "handedOver", ${linkedInEasyApply()} AS "easyApply",
        ${APPLIED_OR_QUEUED_ELSEWHERE} AS duplicate, ${AI_APPLY_QUEUED} AS "aiApplyQueued",
        ${queue ? labWorkerWaitingSql("a") : "FALSE"} AS "waitingForWorker",
        ${queue ? `(${manualApplyBlockedFor("a", true)})` : "FALSE"} AS "applyHeld",
        ${queue ? `(${museMoveBlockedSql("a")} OR EXISTS (SELECT 1 FROM browser_worker_queue_jobs p
          WHERE p.application_id = a.id AND p.queue_lane = 'ai_apply' AND p.status = 'parked'))` : "FALSE"} AS "museHeld",
        ${QUESTIONS_JSON} AS questions, a.application_stage_changed_at AS "stageChangedAt"
      FROM applications a LEFT JOIN jobs j ON j.id = a.job_id
     WHERE a.id = ANY($1::uuid[])`,
    [applicationIds],
  );
  const big = await listVeryLargeCompanies().catch(() => STARTING_VERY_LARGE_COMPANIES);
  const blockers = await labBlockers(rows.filter(row => row.museStuck).map(row => row.id));
  return new Map(rows.map(({ id, company, ...row }) => [id, {
    ...row, veryLargeCompany: isOnCompanyList(company, big), ...(blockers.has(id) && { labBlocker: blockers.get(id) }),
  }]));
}

export async function listMuseQueue(stage: typeof MUSE_STAGE | typeof GRUNTER_STAGE, viewerName: string,
  since = new Date(new Date().setUTCHours(0, 0, 0, 0)), options: { skipBlockers?: boolean } = {}): Promise<MuseQueueData> {
  const tickets = await query<MuseTicket>(
      `SELECT a.id, a.app_number AS "appNumber", a.candidate_id AS "candidateId", c.name AS "candidateName",
         j.title AS "jobTitle", j.company, COALESCE(j.apply_url, j.source_url) AS "applyUrl",
         k.muse_number AS "claimedBy", k.claimed_at AS "claimedAt", approved_pdf.id::text AS "resumeExportId", a.proof_url IS NOT NULL AS "hasProof",
         ${museStuckReasonSql("a")} AS "stuckReason", ${museStuckSql("a")} AS "museStuck", ${museHandedOverSql("a")} AS "handedOver",
         a.application_stage_changed_at AS "stageChangedAt", ${STAGE} AS stage,
         ${linkedInEasyApply()} AS "easyApply", ${APPLIED_OR_QUEUED_ELSEWHERE} AS duplicate,
         ${AI_APPLY_QUEUED} AS "aiApplyQueued", ${QUESTIONS_JSON} AS questions
       FROM applications a
       JOIN candidates c ON c.id = a.candidate_id
       LEFT JOIN jobs j ON j.id = a.job_id
       LEFT JOIN muse_claims k ON k.application_id = a.id
       LEFT JOIN application_resume_versions rv ON rv.id = a.tailored_resume_version_id
       ${APPROVED_RESUME_PDF_JOIN}
       -- The AE queue is every reviewed ticket that is not with Muse, whoever the candidate is.
       WHERE ${stage === GRUNTER_STAGE
         ? `${STAGE} IN ($1, 'ready_for_application') AND ${OPEN} AND c.pipeline_stage IS DISTINCT FROM 'dropped' AND c.pipeline_stage IS DISTINCT FROM 'paused'`
         : `${STAGE} = $1 AND ${OPEN} AND ${WORKING}`}
       ORDER BY a.application_stage_changed_at DESC NULLS LAST, a.app_number DESC NULLS LAST
       LIMIT 500`,
      [stage],
  );
  // The AE queue also applies tickets straight from Ready for AE Application.
  const appliedFrom = stage === GRUNTER_STAGE
    ? `h.from_stage IN ('${GRUNTER_STAGE}', 'ready_for_application')`
    : `h.from_stage = '${MUSE_STAGE}'`;
  const movedSince = (condition: string) => query<MuseQueueEvent>(
    `SELECT DISTINCT ON (a.id) a.candidate_id AS "candidateId", c.name AS "candidateName"
       FROM application_stage_history h
       JOIN applications a ON a.id = h.application_id
       JOIN candidates c ON c.id = a.candidate_id
       LEFT JOIN jobs j ON j.id = a.job_id
      WHERE h.changed_at >= $1 AND ${condition}`,
    [since.toISOString()],
  );
  const [appliedToday, sentToGrunterToday] = await Promise.all([
    movedSince(`h.to_stage = 'applied' AND ${appliedFrom}`),
    movedSince(`h.to_stage = '${GRUNTER_STAGE}'`),
  ]);
  const big = await listVeryLargeCompanies().catch(() => STARTING_VERY_LARGE_COMPANIES);
  for (const ticket of tickets) ticket.veryLargeCompany = isOnCompanyList(ticket.company, big);
  if (stage === GRUNTER_STAGE && !options.skipBlockers) {
    const blockers = await labBlockers(tickets.filter(ticket => ticket.museStuck).map(ticket => ticket.id));
    for (const ticket of tickets) if (blockers.has(ticket.id)) ticket.labBlocker = blockers.get(ticket.id);
  }
  const fromMuse = stage === GRUNTER_STAGE ? await query<FromMuse>(
    `SELECT a.candidate_id AS "candidateId", s.last >= $1 AS today,
         CASE WHEN ${STAGE} = 'applied' THEN 'applied'
           WHEN ${STAGE} = '${MUSE_STAGE}' THEN 'back_with_muse'
           WHEN ${STAGE} IN ('${GRUNTER_STAGE}', 'ready_for_application') AND ${OPEN}
             AND c.pipeline_stage IS DISTINCT FROM 'dropped' AND c.pipeline_stage IS DISTINCT FROM 'paused' THEN 'open'
           ELSE 'other' END AS now
       FROM (SELECT application_id, max(changed_at) AS last FROM application_stage_history
              WHERE to_stage = '${GRUNTER_STAGE}' GROUP BY application_id) s
       JOIN applications a ON a.id = s.application_id
       JOIN candidates c ON c.id = a.candidate_id`,
    [since.toISOString()],
  ) : undefined;
  return { tickets, appliedToday, sentToGrunterToday, fromMuse, viewerMuse: museNumberFromName(viewerName) };
}
