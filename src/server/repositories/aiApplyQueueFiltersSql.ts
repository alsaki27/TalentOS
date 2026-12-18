import type { AiApplyQueueFilters } from "@/lib/aiApplyQueueFilters";
import { aiApplyLatestActivityAt, aiApplyNeedsAttention } from "./aiApplyQueueProjection";
import { jobApplicationRouteProjectionSql, jobApplicationRoutesEnabled } from "@/server/services/jobApplicationRouteProjection";

// Classify the original posting first, falling back to the apply link when a
// posting link was never saved. Match parsed host suffixes at DNS boundaries.
const postingUrl = "COALESCE(NULLIF(BTRIM(j.source_url),''),NULLIF(BTRIM(j.apply_url),''),'')";
const postingHost = `substring(lower(${postingUrl}) from '^https?://([a-z0-9.-]+)(?::[0-9]+)?(?:[/?#]|$)')`;
export const aiApplyJobSourceSql = `CASE
  WHEN ${postingHost} ~ '(^|[.])linkedin[.]com$' THEN 'linkedin'
  WHEN ${postingHost} ~ '(^|[.])indeed[.](com|ca|co[.]uk)$' THEN 'indeed'
  WHEN ${postingHost} ~ '(^|[.])glassdoor[.](com|ca|co[.]uk)$' THEN 'glassdoor'
  WHEN ${postingHost} ~ '(^|[.])simplyhired[.](com|ca|co[.]uk)$' THEN 'simplyhired'
  WHEN ${postingHost} ~ '(^|[.])ziprecruiter[.]com$' THEN 'ziprecruiter'
  WHEN ${postingHost} ~ '(^|[.])(myworkdayjobs|myworkdaysite|workday)[.]com$' THEN 'workday'
  WHEN ${postingHost} IS NOT NULL THEN 'site'
  ELSE 'other' END`;

const actionSql: Record<Exclude<AiApplyQueueFilters["action"], "">, string> = {
  pending: "ai_state.status IN ('pilot_paused','scheduled','queued','leased','submitting','checking_answers')",
  needs_attention: aiApplyNeedsAttention,
  needs_answers: `${aiApplyNeedsAttention} AND ai_issue.application_id IS NULL
    AND CASE WHEN jsonb_typeof(ai_job.result->'missingQuestions')='array'
      THEN jsonb_array_length(ai_job.result->'missingQuestions') > 0 ELSE FALSE END`,
  prepared: "ai_state.status='prepared'",
  submitted: "ai_state.status='submitted'",
  submission_unknown: "ai_state.status='submission_unknown'",
  receipt_sync_pending: "ai_state.status='receipt_sync_pending'",
  taken_over: "(ai_state.status='manual_takeover' OR ai_issue.reason='manual_takeover')",
};

function searchSql(search: string, params: unknown[]) {
  if (!search) return "";
  const number = /^([CJA])?#?(\d+)$/i.exec(search);
  if (number) {
    const id = Number(number[2]);
    const bind = `$${params.push(Number.isSafeInteger(id) ? id : -1)}::bigint`;
    switch (number[1]?.toUpperCase()) {
      case "A": return `a.app_number = ${bind}`;
      case "C": return `c.candidate_number = ${bind}`;
      case "J": return `j.job_number = ${bind}`;
      default: return `(a.app_number = ${bind} OR c.candidate_number = ${bind} OR j.job_number = ${bind})`;
    }
  }
  const pattern = `$${params.push("%" + search.replace(/[!%_]/g, "!$&") + "%")}::text`;
  return `(${["c.name", "j.title", "j.company", "j.location"]
    .map(column => `${column} ILIKE ${pattern} ESCAPE '!'`).join(" OR ")})`;
}

// Both listing and Reset All use this predicate. Reset batches reuse their
// original cutoff so a time window does not drift between pages.
export function aiApplyQueueFilterSql(filters: AiApplyQueueFilters, params: unknown[], asOf = "statement_timestamp()") {
  const where = [searchSql(filters.search, params)];
  const listingPlatform = jobApplicationRoutesEnabled() ? "j.listing_platform_id" : "(to_jsonb(j)->>'listing_platform_id')";
  const applicationPlatform = jobApplicationRoutesEnabled() ? "j.application_platform_id" : "(to_jsonb(j)->>'application_platform_id')";
  if (filters.candidateId) where.push(`a.candidate_id = $${params.push(filters.candidateId)}::uuid`);
  if (filters.timeline) {
    const days = filters.timeline === "24h" ? 1 : Number(filters.timeline.slice(0, -1));
    where.push(`${aiApplyLatestActivityAt} >= (${asOf} - $${params.push(days)}::int * interval '24 hours')`);
  }
  if (filters.action) where.push(actionSql[filters.action]);
  if (filters.source) where.push(`(${aiApplyJobSourceSql}) = $${params.push(filters.source)}::text`);
  if (filters.platform) {
    if (filters.platform === "__unknown__") {
      where.push(`(${listingPlatform} IS NULL AND ${applicationPlatform} IS NULL)`);
    } else {
      const platform = `$${params.push(filters.platform)}::text`;
      where.push(`(${listingPlatform} = ${platform} OR ${applicationPlatform} = ${platform})`);
    }
  }
  if (filters.routeStatus) {
    if (!jobApplicationRoutesEnabled()) where.push("FALSE");
    else {
      const route = jobApplicationRouteProjectionSql("j");
      if (filters.routeStatus === "closed") where.push(`(${route}->>'routeKind')='closed'`);
      else if (filters.routeStatus === "unknown") where.push(`(${route}->>'routeKind')='unknown'`);
      else where.push(`(${route}->>'destinationStatus')=$${params.push(filters.routeStatus)}::text`);
    }
  }
  if (filters.destinationPlatform) {
    if (!jobApplicationRoutesEnabled()) where.push(filters.destinationPlatform === "__unknown__" ? "TRUE" : "FALSE");
    else {
      const route = jobApplicationRouteProjectionSql("j");
      if (filters.destinationPlatform === "__unknown__") where.push(`(${route}->>'destinationPlatform') IS NULL`);
      else where.push(`(${route}->>'destinationPlatform')=$${params.push(filters.destinationPlatform)}::text`);
    }
  }
  return where.filter(Boolean).map(condition => ` AND (${condition})`).join("");
}
