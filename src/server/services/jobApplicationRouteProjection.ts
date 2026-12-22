import { BROWSER_QUEUE_JOB_URL_SQL, CANONICAL_BROWSER_QUEUE_JOB_URL_SQL } from "@/lib/browserWorkerQueuePosting";

/** Read-only projection shared by queue/job APIs. Never infer a destination from the host. */
export function jobApplicationRoutesEnabled(): boolean {
  return process.env.JOB_APPLICATION_ROUTES_ENABLED === "true" || verifiedExternalRoutesOnly();
}

export function verifiedExternalRoutesOnly(): boolean {
  return process.env.JOB_APPLICATION_ROUTES_ENABLED === "verified-external";
}

export function jobApplicationRouteJoinSql(): string {
  if (!jobApplicationRoutesEnabled()) return "";
  return `LEFT JOIN LATERAL (SELECT r.* FROM job_application_routes r
    WHERE r.job_id=j.id AND r.posting_key=job_application_posting_key(
      COALESCE(NULLIF(BTRIM(j.source_url),''),NULLIF(BTRIM(j.apply_url),'')))
      ${verifiedExternalRoutesOnly() ? "AND r.route_kind='external' AND r.destination_status='verified'" : ""}
    LIMIT 1) application_route ON true`;
}

function safeAlias(alias: string): string {
  if (!/^[a-z][a-z0-9_]*$/i.test(alias)) throw new Error("Invalid SQL alias");
  return alias;
}

/**
 * Returns a scalar JSON projection for the exact canonical source posting.
 * When rollout is off this emits no reference to migration 191 tables, so
 * legacy installations remain queryable before schema rollout.
 */
export function jobApplicationRouteProjectionSql(jobAlias = "j"): string {
  const job = safeAlias(jobAlias);
  if (!jobApplicationRoutesEnabled()) return "NULL::jsonb";
  const posting = `COALESCE(NULLIF(BTRIM(${job}.source_url),''),NULLIF(BTRIM(${job}.apply_url),''))`;
  return `COALESCE((SELECT jsonb_build_object(
      'routeId',r.id,'postingKey',r.posting_key,'routeKind',r.route_kind,
      'destinationPlatform',r.destination_platform_id,'destinationUrl',r.destination_url,
      'destinationStatus',r.destination_status,'verifiedAt',CASE WHEN r.destination_status='verified' THEN r.observed_at END,
      'routeVersion',r.route_version,
      'effectiveApplicationUrl',CASE WHEN ${job}.is_active IS TRUE AND r.destination_status='verified' THEN CASE
        WHEN r.route_kind='board_native' THEN ${posting}
        WHEN r.route_kind='direct_site' THEN r.destination_url
        WHEN r.route_kind='external' THEN r.destination_url END END,
      'routeNeedsReview',r.route_kind <> 'closed' AND r.destination_status IN ('unresolved','review','stale','none'))
    FROM job_application_routes r
    WHERE r.job_id=${job}.id AND r.posting_key=job_application_posting_key(${posting})
    LIMIT 1),jsonb_build_object('routeId',NULL,'postingKey',job_application_posting_key(${posting}),
      'routeKind','unknown','destinationPlatform',NULL,'destinationUrl',NULL,'destinationStatus','none',
      'verifiedAt',NULL,'routeVersion',NULL,'effectiveApplicationUrl',NULL,'routeNeedsReview',true))`;
}
export function applicationRouteUrlSql(jobAlias = "j", routeAlias = "ar"): string {
  const job = safeAlias(jobAlias), route = safeAlias(routeAlias);
  if (job !== "j") throw new Error("applicationRouteUrlSql currently binds the canonical posting SQL to alias j");
  const source = `COALESCE(NULLIF(BTRIM(${job}.source_url),''),NULLIF(BTRIM(${job}.apply_url),''))`;
  const effective = `(CASE ${route}.route_kind
    WHEN 'board_native' THEN ${CANONICAL_BROWSER_QUEUE_JOB_URL_SQL}
    WHEN 'direct_site' THEN ${route}.destination_url
    WHEN 'external' THEN ${route}.destination_url END)`;
  return verifiedExternalRoutesOnly()
    ? `(CASE WHEN ${route}.id IS NULL THEN COALESCE(${BROWSER_QUEUE_JOB_URL_SQL},
      COALESCE(NULLIF(BTRIM(${job}.apply_url),''),BTRIM(${job}.source_url))) ELSE ${effective} END)` : effective;
}

/** SQL predicate shared by claim and every leased protected read. */
export function applicationRoutePinCurrentSql(queueAlias = "q", jobAlias = "j"): string {
  const q = safeAlias(queueAlias), j = safeAlias(jobAlias);
  if (!jobApplicationRoutesEnabled()) return "FALSE";
  const effective = applicationRouteUrlSql(j, "ar");
  const source = `COALESCE(NULLIF(BTRIM(${j}.source_url),''),NULLIF(BTRIM(${j}.apply_url),''))`;
  return `EXISTS (SELECT 1 FROM job_application_routes ar
    WHERE ar.id=${q}.application_route_id AND ar.job_id=${q}.job_id
      AND ar.route_version=${q}.application_route_version
      AND ar.posting_key=${q}.application_route_posting_key
      AND ar.posting_key=job_application_posting_key(${source})
      AND ar.destination_status='verified' AND ar.route_kind IN ('board_native','direct_site','external')
      ${verifiedExternalRoutesOnly() ? "AND ar.route_kind='external'" : ""}
      AND ${q}.application_route_destination_url=${q}.job_url
      AND ${q}.job_url=${effective})`;
}
