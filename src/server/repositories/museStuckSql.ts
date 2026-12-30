import { STUCK_CATEGORIES } from "@/lib/museQueue";

/**
 * "Muse stuck" comes from the stage history, not from the current stage: a ticket handed to a lab
 * worker moves back to Ready for AE Application and is still a Muse-stuck ticket.
 */
const latestPass = (alias: string, column: string) => `(SELECT h.${column} FROM application_stage_history h
  WHERE h.application_id = ${alias}.id AND (h.from_stage = 'ready_for_muse' OR h.to_stage = 'ready_for_muse')
  ORDER BY h.changed_at DESC LIMIT 1)`;

/** The latest Muse pass ended in the AE queue. A ticket with no recorded pass counts by its stage. */
export const museStuckSql = (alias = "a") => `COALESCE(${latestPass(alias, "to_stage")} = 'grunter_apply',
  COALESCE(${alias}.application_stage, ${alias}.ae_stage) = 'grunter_apply', FALSE)`;

export const museStuckReasonSql = (alias = "a") => `(CASE WHEN ${latestPass(alias, "to_stage")} = 'grunter_apply'
  THEN ${latestPass(alias, "reason")} END)`;

export const museStuckAtSql = (alias = "a") => latestPass(alias, "changed_at");

/** The ticket was already given to a lab worker for this Muse stop. */
export const museHandedOverSql = (alias = "a") => `EXISTS (SELECT 1 FROM application_stage_history sent
  WHERE sent.application_id = ${alias}.id AND sent.source = 'muse_handover'
    AND sent.changed_at >= COALESCE(${museStuckAtSql(alias)}, '-infinity'::timestamptz))`;

/** Sent to a lab worker that has not started it yet. Needs the AI Apply queue tables. */
export const labWorkerWaitingSql = (alias = "a") => `(EXISTS (SELECT 1 FROM browser_worker_queue_handoffs waiting
    WHERE waiting.application_id = ${alias}.id AND waiting.reason = 'staff_reset_waiting_worker')
  OR EXISTS (SELECT 1 FROM browser_worker_queue_jobs queued
    WHERE queued.application_id = ${alias}.id AND queued.queue_lane = 'ai_apply' AND queued.status = 'queued'))`;

/** A worker takes a Muse-stuck ticket by itself only after the hand-over's checks. */
export const museStuckHeldSql = (alias = "a") => `(${museStuckSql(alias)} AND NOT ${museHandedOverSql(alias)})`;

/** The AE Queue is every reviewed ticket that is not with Muse. Needs the application "a" and its candidate "c". */
export const aeQueueScopeSql = `(COALESCE(a.application_stage, a.ae_stage) IN ('grunter_apply', 'ready_for_application')
  AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
  AND a.status NOT IN ('applied','rejected','withdrawn','closed') AND a.source_type IS DISTINCT FROM 'custom_interview'
  AND c.pipeline_stage IS DISTINCT FROM 'dropped' AND c.pipeline_stage IS DISTINCT FROM 'paused')`;

/** Applied tickets that passed through the AE Queue. */
export const aeQueueAppliedSql = `((a.applied_at IS NOT NULL OR a.ae_applied_at IS NOT NULL
    OR COALESCE(a.application_stage, a.ae_stage) = 'applied')
  AND EXISTS (SELECT 1 FROM application_stage_history ae_history WHERE ae_history.application_id = a.id
    AND (ae_history.to_stage = 'grunter_apply'
      OR (ae_history.to_stage = 'applied' AND ae_history.from_stage IN ('grunter_apply', 'ready_for_application')))))`;

/** Muse got stuck, in one category or "any". The patterns come from the code, never from the request. */
export function museStuckCategorySql(category: string): string {
  if (category === "any") return museStuckSql("a");
  if (!STUCK_CATEGORIES.some(item => item.key === category)) return "FALSE";
  const cases = STUCK_CATEGORIES.filter(item => item.pattern)
    .map(item => `WHEN ${museStuckReasonSql("a")} ~* '${item.pattern}' THEN '${item.key}'`).join(" ");
  return `(${museStuckSql("a")} AND (CASE ${cases} ELSE 'other' END) = '${category}')`;
}
