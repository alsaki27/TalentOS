import { queryOne } from "@/server/db/neon";
import { effectivePostingKeySql } from "@/server/repositories/jobEasyApplyRepository";
import { APPLICATION_QUEUE_EXCLUDED_STAGES, APPLICATION_QUEUE_LIFECYCLE_SQL, APPLICATION_QUEUE_TICKET_SOURCE_SQL } from "@/server/repositories/applicationQueueScope";

export const RECHECK_POLL_SECONDS = 60;
export const RECHECK_RATE_LIMIT_REASON = "posting_rate_limited";
export const RECHECK_DEFAULT_RATE_LIMIT_SECONDS = 300;
export const RECHECK_MIN_RATE_LIMIT_SECONDS = 30;
export const RECHECK_MAX_RATE_LIMIT_SECONDS = 86400;
const SCAN_BATCH = 500;
const effectiveUrl = "coalesce(nullif(btrim(j.apply_url), ''), nullif(btrim(j.source_url), ''))";
const postingKey = effectivePostingKeySql("j");
const postingOrigin = (key: string, url: string) => `CASE WHEN split_part(${key}, ':', 1) = 'linkedin'
  THEN 'https://www.linkedin.com'
  ELSE 'https://' || lower(substring(${url} from '(?i)^https://([^:/?#]+)')) END`;
const excludedApplicationStages = APPLICATION_QUEUE_EXCLUDED_STAGES.map(stage => `'${stage}'`).join(", ");
const inRecheckScope = `j.is_active IS TRUE AND (
  j.created_at BETWEEN now() - interval '72 hours' AND now()
  OR EXISTS (SELECT 1 FROM applications a WHERE a.job_id=j.id AND a.candidate_id IS NOT NULL
    AND ${APPLICATION_QUEUE_TICKET_SOURCE_SQL} AND ${APPLICATION_QUEUE_LIFECYCLE_SQL} NOT IN (${excludedApplicationStages}))
)`;

export type RecheckMode = "native" | "external" | "closed" | "unknown";

interface ClaimRow {
  job_id: string;
  lease_id: string;
  posting_key: string;
  effective_url: string;
  lease_expires_at: string;
}

export function isSupportedRecheckOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    if (value !== url.origin || url.protocol !== "https:" || url.port) return false;
    return url.hostname === "www.linkedin.com"
      || /^(?:[a-z]{2,3}\.)?(?:indeed|glassdoor)\.(?:com|co\.uk|ca|co\.in|com\.au)$/.test(url.hostname)
      || /^(?:www\.)?simplyhired\.com$/.test(url.hostname);
  } catch {
    return false;
  }
}

export function configuredRecheckOrigins(): string[] {
  return [...new Set((process.env.EASY_APPLY_RECHECK_ALLOWED_ORIGINS ?? "")
    .split(",").map(origin => origin.trim()).filter(isSupportedRecheckOrigin))];
}

// Advance through the jobs primary key so old rows and every intake path get
// a turn. A single cursor lets multiple verifiers share a bounded scan.
async function discoverRechecks(allowedOrigins: readonly string[]) {
  await queryOne(`WITH cursor AS MATERIALIZED (
    SELECT after_job_id FROM job_easy_apply_recheck_scan
    WHERE singleton AND next_scan_at <= now() FOR UPDATE SKIP LOCKED
  ), batch AS MATERIALIZED (
    SELECT j.*
    FROM cursor CROSS JOIN LATERAL (
      SELECT id, is_active, apply_url, source_url, created_at FROM jobs
      WHERE id > coalesce(cursor.after_job_id, '00000000-0000-0000-0000-000000000000'::uuid)
      ORDER BY id LIMIT ${SCAN_BATCH}
    ) j
  ), eligible AS MATERIALIZED (
    SELECT j.id, ${postingKey} AS posting_key, ${effectiveUrl} AS posting_url
    FROM batch j WHERE ${inRecheckScope}
  ), queued AS (
    INSERT INTO job_easy_apply_rechecks AS existing (job_id, posting_key, origin)
    SELECT b.id, b.posting_key, origin.value FROM eligible b
    CROSS JOIN LATERAL (SELECT ${postingOrigin("b.posting_key", "b.posting_url")} AS value) origin
    WHERE b.posting_key IS NOT NULL AND origin.value=ANY($1::text[])
      AND NOT EXISTS (
        SELECT 1 FROM job_easy_apply_checks e
        WHERE e.job_id=b.id AND e.posting_key=b.posting_key AND e.mode='native'
      )
    ON CONFLICT (job_id) DO UPDATE SET
      posting_key=EXCLUDED.posting_key, origin=EXCLUDED.origin, next_check_at=now(), attempts=0,
      lease_id=NULL, lease_key_id=NULL, lease_started_at=NULL, lease_expires_at=NULL,
      last_mode=NULL, last_reason=NULL, last_checked_at=NULL, last_checked_by_key_id=NULL
    WHERE (existing.posting_key, existing.origin) IS DISTINCT FROM (EXCLUDED.posting_key, EXCLUDED.origin)
    RETURNING job_id
  )
  UPDATE job_easy_apply_recheck_scan s
    SET after_job_id=CASE WHEN (SELECT count(*) FROM batch)=${SCAN_BATCH}
      THEN (SELECT id FROM batch ORDER BY id DESC LIMIT 1) END,
      next_scan_at=now() + interval '30 seconds'
  WHERE s.singleton AND EXISTS (SELECT 1 FROM cursor)
  RETURNING (SELECT count(*) FROM queued) AS discovered`, [allowedOrigins]);
}

function publicPostingUrl(row: ClaimRow): string {
  const [platform, id] = row.posting_key.split(":");
  if (platform === "linkedin") return `https://www.linkedin.com/jobs/view/${id}/`;
  const url = new URL(row.effective_url);
  url.hash = "";
  url.search = "";
  if (platform === "indeed") {
    url.pathname = "/viewjob";
    url.searchParams.set("jk", id);
  }
  if (platform === "glassdoor") url.searchParams.set("jl", id);
  return url.href;
}

async function claimNextRecheck(keyId: string, origins: readonly string[], allowedOrigins: readonly string[]) {
  await discoverRechecks(allowedOrigins);
  // The ready index starts with origin. Find the earliest eligible row within
  // each allowed origin before comparing their results to choose one lease.
  return queryOne<ClaimRow>(`WITH ready AS MATERIALIZED (
    SELECT candidate.* FROM unnest($2::text[]) AS allowed(origin)
    CROSS JOIN LATERAL (
      SELECT q.job_id, q.posting_key, posting.effective_url, q.next_check_at
      FROM job_easy_apply_rechecks q
      JOIN LATERAL (
        SELECT ${effectiveUrl} AS effective_url FROM jobs j
        WHERE j.id=q.job_id AND CASE WHEN ${inRecheckScope} THEN
          q.posting_key=${postingKey} AND q.origin=${postingOrigin("q.posting_key", effectiveUrl)} ELSE FALSE END
          AND NOT EXISTS (
            SELECT 1 FROM job_easy_apply_checks e WHERE e.job_id=q.job_id
              AND e.posting_key=q.posting_key AND e.mode='native'
          )
        LIMIT 1
      ) posting ON true
      WHERE q.origin=allowed.origin AND q.next_check_at<=now()
        AND (q.lease_expires_at IS NULL OR q.lease_expires_at<=now())
      ORDER BY q.next_check_at, q.job_id LIMIT 1 FOR UPDATE OF q SKIP LOCKED
    ) candidate
    ORDER BY candidate.next_check_at, candidate.job_id LIMIT 1
  )
  UPDATE job_easy_apply_rechecks q SET
    lease_id=gen_random_uuid(), lease_key_id=$1, lease_started_at=now(),
    lease_expires_at=now()+interval '2 minutes', next_check_at=now()+interval '10 minutes'
  FROM ready WHERE q.job_id=ready.job_id
  RETURNING q.job_id,q.lease_id,q.posting_key,ready.effective_url,to_jsonb(q.lease_expires_at) AS lease_expires_at`,
  [keyId, origins]);
}

// Seed and claim the selected posting in one statement. The conflict guard uses
// the current row after taking its lock so simultaneous claims cannot steal its lease.
async function claimExactRecheck(keyId: string, origins: readonly string[], jobId: string) {
  const samePosting = "(existing.posting_key,existing.origin)=(EXCLUDED.posting_key,EXCLUDED.origin)";
  return queryOne<ClaimRow>(`WITH posting AS MATERIALIZED (
    SELECT j.id, ${postingKey} AS posting_key, ${effectiveUrl} AS effective_url
    FROM jobs j WHERE j.id=$3 AND ${inRecheckScope}
  ), target AS MATERIALIZED (
    SELECT p.*, ${postingOrigin("p.posting_key", "p.effective_url")} AS origin
    FROM posting p WHERE p.posting_key IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM job_easy_apply_checks e WHERE e.job_id=p.id AND e.posting_key=p.posting_key AND e.mode='native'
    )
  ), claimed AS (
    INSERT INTO job_easy_apply_rechecks AS existing (job_id,posting_key,origin,lease_id,lease_key_id,lease_started_at,lease_expires_at,next_check_at)
    SELECT id,posting_key,origin,gen_random_uuid(),$1,now(),now()+interval '2 minutes',now()+interval '10 minutes'
    FROM target WHERE origin=ANY($2::text[])
    ON CONFLICT (job_id) DO UPDATE SET
      posting_key=EXCLUDED.posting_key,origin=EXCLUDED.origin,lease_id=EXCLUDED.lease_id,lease_key_id=EXCLUDED.lease_key_id,
      lease_started_at=EXCLUDED.lease_started_at,lease_expires_at=EXCLUDED.lease_expires_at,next_check_at=EXCLUDED.next_check_at,
      attempts=CASE WHEN ${samePosting} THEN existing.attempts ELSE 0 END,
      last_mode=CASE WHEN ${samePosting} THEN existing.last_mode END,
      last_reason=CASE WHEN ${samePosting} THEN existing.last_reason END,
      last_checked_at=CASE WHEN ${samePosting} THEN existing.last_checked_at END,
      last_checked_by_key_id=CASE WHEN ${samePosting} THEN existing.last_checked_by_key_id END
    WHERE existing.next_check_at<=now() AND (existing.lease_expires_at IS NULL OR existing.lease_expires_at<=now())
    RETURNING job_id,lease_id,posting_key,to_jsonb(lease_expires_at) AS lease_expires_at
  )
  SELECT claimed.*,target.effective_url FROM claimed JOIN target ON target.id=claimed.job_id`, [keyId, origins, jobId]);
}

export async function claimEasyApplyRecheck(keyId: string, origins: readonly string[], allowedOrigins: readonly string[], jobId?: string) {
  const row = jobId ? await claimExactRecheck(keyId, origins, jobId) : await claimNextRecheck(keyId, origins, allowedOrigins);
  if (!row) return null;
  return {
    jobId: row.job_id,
    leaseId: row.lease_id,
    postingKey: row.posting_key,
    postingUrl: publicPostingUrl(row),
    leaseExpiresAt: row.lease_expires_at,
  };
}

export interface EasyApplyRecheckResult {
  jobId: string;
  leaseId: string;
  postingKey: string;
  mode: RecheckMode;
  reason?: string;
  retryAfterSeconds?: number;
}

export async function recordEasyApplyRecheck(keyId: string, result: EasyApplyRecheckResult, origins: readonly string[]) {
  const retryAfterSeconds = result.mode === "unknown" && result.reason === RECHECK_RATE_LIMIT_REASON
    ? result.retryAfterSeconds ?? RECHECK_DEFAULT_RATE_LIMIT_SECONDS : null;
  const outcome = await queryOne<{ accepted: boolean; tag_saved: boolean }>(`WITH verified_lease AS MATERIALIZED (
    SELECT q.job_id,q.posting_key,q.lease_started_at
    FROM job_easy_apply_rechecks q JOIN jobs j ON j.id=q.job_id
    WHERE q.job_id=$1 AND q.lease_id=$2 AND q.lease_key_id=$3 AND q.posting_key=$4
      AND q.lease_expires_at>now() AND j.is_active IS TRUE
      AND q.posting_key=${postingKey} AND q.origin=${postingOrigin("q.posting_key", effectiveUrl)} AND q.origin=ANY($7::text[])
    FOR UPDATE OF q,j
  ), recorded AS (
    INSERT INTO job_easy_apply_checks AS existing
      (job_id,posting_key,mode,checked_at,checked_by_user_id,original_age_upper_bound_minutes)
    SELECT job_id,posting_key,$5,now(),NULL,NULL FROM verified_lease WHERE $5<>'unknown'
    ON CONFLICT (job_id,posting_key) DO UPDATE SET
      mode=EXCLUDED.mode, checked_at=EXCLUDED.checked_at, checked_by_user_id=NULL, original_age_upper_bound_minutes=NULL
    WHERE existing.checked_at <= (SELECT lease_started_at FROM verified_lease)
    RETURNING mode
  ), completed AS (
    UPDATE job_easy_apply_rechecks q SET
      last_mode=$5,last_reason=$6,last_checked_at=now(),last_checked_by_key_id=$3,
      lease_id=NULL,lease_key_id=NULL,lease_started_at=NULL,lease_expires_at=NULL,
      attempts=CASE WHEN $8::integer IS NULL THEN least(15,q.attempts+1) ELSE q.attempts END,
      next_check_at=now()+CASE
        WHEN $8::integer IS NOT NULL THEN make_interval(secs=>$8)
        WHEN $5 IN ('external','closed','native') OR q.attempts>=2 THEN interval '1 day'
        WHEN q.attempts=1 THEN interval '2 hours'
        ELSE interval '30 minutes' END
    FROM verified_lease v WHERE q.job_id=v.job_id RETURNING q.job_id
  )
  SELECT EXISTS(SELECT 1 FROM completed) AS accepted,
    EXISTS(SELECT 1 FROM recorded WHERE mode='native') AS tag_saved`,
  [result.jobId, result.leaseId, keyId, result.postingKey, result.mode, result.reason ?? null, origins, retryAfterSeconds]);
  return { accepted: outcome?.accepted === true, tagSaved: outcome?.tag_saved === true,
    ...(outcome?.accepted && retryAfterSeconds !== null ? { retryAfterSeconds } : {}) };
}
