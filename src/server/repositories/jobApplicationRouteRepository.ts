import { query, queryOne } from "@/server/db/neon";

async function hasJobSourceObservationSchema(): Promise<boolean> {
  const [row] = await query<{ available: boolean }>(
    `SELECT to_regclass('job_source_observations') IS NOT NULL
          AND to_regprocedure('record_job_source_observation(uuid,text,text,boolean,uuid)') IS NOT NULL AS available`,
  );
  return row?.available === true;
}

export interface JobApplicationRouteRow {
  id: string;
  job_id: string;
  posting_key: string;
  source_url: string;
  route_kind: "board_native" | "direct_site" | "external" | "closed" | "unknown";
  destination_url: string | null;
  destination_platform_id: string | null;
  destination_platform_label: string | null;
  destination_status: "verified" | "unresolved" | "review" | "stale" | "none";
  observation_method: string;
  evidence_source: string;
  observed_at: string;
  route_version: number;
  updated_at: string;
}

export interface JobApplicationRouteCase {
  id: string;
  route_id: string;
  job_id: string;
  posting_key: string;
  status: "open" | "assigned" | "resolved" | "rejected";
  owner_user_id: string | null;
  reason_code: string;
  latest_observation_id: string | null;
  evidence: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  job_title: string | null;
  company: string | null;
  source_url: string;
  route_kind: JobApplicationRouteRow["route_kind"];
  destination_status: JobApplicationRouteRow["destination_status"];
  route_version: number;
  candidate_destination_url: string | null;
  candidate_route_kind: JobApplicationRouteRow["route_kind"] | null;
  candidate_observation_method: string | null;
  candidate_evidence_source: string | null;
  candidate_observed_at: string | null;
}

export interface JobApplicationPlatformOnboardingItem {
  id: string;
  onboarding_key: string;
  destination_platform_id: string | null;
  platform_label: string | null;
  observed_host: string;
  status: "open" | "ready" | "rejected";
  reason_code: string;
  representative_job_id: string | null;
  representative_job_title: string | null;
  representative_route_id: string | null;
  owner_user_id: string | null;
  evidence: Record<string, unknown>;
  affected_route_count: number;
  affected_route_ids: string[];
  affected_case_ids: string[];
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

export async function recordJobSourceObservation(
  jobId: string,
  sourceUrl?: string | null,
  sourceChannel?: string | null,
  verifiedJobPage = false,
): Promise<{ id: string; posting_key: string } | null> {
  if (!await hasJobSourceObservationSchema()) return null;
  const row = await queryOne<{ id: string; posting_key: string }>(
    `SELECT source_observation_id::text AS id,observed_posting_key AS posting_key
       FROM record_job_source_observation($1::uuid,$2::text,$3::text,$4::boolean,$5::uuid)`,
    [jobId, sourceUrl?.trim() || null, sourceChannel ?? null, verifiedJobPage, null],
  );
  return row ?? null;
}

export async function recordJobSourceObservationsBatch(items: Array<{
  jobId: string;
  sourceUrl: string | null | undefined;
  sourceChannel?: string | null;
}>): Promise<void> {
  const valid = items.filter(item => item.sourceUrl?.trim() && /^[0-9a-f-]{36}$/i.test(item.jobId));
  if (!valid.length) return;
  if (!await hasJobSourceObservationSchema()) return;
  await query(
    `SELECT record_job_source_observation(i.job_id,i.source_url,i.source_channel,false)
       FROM jsonb_to_recordset($1::jsonb) AS i(job_id uuid,source_url text,source_channel text)`,
    [JSON.stringify(valid.map(item => ({ job_id: item.jobId, source_url: item.sourceUrl!.trim(), source_channel: item.sourceChannel ?? null })))],
  );
}

export async function findJobSourceObservation(jobId: string, sourceUrl: string): Promise<{ id: string; posting_key: string } | null> {
  if (!await hasJobSourceObservationSchema()) return null;
  return queryOne<{ id: string; posting_key: string }>(
    `SELECT id::text,posting_key FROM job_source_observations
      WHERE job_id=$1::uuid AND source_url_hash=md5($2::text) ORDER BY first_observed_at,id LIMIT 1`, [jobId, sourceUrl],
  );
}

/** Apply trusted full-page provenance to the observation created by the 191 trigger. */
export async function markJobSourceObservationVerified(
  jobId: string,
  sourceUrl: string,
  sourceChannel?: string | null,
): Promise<{ id: string; posting_key: string } | null> {
  if (!await hasJobSourceObservationSchema()) return null;
  const row = await queryOne<{ id: string; posting_key: string }>(
    `UPDATE job_source_observations SET source_page_verified=true,
        source_channel=COALESCE($3::text,source_channel),last_observed_at=now()
      WHERE job_id=$1::uuid AND source_url_hash=md5($2::text)
      RETURNING id::text,posting_key`,
    [jobId, sourceUrl.trim(), sourceChannel ?? null],
  );
  return row ?? null;
}

export async function readJobApplicationRoute(jobId: string, postingKey: string): Promise<JobApplicationRouteRow | null> {
  return queryOne<JobApplicationRouteRow>(
    `SELECT r.id::text,r.job_id::text,r.posting_key,r.source_url,r.route_kind,r.destination_url,
            r.destination_platform_id,p.label AS destination_platform_label,r.destination_status,
            r.observation_method,r.evidence_source,to_jsonb(r.observed_at)#>>'{}' AS observed_at,
            r.route_version::int AS route_version,r.updated_at::text
       FROM job_application_routes r LEFT JOIN job_platforms p ON p.id=r.destination_platform_id
      WHERE r.job_id=$1::uuid AND r.posting_key=$2`, [jobId, postingKey],
  );
}

export async function resolveJobApplicationPostingKey(postingUrl: string, verifiedJobPage = false): Promise<string | null> {
  const row = await queryOne<{ posting_key: string | null }>(
    "SELECT job_application_posting_key($1::text,$2::boolean) AS posting_key", [postingUrl, verifiedJobPage],
  );
  return row?.posting_key ?? null;
}

export async function readJobApplicationRouteBySourceUrl(
  jobId: string,
  sourceUrl: string,
  verifiedJobPage = false,
): Promise<JobApplicationRouteRow | null> {
  const key = await resolveJobApplicationPostingKey(sourceUrl, verifiedJobPage);
  return key ? readJobApplicationRoute(jobId, key) : null;
}

export async function ensureJobApplicationRouteCase(jobId: string, sourceObservationId: string,
  reasonCode?: string, evidence: Record<string, string | number | boolean | null> = {}): Promise<{
  route_id: string; posting_key: string; route_version: number; destination_status: string;
} | null> {
  return queryOne(
    `SELECT route_id::text,posting_key,route_version::int AS route_version,destination_status
       FROM ensure_job_application_route_case($1::uuid,$2::uuid,$3::text,$4::jsonb)`,
    [jobId, sourceObservationId, reasonCode ?? null, JSON.stringify(evidence)],
  );
}

export async function listJobApplicationRouteCases(input: {
  status?: "open" | "assigned" | "resolved" | "rejected";
  limit?: number;
  after?: string;
  jobId?: string;
} = {}): Promise<JobApplicationRouteCase[]> {
  const limit = Math.max(1, Math.min(input.limit ?? 50, 200));
  return query<JobApplicationRouteCase>(
    `SELECT c.id::text,c.route_id::text,c.job_id::text,c.posting_key,c.status,c.owner_user_id::text,c.reason_code,
            c.latest_observation_id::text,c.evidence,c.created_at::text,c.updated_at::text,c.resolved_at::text,
            j.title AS job_title,j.company,j.source_url,r.route_kind,r.destination_status,r.route_version::int AS route_version,
            o.candidate_destination_url,o.route_kind AS candidate_route_kind,o.observation_method AS candidate_observation_method,
            o.evidence_source AS candidate_evidence_source,o.observed_at::text AS candidate_observed_at
       FROM job_application_route_cases c
       JOIN jobs j ON j.id=c.job_id
       JOIN job_application_routes r ON r.id=c.route_id
       LEFT JOIN job_application_route_observations o ON o.id=c.latest_observation_id
      WHERE ($1::text IS NULL OR c.status=$1)
        AND ($4::uuid IS NULL OR c.job_id=$4::uuid)
        AND ($2::uuid IS NULL OR (c.updated_at,c.id) < (SELECT updated_at,id FROM job_application_route_cases WHERE id=$2::uuid))
      ORDER BY c.updated_at DESC,c.id DESC LIMIT $3`,
    [input.status ?? null, input.after ?? null, limit, input.jobId ?? null],
  );
}

export async function listJobApplicationRouteObservations(jobId: string, postingKey: string) {
  return query<{
    id: string; idempotency_key: string; outcome: string; route_kind: string; candidate_destination_url: string | null;
    destination_platform_id: string | null; destination_status: string; observation_method: string; evidence_source: string;
    reason_code: string | null; observed_at: string; created_at: string;
  }>(
    `SELECT id::text,idempotency_key,outcome,route_kind,candidate_destination_url,destination_platform_id,destination_status,
            observation_method,evidence_source,reason_code,observed_at::text,created_at::text
       FROM job_application_route_observations WHERE job_id=$1::uuid AND posting_key=$2
      ORDER BY created_at DESC,id DESC LIMIT 100`, [jobId, postingKey],
  );
}

export async function listJobApplicationPlatformOnboarding(input: {
  status?: "open" | "ready" | "rejected";
  limit?: number;
} = {}): Promise<JobApplicationPlatformOnboardingItem[]> {
  const limit = Math.max(1, Math.min(input.limit ?? 50, 200));
  return query<JobApplicationPlatformOnboardingItem>(
    `SELECT b.id::text,b.onboarding_key,b.destination_platform_id,p.label AS platform_label,b.observed_host,b.status,
            b.reason_code,b.representative_job_id::text,j.title AS representative_job_title,
            b.representative_route_id::text,b.owner_user_id::text,b.evidence,
            count(DISTINCT l.route_id)::int AS affected_route_count,
            COALESCE(array_agg(DISTINCT l.route_id::text) FILTER (WHERE l.route_id IS NOT NULL),'{}') AS affected_route_ids,
            COALESCE(array_agg(DISTINCT l.case_id::text) FILTER (WHERE l.case_id IS NOT NULL),'{}') AS affected_case_ids,
            b.created_at::text,b.updated_at::text,b.resolved_at::text
       FROM job_application_platform_onboarding b
       LEFT JOIN job_platforms p ON p.id=b.destination_platform_id
       LEFT JOIN jobs j ON j.id=b.representative_job_id
       LEFT JOIN job_application_platform_onboarding_routes l ON l.onboarding_id=b.id
      WHERE ($1::text IS NULL OR b.status=$1)
      GROUP BY b.id,p.label,j.title ORDER BY b.updated_at DESC,b.id LIMIT $2`,
    [input.status ?? null, limit],
  );
}

export async function resolveJobApplicationPlatformOnboarding(input: {
  onboardingId: string;
  actorUserId: string;
  status: "ready" | "rejected";
  reason: string;
}): Promise<boolean> {
  const row = await queryOne<{ resolved: boolean }>(
    `SELECT resolve_job_application_platform_onboarding($1::uuid,$2::uuid,$3::text,$4::text) AS resolved`,
    [input.onboardingId,input.actorUserId,input.status,input.reason],
  );
  return row?.resolved === true;
}
