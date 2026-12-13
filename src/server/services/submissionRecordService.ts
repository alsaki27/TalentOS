import { query, queryOne } from "@/server/db/neon";
import { DismissalMigrationMissing, dismissalColumnsReady } from "./submissionSchema";
import { SENSITIVE_SUBMISSION_FIELD, submissionRecordHash, type SubmissionRecord, type SubmissionRecordInput, type SubmissionView } from "@/lib/submissionRecords";

export const RECORDABLE_CANDIDATE_SQL = "status = 'active' AND COALESCE(pipeline_stage, 'not_started') NOT IN ('paused','placed','dropped')";
export async function listRecordingCandidates(scopedCandidateId: string | null) {
  return query<{ id: string; name: string; pipeline_stage: string | null }>(
    `SELECT id,name,pipeline_stage FROM candidates WHERE ${RECORDABLE_CANDIDATE_SQL}
       AND ($1::uuid IS NULL OR id=$1::uuid) ORDER BY name,id`, [scopedCandidateId]);
}

export async function saveSubmissionRecords(records: SubmissionRecordInput[], actorId: string, keyId: string) {
  const incoming = await Promise.all(records.map(async r => ({ ...r, content_hash: await submissionRecordHash(r) })));
  if (!incoming.length) return { accepted: [] as string[], conflicts: [] as string[] };
  // One SQL statement inserts the batch atomically. Never update or relabel a recorded answer.
  // A second query distinguishes true retries from an event ID reused for different content.
  await query(`INSERT INTO candidate_submission_records
    (event_id,candidate_id,instance_id,instance_name,recorded_by,extension_key_id,
     question,answer,page_url,page_title,field_key,field_type,event_type,recorded_at,content_hash)
    SELECT r.id,r.candidate_id,r.instance_id,r.instance_name,$2::uuid,$3::uuid,
           r.question,r.answer,r.page_url,r.page_title,r.field_key,r.field_type,r.event_type,r.recorded_at,r.content_hash
      FROM jsonb_to_recordset($1::jsonb) AS r(id uuid,candidate_id uuid,instance_id uuid,instance_name text,
        question text,answer text,page_url text,page_title text,field_key text,field_type text,event_type text,
        recorded_at timestamptz,content_hash text)
      JOIN candidates c ON c.id=r.candidate_id
     WHERE c.status='active' AND COALESCE(c.pipeline_stage,'not_started') NOT IN ('paused','placed','dropped')
       AND EXISTS (SELECT 1 FROM extension_api_keys k JOIN profiles p ON p.user_id=k.owner_user_id
                    WHERE k.id=$3::uuid AND k.revoked_at IS NULL AND p.is_active=true
                      AND p.user_id=$2::uuid AND (k.candidate_id IS NULL OR k.candidate_id=r.candidate_id)
                      AND 'extension:submission-records:write'=ANY(k.scopes))
    ON CONFLICT(instance_id,event_id) DO NOTHING`, [JSON.stringify(incoming), actorId, keyId]);
  const existing = await query<{ event_id: string; instance_id: string; content_hash: string; recorded_by: string | null }>(
    `SELECT s.event_id,s.instance_id,s.content_hash,s.recorded_by FROM candidate_submission_records s
     JOIN jsonb_to_recordset($1::jsonb) AS r(id uuid,instance_id uuid)
       ON s.event_id=r.id AND s.instance_id=r.instance_id`, [JSON.stringify(incoming)]);
  const accepted: string[] = [], conflicts: string[] = [];
  for (const record of incoming) {
    const saved = existing.find(r => r.event_id === record.id && r.instance_id === record.instance_id);
    (saved?.content_hash === record.content_hash && saved.recorded_by === actorId ? accepted : conflicts).push(record.id);
  }
  return { accepted, conflicts };
}

const NORMALIZED_QUESTION = (alias: string) => String.raw`lower(btrim(regexp_replace(${alias}.question, '\s+', ' ', 'g')))`;
// Mirrors submissionAnswer.ts: entries it cannot turn into an answer are "unused".
const UNUSED_SQL = String.raw`(
  btrim(s.answer) = '' OR s.field_type IN ('hidden','password','file')
  OR (s.question || ' ' || s.field_key || ' ' || s.field_type) ~* $2
  OR (s.field_type IN ('select','select-one','select-multiple') AND (
        s.answer ~ '^\s*\[\s*\]\s*$' OR s.answer ~ '"value"\s*:\s*""'
        OR s.answer ~* '"text"\s*:\s*"\s*(please )?(select|choose)( one| an option)?[.…]*\s*"'))
  OR (s.field_type = 'radio' AND s.answer ~ '"checked"\s*:\s*false'))`;
/** Edits of one field within this gap belong to the same sitting; only the last one counts. */
const SAME_SITTING = "interval '6 hours'";
const SENSITIVE_PATTERN = SENSITIVE_SUBMISSION_FIELD.source.replaceAll("\\b", "\\y");

// Read-only classification of every event of one candidate ($1 = candidate, $2 = sensitive-field pattern).
// Nothing is modified: each event is shown, or hidden for exactly one reason.
//  - superseded: a later event edited the same field of the same page within one sitting
//  - unused:     empty, placeholder, unchecked, sensitive or otherwise not an answer
//  - duplicate:  the same question and answer (newest is shown; a verified one always wins)
//  - dismissed:  removed by staff
// Verified events are never hidden.
const classifiedSql = (dismissal: boolean) => String.raw`WITH base AS (
    SELECT s.id, s.received_at, s.recorded_at, s.approved_at, ${dismissal ? "s.dismissed_at" : "NULL::timestamptz"} AS dismissed_at, s.field_type,
      md5(s.instance_id::text || '|' || s.page_url || '|' || s.page_title || '|' || s.field_key) AS field_ref,
      md5(${NORMALIZED_QUESTION("s")}) AS question_ref, md5(s.answer) AS answer_ref, ${UNUSED_SQL} AS unused
    FROM candidate_submission_records s WHERE s.candidate_id = $1
  ), sittings AS (
    SELECT b.*, (b.approved_at IS NULL AND COALESCE(lead(b.recorded_at) OVER (PARTITION BY b.field_ref ORDER BY b.recorded_at, b.id)
      - b.recorded_at <= ${SAME_SITTING}, false)) AS superseded FROM base b
  ), eligible AS (
    SELECT t.*, (t.approved_at IS NOT NULL OR (t.dismissed_at IS NULL AND NOT t.superseded AND NOT t.unused)) AS counts
    FROM sittings t
  ), classified AS (
    SELECT e.id, e.received_at, e.approved_at,
      CASE WHEN e.approved_at IS NOT NULL THEN NULL
        WHEN e.dismissed_at IS NOT NULL THEN 'dismissed' WHEN e.superseded THEN 'superseded' WHEN e.unused THEN 'unused'
        WHEN row_number() OVER (PARTITION BY e.counts, e.question_ref, e.field_type, e.answer_ref
          ORDER BY (e.approved_at IS NOT NULL) DESC, e.recorded_at DESC, e.id DESC) > 1 THEN 'duplicate' END AS hidden_reason
    FROM eligible e
  )`;

/** Hide an unverified entry and its exact duplicates. Nothing is deleted. */
export async function rejectSubmissionAnswer(candidateId: string, recordId: string, userId: string) {
  if (!(await dismissalColumnsReady())) throw new DismissalMigrationMissing();
  const rows = await query<{ id: string }>(
    String.raw`UPDATE candidate_submission_records s SET dismissed_at = now(), dismissed_by = $3::uuid
      FROM candidate_submission_records t
      WHERE t.candidate_id = $1 AND t.id = $2 AND t.approved_at IS NULL AND t.dismissed_at IS NULL
        AND s.candidate_id = t.candidate_id AND s.approved_at IS NULL AND s.dismissed_at IS NULL
        AND s.field_type = t.field_type AND md5(s.answer) = md5(t.answer)
        AND ${NORMALIZED_QUESTION("s")} = ${NORMALIZED_QUESTION("t")}
      RETURNING s.id`,
    [candidateId, recordId, userId]);
  return rows.some(row => row.id === recordId) ? { id: recordId } : null;
}

export async function listCandidateSubmissionRecords(candidateId: string, search: string, page: number, pageSize: number,
  status: "all" | "pending" | "verified" = "all", view: SubmissionView = "clean") {
  const candidate = await queryOne<{ id: string }>("SELECT id FROM candidates WHERE id=$1", [candidateId]);
  if (!candidate) return null;
  const dismissal = await dismissalColumnsReady();
  const CLASSIFIED_SQL = classifiedSql(dismissal);
  const filter = `($3='' OR s.question ILIKE $4 OR s.answer ILIKE $4 OR s.page_title ILIKE $4 OR s.page_url ILIKE $4)
    ${view === "clean" ? "AND c.hidden_reason IS NULL" : ""}
    ${status === "all" ? "" : status === "pending" ? "AND s.approved_at IS NULL" : "AND s.approved_at IS NOT NULL"}`;
  const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
  const base = [candidateId, SENSITIVE_PATTERN, search, pattern];
  const join = "FROM classified c JOIN candidate_submission_records s ON s.id = c.id";
  const [counts, records] = await Promise.all([
    queryOne<{ total: string }>(`${CLASSIFIED_SQL} SELECT count(*)::text AS total ${join} WHERE ${filter}`, base),
    query<SubmissionRecord>(`${CLASSIFIED_SQL} SELECT s.id,s.event_id,s.candidate_id,s.instance_id,s.instance_name,s.question,s.answer,
      s.page_url,s.page_title,s.field_key,s.field_type,s.event_type,s.recorded_at,s.received_at,
      s.approved_at,s.approved_by_name,s.approved_by_user_id,${dismissal ? "s.dismissed_at" : "NULL::timestamptz AS dismissed_at"},c.hidden_reason,
      p.display_name AS recorded_by_name ${join} LEFT JOIN profiles p ON p.user_id=s.recorded_by
      WHERE ${filter} ORDER BY s.received_at DESC,s.id DESC LIMIT $5 OFFSET $6`, [...base, pageSize, (page - 1) * pageSize]),
  ]);
  return { records, total: Number(counts?.total || 0), page, pageSize };
}
