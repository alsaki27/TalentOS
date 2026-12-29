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

/** A worker takes a Muse-stuck ticket by itself only after the hand-over's checks. */
export const museStuckHeldSql = (alias = "a") => `(${museStuckSql(alias)} AND NOT ${museHandedOverSql(alias)})`;
