import { parseAiApplyTicketList, isHandoffAction, type AiApplyQueueFilters, type HandoffAction } from "@/lib/aiApplyQueueFilters";
import { handoffStageSql } from "./aiApplyHandoffView";
import { aiApplyLatestActivityAt, aiApplyNeedsAttention, aiApplyRoutingPending, aiCurrentRunReasonSql } from "./aiApplyQueueProjection";
import { nativeEasyApplySql } from "./jobEasyApplyRepository";
import { museStuckCategorySql } from "./museStuckSql";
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
  WHEN ${postingHost} ~ '(^|[.])(hiringcafe[.]com|hiring[.]cafe)$' THEN 'hiring_cafe'
  WHEN ${postingHost} ~ '(^|[.])(myworkdayjobs|myworkdaysite|workday)[.]com$' THEN 'workday'
  WHEN ${postingHost} ~ '(^|[.])greenhouse[.]io$' THEN 'greenhouse'
  WHEN ${postingHost} ~ '(^|[.])ashbyhq[.]com$' THEN 'ashby'
  WHEN ${postingHost} ~ '(^|[.])lever[.]co$' THEN 'lever'
  WHEN ${postingHost} IS NOT NULL THEN 'site'
  ELSE 'other' END`;

const actionSql: Record<Exclude<AiApplyQueueFilters["action"], "" | HandoffAction>, string> = {
  pending: `(${aiApplyRoutingPending} OR ai_state.status IN ('pilot_paused','scheduled','queued','leased','submitting','checking_answers'))`,
  routing: aiApplyRoutingPending,
  queued: "ai_state.status='queued'",
  scheduled: "ai_state.status='scheduled'",
  running: "ai_state.status IN ('leased','submitting','checking_answers')",
  needs_attention: aiApplyNeedsAttention,
  needs_answers: `${aiApplyNeedsAttention} AND ai_issue.application_id IS NULL
    AND ai_state.status='needs_human' AND ai_job.status='needs_human' AND ai_attempt.request_id IS NULL
    AND ai_job.result->>'reason' IN ('missing_required_answers','missing_verified_contact')
    AND CASE WHEN jsonb_typeof(ai_job.result->'missingQuestions')='array'
      THEN jsonb_array_length(ai_job.result->'missingQuestions') > 0 ELSE FALSE END`,
  prepared: `((ai_state.status='prepared' AND NOT COALESCE(ai_job.result @> '{"manualReview":true}'::jsonb,FALSE))
    OR (ai_issue.application_id IS NULL AND (${aiCurrentRunReasonSql})='manual_final_review_ready'))`,
  submitted: "ai_state.status='submitted'",
  submission_unknown: "ai_state.status='submission_unknown'",
  receipt_sync_pending: "ai_state.status='receipt_sync_pending'",
  taken_over: "(ai_state.status='manual_takeover' OR ai_issue.reason='manual_takeover')",
};

const blockerPatterns = {
  resume: "(^|_)(pdf|resume)(_|$)",
  worker: "(^|_)(worker|workers|profile|lease|review_draft)(_|$)",
  access: "(^|_)(account|signup|login|signin|sign_in|password|credential|credentials|verification|captcha|otp|mfa|auth|challenge|access_denied)(_|$)",
  route: "(^|_)(route|destination|posting|url|redirect)(_|$)",
  form: "(^|_)(form|controls|control|dropdown|prefill)(_|$)",
  answers: "^missing_(required_answers|verified_contact)$",
};

function searchSql(search: string, params: unknown[]) {
  if (!search) return "";
  const tickets = parseAiApplyTicketList(search);
  if (tickets.length) return `a.app_number = ANY($${params.push(tickets)}::int[])`;
  const number = /^([CJA])?\s*#?\s*(\d+)$/i.exec(search);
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
export function aiApplyQueueFilterSql(filters: AiApplyQueueFilters, params: unknown[], asOf = "statement_timestamp()", handoffEnabled = false,
  activityAt = aiApplyLatestActivityAt) {
  const where = [searchSql(filters.search, params)];
  if (filters.stuck) where.push(museStuckCategorySql(filters.stuck));
  // A newer routing issue supersedes the previous PC and its stop reason.
  if (filters.worker) {
    const match = `$${params.push("%" + filters.worker.replace(/[!%_]/g, "!$&") + "%")}::text`;
    where.push(`ai_issue.application_id IS NULL AND coalesce(nullif(ai_pc.label,''),ai_job.worker_id::text) ILIKE ${match} ESCAPE '!'`);
  }
  if (filters.blocker) {
    where.push(`coalesce(ai_issue.reason,${aiCurrentRunReasonSql}) ~ $${params.push(blockerPatterns[filters.blocker])}::text`);
  }
  if (filters.method === "native") where.push(nativeEasyApplySql());
  const listingPlatform = jobApplicationRoutesEnabled() ? "j.listing_platform_id" : "(to_jsonb(j)->>'listing_platform_id')";
  const applicationPlatform = jobApplicationRoutesEnabled() ? "j.application_platform_id" : "(to_jsonb(j)->>'application_platform_id')";
  if (filters.candidateId) where.push(`a.candidate_id = $${params.push(filters.candidateId)}::uuid`);
  if (filters.activityDate) {
    const day = `$${params.push(filters.activityDate)}::date`;
    const zone = `$${params.push(filters.activityZone || "UTC")}::text`;
    // Convert each local midnight separately to include 23- and 25-hour days.
    where.push(`(${activityAt} >= (${day}::timestamp AT TIME ZONE ${zone})
      AND ${activityAt} < ((${day} + 1)::timestamp AT TIME ZONE ${zone}))`);
  } else if (filters.timeline) {
    const days = filters.timeline === "24h" ? 1 : Number(filters.timeline.slice(0, -1));
    where.push(`${activityAt} >= (${asOf} - $${params.push(days)}::int * interval '24 hours')`);
  }
  // Bulk reset and legacy readers never receive this opt-in. A disabled
  // saved handoff filter must not widen a selection to every ticket.
  if (isHandoffAction(filters.action)) {
    where.push(handoffEnabled ? `${handoffStageSql} = $${params.push(filters.action)}::text` : "FALSE");
  } else if (filters.action) where.push(actionSql[filters.action]);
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
    // No route data is available. A saved "unknown" destination filter must
    // not silently become an unrestricted reset when the rollout is disabled.
    if (!jobApplicationRoutesEnabled()) where.push("FALSE");
    else {
      const route = jobApplicationRouteProjectionSql("j");
      if (filters.destinationPlatform === "__unknown__") where.push(`(${route}->>'destinationPlatform') IS NULL`);
      else where.push(`(${route}->>'destinationPlatform')=$${params.push(filters.destinationPlatform)}::text`);
    }
  }
  return where.filter(Boolean).map(condition => ` AND (${condition})`).join("");
}
