import { summarizeSubmissionObservations, type AuditedSubmissionEvent } from "@/lib/submissionRecordAudit";
import { query } from "@/server/db/neon";

const pageSize = 1000;
const maxEvents = 50000;

/** Read-only, active-candidate audit. Reviewers must approve any proposed fact separately. */
export async function auditSubmissionRecordObservations(candidateId: string | null = null) {
  const events: AuditedSubmissionEvent[] = [];
  let cursor: string | null = null;
  for (;;) {
    const batch: AuditedSubmissionEvent[] = await query<AuditedSubmissionEvent>(
      `SELECT s.id,s.candidate_id AS "candidateId",s.instance_id AS "instanceId",
              s.question,s.answer,s.page_url AS "pageUrl",s.field_key AS "fieldKey",
              s.field_type AS "fieldType",s.event_type AS "eventType",s.recorded_at AS "recordedAt"
         FROM candidate_submission_records s JOIN candidates c ON c.id=s.candidate_id
        WHERE c.status='active' AND COALESCE(c.pipeline_stage,'not_started') NOT IN ('paused','placed','dropped')
          AND ($1::uuid IS NULL OR s.candidate_id=$1::uuid)
          AND ($2::uuid IS NULL OR s.id>$2::uuid)
          AND length(s.answer) BETWEEN 1 AND 1500
        ORDER BY s.id LIMIT $3`, [candidateId, cursor, pageSize]);
    events.push(...batch);
    if (batch.length < pageSize) break;
    if (events.length >= maxEvents) {
      return { complete: false, scanned: events.length, groups: [] as ReturnType<typeof summarizeSubmissionObservations> };
    }
    cursor = batch[batch.length - 1].id;
  }
  const groups = summarizeSubmissionObservations(events);
  return { complete: true, scanned: events.length, groups,
    conflicts: groups.filter(group => group.conflict).length,
    referenceQuestions: groups.filter(group => group.requiresReference).length };
}
