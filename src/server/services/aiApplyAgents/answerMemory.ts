import { APPLICATION_PROFILE_NOTES_SECTION } from "@/lib/candidateApplicationFacts";
import { query } from "@/server/db/neon";

// Expressions come only from static server SQL. A newer draft or disputed
// answer must also withdraw existing suggestions that cite this revision.
export function currentFactSql(candidateExpr: string, factIdsExpr?: string) {
  return `af.candidate_id=${candidateExpr} ${factIdsExpr ? `AND af.id=ANY(${factIdsExpr})` : ""}
      AND af.disposition='known' AND af.review_state='approved' AND af.reviewed_at IS NOT NULL
      AND af.source_kind <> 'profile'
      AND af.revoked_at IS NULL AND af.section <> '${APPLICATION_PROFILE_NOTES_SECTION}'
      AND (af.expires_at IS NULL OR af.expires_at>now())
      AND NOT EXISTS (SELECT 1 FROM candidate_application_facts newer
        WHERE newer.id=af.id AND newer.revision>af.revision)
      AND NOT EXISTS (
        SELECT 1 FROM candidate_application_facts rival
        WHERE rival.candidate_id=af.candidate_id AND rival.question_key=af.question_key AND rival.id<>af.id
          AND rival.review_state<>'revoked' AND rival.section<>'${APPLICATION_PROFILE_NOTES_SECTION}'
          AND NOT EXISTS (SELECT 1 FROM candidate_application_facts next_rev
            WHERE next_rev.id=rival.id AND next_rev.revision>rival.revision)
          AND (rival.review_state<>'approved' OR rival.disposition<>'known' OR rival.expires_at<=now()
            OR rival.value_kind IS DISTINCT FROM af.value_kind OR rival.answer_value IS DISTINCT FROM af.answer_value)
      )`;
}

const reviewedRecording = `af.job_id IS NULL AND EXISTS (
  SELECT 1 FROM candidate_submission_records rec
    WHERE rec.candidate_id=af.candidate_id AND rec.application_fact_id=af.id
      AND rec.application_fact_revision=af.revision
      AND rec.approved_at IS NOT NULL AND rec.dismissed_at IS NULL
      AND lower(trim(rec.field_type)) NOT IN ('hidden','file','password')
)`;

// Before revision-bound citations were introduced, persisted facts used
// bare IDs. A later approval cannot be evidence for an older draft.
export function currentApprovedFactSql(candidateExpr: string, factIdsExpr: string) {
  return `SELECT 'fact:' || af.id::text || ':' || af.revision::text AS ref,
      af.id::text AS legacy_id, af.reviewed_at
    FROM candidate_application_facts af WHERE ${currentFactSql(candidateExpr, factIdsExpr)}
      AND (af.source_kind<>'document' OR af.source_ref NOT LIKE 'submission-record:%'
        OR (${reviewedRecording}))`;
}

// No raw recordings, URLs or unreviewed text enter memory. Only return refs
// for current, candidate-wide facts with a reviewed link to the same revision.
export function approvedHistorySql(candidateExpr: string, factIdsExpr: string) {
  return `SELECT DISTINCT 'history:' || af.id::text || ':' || af.revision::text AS ref
    FROM candidate_application_facts af WHERE ${currentFactSql(candidateExpr, factIdsExpr)}
      AND ${reviewedRecording}`;
}

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export async function loadApprovedHistory(candidateId: string, factIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(factIds.filter(id => uuid.test(id)))].slice(0, 500);
  if (!ids.length || !uuid.test(candidateId)) return new Set();
  const rows = await query<{ ref: string }>(`${approvedHistorySql("$1::uuid", "$2::uuid[]")}
    AND EXISTS (SELECT 1 FROM candidates c WHERE c.id=$1::uuid AND c.status='active'
      AND COALESCE(c.pipeline_stage,'not_started') NOT IN ('paused','placed','dropped'))`, [candidateId, ids]);
  return new Set(rows.map(row => row.ref));
}
