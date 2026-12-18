import { summarizeSubmissionObservations, type AuditedSubmissionEvent, type CandidateAuditIdentity } from "@/lib/submissionRecordAudit";
import { query } from "@/server/db/neon";
import { dismissalColumnsReady } from "./submissionSchema";

const pageSize = 1000;
const maxEvents = 50000;

/** Read-only, active-candidate audit. Reviewers must approve any proposed fact separately. */
export async function auditSubmissionRecordObservations(candidateId: string | null = null) {
  const [identities, saved, origins] = await Promise.all([
    query<{ candidateId: string; email: string | null; accountEmail: string | null }>(
      `SELECT id AS "candidateId",email,account_email AS "accountEmail" FROM candidates
        WHERE status='active' AND COALESCE(pipeline_stage,'not_started') NOT IN ('paused','placed','dropped')
          AND ($1::uuid IS NULL OR id=$1::uuid) LIMIT 501`, [candidateId]),
    query<{ candidateId: string; questionKey: string }>(
      `SELECT candidate_id AS "candidateId",question_key AS "questionKey" FROM (
        SELECT DISTINCT ON (id) id,candidate_id,question_key,review_state
          FROM candidate_application_facts
         WHERE ($1::uuid IS NULL OR candidate_id=$1::uuid)
         ORDER BY id,revision DESC
      ) latest WHERE review_state <> 'revoked' LIMIT 20001`, [candidateId]),
    query<{ host: string }>(
      `SELECT DISTINCT lower(substring(u.url FROM '^https://([^/?#]+)')) AS host
         FROM jobs j CROSS JOIN LATERAL (VALUES (j.apply_url),(j.source_url)) AS u(url)
        WHERE j.is_active=true AND u.url LIKE 'https://%' LIMIT 5001`, []),
  ]);
  if (identities.length > 500 || saved.length > 20000 || origins.length > 5000) {
    return { complete: false, scanned: 0, latestFields: 0, groups: [], skipped: {}, reason: "audit_scope_too_large" };
  }
  const profiles: CandidateAuditIdentity[] = identities.map(item => ({ candidateId:item.candidateId,
    emails:[item.email,item.accountEmail].filter((value): value is string => !!value) }));
  const savedQuestions = new Map<string, Set<string>>();
  for (const item of saved) {
    const questions = savedQuestions.get(item.candidateId) ?? new Set<string>();
    questions.add(item.questionKey); savedQuestions.set(item.candidateId, questions);
  }
  const events: AuditedSubmissionEvent[] = [];
  let cursor: string | null = null;
  const removed = (await dismissalColumnsReady()) ? "AND s.dismissed_at IS NULL" : "";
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
          ${removed}
        ORDER BY s.id LIMIT $3`, [candidateId, cursor, pageSize]);
    events.push(...batch);
    if (batch.length < pageSize) break;
    if (events.length >= maxEvents) {
      return { complete: false, scanned: events.length, latestFields: 0, groups: [], skipped: {}, reason: "audit_event_limit" };
    }
    cursor = batch[batch.length - 1].id;
  }
  const trustedHosts = new Set(origins.map(item => item.host).filter(Boolean));
  const audit = summarizeSubmissionObservations(events, profiles, savedQuestions, trustedHosts);
  return { complete: true, scanned: events.length, ...audit,
    statuses: Object.fromEntries([...new Set(audit.groups.map(group => group.status))]
      .map(status => [status, audit.groups.filter(group => group.status === status).length])) };
}
