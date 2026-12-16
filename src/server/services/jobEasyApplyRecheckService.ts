import { createHash } from "node:crypto";
import { queryOne } from "@/server/db/neon";
import { effectivePostingKeySql } from "@/server/repositories/jobEasyApplyRepository";
import { APPLICATION_QUEUE_TICKET_SOURCE_SQL } from "@/server/repositories/applicationQueueScope";

export const RECHECK_POLL_SECONDS = 60;
export const RECHECK_RATE_LIMIT_REASON = "posting_rate_limited";
export const RECHECK_DEFAULT_RATE_LIMIT_SECONDS = 300;
export const RECHECK_MIN_RATE_LIMIT_SECONDS = 30;
export const RECHECK_MAX_RATE_LIMIT_SECONDS = 86400;
const SCAN_BATCH = 500;
const routesObservationsOn = () => process.env.JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED === "true";
function effectiveUrlSql(alias = "j") {
  const source = `coalesce(nullif(btrim(${alias}.source_url), ''), nullif(btrim(${alias}.apply_url), ''))`;
  const legacy = `coalesce(nullif(btrim(${alias}.apply_url), ''), nullif(btrim(${alias}.source_url), ''))`;
  return routesObservationsOn() ? source : legacy;
}
function postingKeySql(alias = "j") {
  if (!routesObservationsOn()) return effectivePostingKeySql(alias);
  const sourceUrl = effectiveUrlSql(alias);
  return `COALESCE((SELECT so.posting_key FROM job_source_observations so
    WHERE so.job_id=${alias}.id AND so.source_url=${sourceUrl}
    ORDER BY so.last_observed_at DESC,so.id LIMIT 1),job_application_posting_key(${sourceUrl},false))`;
}
const postingOrigin = (key: string, url: string) => `CASE WHEN split_part(${key}, ':', 1) = 'linkedin'
  THEN 'https://www.linkedin.com'
  ELSE 'https://' || lower(substring(${url} from '(?i)^https://([^:/?#]+)')) END`;
const recentAddition = "j.created_at BETWEEN now() - interval '72 hours' AND now()";
const loggedTicket = `a.candidate_id IS NOT NULL AND ${APPLICATION_QUEUE_TICKET_SOURCE_SQL}`;
const inRecheckScope = `j.is_active IS TRUE AND (
  ${recentAddition}
  OR EXISTS (SELECT 1 FROM applications a WHERE a.job_id=j.id AND ${loggedTicket})
)`;
const originOnCooldown = (origin: "allowed.origin" | "target.origin") => `EXISTS (
  SELECT 1 FROM job_easy_apply_rechecks pause WHERE pause.origin=${origin}
    AND pause.last_mode='unknown' AND pause.last_reason='${RECHECK_RATE_LIMIT_REASON}'
    AND pause.lease_id IS NULL AND pause.next_check_at>now()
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

// Discover from the saved jobs and application tickets shared by every intake
// path. Older unlogged rows and unchanged verifier entries do not take slots
// away from newly saved or newly logged postings.
async function discoverRechecks(allowedOrigins: readonly string[]) {
  const effectiveUrl = effectiveUrlSql();
  const postingKey = postingKeySql();
  const excludeTerminalRoute = routesObservationsOn() ? `AND NOT EXISTS (
        SELECT 1 FROM job_application_routes r WHERE r.job_id=j.id AND r.posting_key=posting.key
          AND r.destination_status IN ('verified','none')
      )` : "";
  const resetRouteVersion = routesObservationsOn() ? ", route_version_at_claim=NULL" : "";
  await queryOne(`WITH scan AS MATERIALIZED (
    SELECT singleton FROM job_easy_apply_recheck_scan
    WHERE singleton AND next_scan_at <= now() FOR UPDATE SKIP LOCKED
  ), in_scope AS (
    SELECT j.id FROM scan CROSS JOIN jobs j WHERE j.is_active IS TRUE AND ${recentAddition}
    UNION
    SELECT a.job_id FROM scan CROSS JOIN applications a WHERE a.job_id IS NOT NULL AND ${loggedTicket}
  ), eligible AS MATERIALIZED (
    SELECT j.id, posting.key AS posting_key, origin.value AS origin
    FROM in_scope s JOIN jobs j ON j.id=s.id
    CROSS JOIN LATERAL (SELECT ${postingKey} AS key) posting
    CROSS JOIN LATERAL (SELECT ${postingOrigin("posting.key", effectiveUrl)} AS value) origin
    WHERE j.is_active IS TRUE AND posting.key IS NOT NULL AND origin.value=ANY($1::text[])
      AND NOT EXISTS (
        SELECT 1 FROM job_easy_apply_checks e
        WHERE e.job_id=j.id AND e.posting_key=posting.key AND e.mode='native'
      )
      AND NOT EXISTS (
        SELECT 1 FROM job_easy_apply_rechecks q WHERE q.job_id=j.id
          AND ((q.posting_key,q.origin)=(posting.key,origin.value) OR q.lease_expires_at>now())
      )
      ${excludeTerminalRoute}
    ORDER BY j.created_at DESC NULLS LAST,j.id LIMIT ${SCAN_BATCH}
  ), queued AS (
    INSERT INTO job_easy_apply_rechecks AS existing (job_id, posting_key, origin)
    SELECT id, posting_key, origin FROM eligible ORDER BY id
    ON CONFLICT (job_id) DO UPDATE SET
      posting_key=EXCLUDED.posting_key, origin=EXCLUDED.origin, next_check_at=now(), attempts=0,
      lease_id=NULL, lease_key_id=NULL, lease_started_at=NULL, lease_expires_at=NULL,
      last_mode=NULL, last_reason=NULL, last_checked_at=NULL, last_checked_by_key_id=NULL
      ${resetRouteVersion}
    WHERE (existing.posting_key, existing.origin) IS DISTINCT FROM (EXCLUDED.posting_key, EXCLUDED.origin)
      AND (existing.lease_expires_at IS NULL OR existing.lease_expires_at<=now())
    RETURNING job_id
  )
  UPDATE job_easy_apply_recheck_scan s
    SET after_job_id=NULL,next_scan_at=now() + interval '30 seconds'
  WHERE s.singleton AND EXISTS (SELECT 1 FROM scan)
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
  const effectiveUrl = effectiveUrlSql();
  const postingKey = postingKeySql();
  const claimRouteVersion = routesObservationsOn() ? `, route_version_at_claim=(
      SELECT r.route_version FROM job_application_routes r WHERE r.job_id=ready.job_id AND r.posting_key=ready.posting_key
    )` : "";
  await discoverRechecks(allowedOrigins);
  const due = `q.next_check_at<=now() AND (q.lease_expires_at IS NULL OR q.lease_expires_at<=now())`;
  const unchangedUntaggedPosting = `q.posting_key=${postingKey} AND q.origin=${postingOrigin("q.posting_key", effectiveUrl)}
    AND NOT EXISTS (SELECT 1 FROM job_easy_apply_checks e WHERE e.job_id=q.job_id
      AND e.posting_key=q.posting_key AND e.mode='native')`;
  // Honor a recorded Retry-After site-wide across workers and scheduler ticks.
  // Try the small set of recent jobs first, then walk the due index by origin.
  return queryOne<ClaimRow>(`WITH available_origins AS MATERIALIZED (
    SELECT allowed.origin FROM unnest($2::text[]) AS allowed(origin)
    WHERE NOT ${originOnCooldown("allowed.origin")}
  ), recent_jobs AS MATERIALIZED (
    SELECT j.id FROM jobs j WHERE j.is_active IS TRUE AND j.created_at BETWEEN now() - interval '15 minutes' AND now()
  ), fresh AS MATERIALIZED (
    SELECT q.job_id,q.posting_key,${effectiveUrl} AS effective_url
    FROM recent_jobs r JOIN jobs j ON j.id=r.id JOIN job_easy_apply_rechecks q ON q.job_id=r.id
    JOIN available_origins allowed ON allowed.origin=q.origin
    WHERE q.last_checked_at IS NULL AND ${due} AND ${unchangedUntaggedPosting}
    ORDER BY q.next_check_at,q.job_id LIMIT 1 FOR UPDATE OF q SKIP LOCKED
  ), regular AS MATERIALIZED (
    SELECT candidate.* FROM available_origins allowed
    CROSS JOIN LATERAL (
      SELECT q.job_id,q.posting_key,posting.effective_url,q.next_check_at
      FROM job_easy_apply_rechecks q
      JOIN LATERAL (
        SELECT ${effectiveUrl} AS effective_url FROM jobs j
        WHERE j.id=q.job_id AND ${inRecheckScope} AND ${unchangedUntaggedPosting}
        LIMIT 1
      ) posting ON true
      WHERE q.origin=allowed.origin AND ${due} AND NOT EXISTS (SELECT 1 FROM fresh)
      ORDER BY q.next_check_at,q.job_id LIMIT 1 FOR UPDATE OF q SKIP LOCKED
    ) candidate
    ORDER BY candidate.next_check_at,candidate.job_id LIMIT 1
  ), ready AS (
    SELECT job_id,posting_key,effective_url FROM fresh
    UNION ALL
    SELECT job_id,posting_key,effective_url FROM regular
  )
  UPDATE job_easy_apply_rechecks q SET
    lease_id=gen_random_uuid(), lease_key_id=$1, lease_started_at=now(),
    lease_expires_at=now()+interval '2 minutes', next_check_at=now()+interval '10 minutes'
    ${claimRouteVersion}
  FROM ready WHERE q.job_id=ready.job_id
  RETURNING q.job_id,q.lease_id,q.posting_key,ready.effective_url,to_jsonb(q.lease_expires_at) AS lease_expires_at`,
  [keyId, origins]);
}

// Seed and claim the selected posting in one statement. The conflict guard uses
// the current row after taking its lock so simultaneous claims cannot steal its lease.
async function claimExactRecheck(keyId: string, origins: readonly string[], jobId: string) {
  const effectiveUrl = effectiveUrlSql();
  const postingKey = postingKeySql();
  const routeColumn = routesObservationsOn() ? ",route_version_at_claim" : "";
  const routeValue = routesObservationsOn() ? `,(SELECT r.route_version FROM job_application_routes r WHERE r.job_id=target.id AND r.posting_key=target.posting_key)` : "";
  const routeConflict = routesObservationsOn() ? ",route_version_at_claim=EXCLUDED.route_version_at_claim" : "";
  const excludeTerminalRoute = routesObservationsOn() ? `AND NOT EXISTS (
      SELECT 1 FROM job_application_routes r WHERE r.job_id=p.id AND r.posting_key=p.posting_key
        AND r.destination_status IN ('verified','none')
    )` : "";
  const samePosting = "(existing.posting_key,existing.origin)=(EXCLUDED.posting_key,EXCLUDED.origin)";
  return queryOne<ClaimRow>(`WITH posting AS MATERIALIZED (
    SELECT j.id, ${postingKey} AS posting_key, ${effectiveUrl} AS effective_url
    FROM jobs j WHERE j.id=$3 AND ${inRecheckScope}
  ), target AS MATERIALIZED (
    SELECT p.*, ${postingOrigin("p.posting_key", "p.effective_url")} AS origin
    FROM posting p WHERE p.posting_key IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM job_easy_apply_checks e WHERE e.job_id=p.id AND e.posting_key=p.posting_key AND e.mode='native'
    )
      ${excludeTerminalRoute}
  ), claimed AS (
    INSERT INTO job_easy_apply_rechecks AS existing (job_id,posting_key,origin,lease_id,lease_key_id,lease_started_at,lease_expires_at,next_check_at${routeColumn})
    SELECT id,posting_key,origin,gen_random_uuid(),$1,now(),now()+interval '2 minutes',now()+interval '10 minutes'${routeValue}
    FROM target WHERE origin=ANY($2::text[]) AND NOT ${originOnCooldown("target.origin")}
    ON CONFLICT (job_id) DO UPDATE SET
      posting_key=EXCLUDED.posting_key,origin=EXCLUDED.origin,lease_id=EXCLUDED.lease_id,lease_key_id=EXCLUDED.lease_key_id,
      lease_started_at=EXCLUDED.lease_started_at,lease_expires_at=EXCLUDED.lease_expires_at,next_check_at=EXCLUDED.next_check_at,
      attempts=CASE WHEN ${samePosting} THEN existing.attempts ELSE 0 END,
      last_mode=CASE WHEN ${samePosting} THEN existing.last_mode END,
      last_reason=CASE WHEN ${samePosting} THEN existing.last_reason END,
      last_checked_at=CASE WHEN ${samePosting} THEN existing.last_checked_at END,
      last_checked_by_key_id=CASE WHEN ${samePosting} THEN existing.last_checked_by_key_id END
      ${routeConflict}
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
  destinationUrl?: string | null;
  observationMethod?: string;
  evidenceSource?: "background_verifier" | "extension_recheck";
}

export async function recordEasyApplyRecheck(keyId: string, result: EasyApplyRecheckResult, origins: readonly string[]) {
  const retryAfterSeconds = result.mode === "unknown" && result.reason === RECHECK_RATE_LIMIT_REASON
    ? result.retryAfterSeconds ?? RECHECK_DEFAULT_RATE_LIMIT_SECONDS : null;
  const routeOn = routesObservationsOn();
  const effectiveUrl = effectiveUrlSql();
  const postingKey = postingKeySql();
  const routeKind = result.mode === "native" ? "board_native" : result.mode === "external" ? "external"
    : result.mode === "closed" ? "closed" : "unknown";
  const observationMethod = result.observationMethod ?? "route_unresolved";
  const evidenceSource = result.evidenceSource ?? "extension_recheck";
  const idempotencyKey = `recheck:${result.leaseId}`;
  const observedAt = new Date().toISOString();
  const requestDigest = createHash("sha256").update(JSON.stringify({ jobId: result.jobId, leaseId: result.leaseId,
    postingKey: result.postingKey, routeKind, destinationUrl: result.destinationUrl ?? null,
    observationMethod, evidenceSource, observedAt, reason: result.reason ?? null })).digest("hex");
  const routeSnapshot = routeOn ? `AND q.route_version_at_claim IS NOT DISTINCT FROM (
      SELECT r.route_version FROM job_application_routes r WHERE r.job_id=q.job_id AND r.posting_key=q.posting_key
    )` : "";
  const leaseRouteProjection = routeOn ? ",q.lease_id,q.route_version_at_claim" : "";
  const sourceRouteCtes = routeOn ? `, source_bound AS MATERIALIZED (
    SELECT v.job_id,v.posting_key,v.lease_id,v.route_version_at_claim,
      COALESCE((SELECT so.id FROM job_source_observations so WHERE so.job_id=v.job_id
          AND so.posting_key=v.posting_key AND so.source_url=${effectiveUrl} ORDER BY so.last_observed_at DESC,so.id LIMIT 1),
        (SELECT seeded.source_observation_id FROM record_job_source_observation(v.job_id,${effectiveUrl},j.source,false) seeded
          WHERE seeded.observed_posting_key=v.posting_key LIMIT 1)) AS source_observation_id
      FROM verified_lease v JOIN jobs j ON j.id=v.job_id
     WHERE EXISTS (SELECT 1 FROM job_source_observations so WHERE so.job_id=v.job_id
          AND so.posting_key=v.posting_key AND so.source_url=${effectiveUrl})
        OR job_application_posting_key(${effectiveUrl},false)=v.posting_key
  ), route_recorded AS MATERIALIZED (
    SELECT recorded.outcome,recorded.destination_status FROM source_bound s
      CROSS JOIN LATERAL record_job_application_route_observation(
        s.job_id,s.source_observation_id,$10::text,$9::text,$11::text,$12::text,$13::timestamptz,$6::text,
        $14::text,$15::text,NULL::uuid,s.route_version_at_claim,$16::boolean
      ) recorded
  )` : "";
  const routeWrite = routeOn && retryAfterSeconds === null;
  const routeComplete = routeWrite ? `AND EXISTS (SELECT 1 FROM route_recorded WHERE outcome IN ('accepted','idempotent','needs_review'))` : "";
  const routeVersionReset = routeOn ? ",route_version_at_claim=NULL" : "";
  const routeReturn = routeWrite ? `,EXISTS(SELECT 1 FROM route_recorded WHERE outcome IN ('accepted','idempotent','needs_review')) AS route_recorded,
      (SELECT outcome FROM route_recorded LIMIT 1) AS route_outcome,
      (SELECT destination_status FROM route_recorded LIMIT 1) AS destination_status` : ",false AS route_recorded,NULL::text AS route_outcome,NULL::text AS destination_status";
  const trustedEvidence = routeOn && evidenceSource === "background_verifier" &&
    (routeKind === "board_native" && observationMethod === "verified_native_form_on_posting" ||
      routeKind === "external" && observationMethod === "verified_final_main_frame_url");
  const params: unknown[] = [result.jobId,result.leaseId,keyId,result.postingKey,result.mode,result.reason??null,origins,retryAfterSeconds];
  if (routeWrite) params.push(result.destinationUrl??null,routeKind,observationMethod,evidenceSource,observedAt,idempotencyKey,requestDigest,trustedEvidence);
  const outcome = await queryOne<{ accepted: boolean; tag_saved: boolean; route_recorded: boolean; route_outcome: string | null; destination_status: string | null }>(`WITH verified_lease AS MATERIALIZED (
    SELECT q.job_id,q.posting_key,q.lease_started_at${leaseRouteProjection}
    FROM job_easy_apply_rechecks q JOIN jobs j ON j.id=q.job_id
    WHERE q.job_id=$1 AND q.lease_id=$2 AND q.lease_key_id=$3 AND q.posting_key=$4
      AND q.lease_expires_at>now() AND j.is_active IS TRUE
      AND q.posting_key=${postingKey} AND q.origin=${postingOrigin("q.posting_key", effectiveUrl)} AND q.origin=ANY($7::text[])
      ${routeSnapshot}
    FOR UPDATE OF q,j
  )${routeWrite ? sourceRouteCtes : ""}, recorded AS (
    INSERT INTO job_easy_apply_checks AS existing
      (job_id,posting_key,mode,checked_at,checked_by_user_id,original_age_upper_bound_minutes)
    SELECT job_id,posting_key,$5,now(),NULL,NULL FROM verified_lease WHERE $5<>'unknown'
      ${routeWrite ? "AND EXISTS (SELECT 1 FROM route_recorded WHERE outcome IN ('accepted','idempotent','needs_review'))" : ""}
    ON CONFLICT (job_id,posting_key) DO UPDATE SET
      mode=EXCLUDED.mode, checked_at=EXCLUDED.checked_at, checked_by_user_id=NULL, original_age_upper_bound_minutes=NULL
    -- Native postings are not offered for recheck. Keep a tag recorded while
    -- this lease was being established, even if its transaction began earlier.
    WHERE existing.mode <> 'native' AND existing.checked_by_user_id IS NULL
      AND existing.checked_at <= (SELECT lease_started_at FROM verified_lease)
    RETURNING mode
  ), completed AS (
    UPDATE job_easy_apply_rechecks q SET
      last_mode=$5,last_reason=$6,last_checked_at=now(),last_checked_by_key_id=$3,
      lease_id=NULL,lease_key_id=NULL,lease_started_at=NULL,lease_expires_at=NULL${routeVersionReset},
      attempts=CASE WHEN $8::integer IS NULL THEN least(15,q.attempts+1) ELSE q.attempts END,
      next_check_at=now()+CASE
        WHEN $8::integer IS NOT NULL THEN make_interval(secs=>$8)
        WHEN $5 IN ('external','closed','native') OR q.attempts>=2 THEN interval '1 day'
        WHEN q.attempts=1 THEN interval '2 hours'
        ELSE interval '30 minutes' END
    FROM verified_lease v WHERE q.job_id=v.job_id ${routeComplete} RETURNING q.job_id
  )
  SELECT EXISTS(SELECT 1 FROM completed) AS accepted,
    EXISTS(SELECT 1 FROM recorded WHERE mode='native') AS tag_saved${routeReturn}`,
  params);
  return { accepted: outcome?.accepted === true, tagSaved: outcome?.tag_saved === true,
    ...(routeOn ? { routeRecorded: outcome?.route_recorded === true, routeOutcome: outcome?.route_outcome ?? null,
      destinationStatus: outcome?.destination_status ?? null } : {}),
    ...(outcome?.accepted && retryAfterSeconds !== null ? { retryAfterSeconds } : {}) };
}
