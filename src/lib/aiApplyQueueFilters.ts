import { SUBMISSION_UUID } from "./submissionRecords";
import { JOB_PLATFORM_REGISTRY } from "./jobPlatformClassifier";
import { STUCK_CATEGORIES } from "./museQueue";

// Open leaves out applied tickets. History holds both and serves direct links.
export const aiApplyQueueViews = ["ai_apply", "ai_apply_history", "ai_apply_open", "ai_apply_applied", "ai_apply_attention", "ai_apply_easy"] as const;
// The AE Queue lists reviewed tickets whether or not a worker ever ran on them. History also serves direct links.
export const aeQueueViews = ["ae_open", "ae_in_progress", "ae_attention", "ae_stuck", "ae_applied", "ae_history"] as const;
export function isAeQueueView(view: string) {
  return aeQueueViews.some(item => item === view);
}
/** Views that share the AI Apply filters, activity columns and paging. */
export function isAiApplyQueueView(view: string) {
  return aiApplyQueueViews.some(item => item === view) || isAeQueueView(view);
}

/** "any" is every ticket Muse got stuck on. */
export const aeStuckOptions = [["", "Any reason or none"], ["any", "Any Muse stuck ticket"],
  ...STUCK_CATEGORIES.map(item => [item.key, item.label] as const)] as const;

export const aiApplyTimelineOptions = [
  ["", "Any time"], ["24h", "Last 1 day"], ["2d", "Last 2 days"], ["3d", "Last 3 days"],
  ["4d", "Last 4 days"], ["5d", "Last 5 days"], ["6d", "Last 6 days"], ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
] as const;

export const aiApplyActionOptions = [
  ["", "All actions"], ["pending", "Waiting or running"], ["needs_attention", "Staff action needed"],
  ["routing", "Waiting for routing"], ["queued", "Queued"], ["scheduled", "Scheduled"], ["running", "Worker running"],
  ["needs_answers", "Answers needed"], ["prepared", "Review reached"], ["submitted", "Applied by AI"],
  ["submission_unknown", "Check submission"], ["receipt_sync_pending", "Record confirmed submission"],
  ["taken_over", "Staff took over"],
] as const;

export const handoffActionOptions = [
  ["preparing", "Preparing"], ["recovering", "Recovering"], ["waiting_facts", "Waiting for facts"],
  ["portal_review", "Portal review"], ["human_challenge", "Human challenge"], ["review_ready", "Review ready"],
  ["proof_pending", "Proof pending"],
] as const;
export type HandoffAction = typeof handoffActionOptions[number][0];
export function isHandoffAction(value: string): value is HandoffAction {
  return handoffActionOptions.some(([key]) => key === value);
}

export const aiApplyBlockerOptions = [
  ["", "All issues"], ["resume", "Résumé or PDF"], ["worker", "Worker or profile"],
  ["access", "Account or verification"], ["route", "Job link or destination"],
  ["form", "Form fields"], ["answers", "Worker reported missing answers"],
] as const;
export const aiApplyMethodOptions = [["", "All methods"], ["native", "Easy Apply"]] as const;

export const aiApplySourceOptions = [
  ["", "All posting sources"], ["linkedin", "LinkedIn"], ["indeed", "Indeed"], ["glassdoor", "Glassdoor"],
  ["simplyhired", "SimplyHired"], ["ziprecruiter", "ZipRecruiter"], ["hiring_cafe", "HiringCafe"],
  ["workday", "Workday"], ["greenhouse", "Greenhouse"], ["ashby", "Ashby"], ["lever", "Lever"],
  ["site", "Other website"], ["other", "No posting link"],
] as const;

export const aiApplyPlatformOptions = [["", "All platforms"], ["__unknown__", "Platform unknown (legacy rows)"],
  ...JOB_PLATFORM_REGISTRY.map((platform) => [platform.key, platform.label] as const)] as const;
export const aiApplyRouteStatusOptions = [["", "All application routes"], ["verified", "Verified route"],
  ["unresolved", "Route unresolved"], ["review", "Route under review"], ["stale", "Route stale"],
  ["closed", "Application closed"], ["unknown", "No route recorded"]] as const;
export const aiApplyDestinationPlatformOptions = [["", "All destination platforms"], ["__unknown__", "Destination unknown"],
  ...JOB_PLATFORM_REGISTRY.map((platform) => [platform.key, platform.label] as const)] as const;

const options = { blocker: aiApplyBlockerOptions, method: aiApplyMethodOptions, timeline: aiApplyTimelineOptions, action: [...aiApplyActionOptions, ...handoffActionOptions], source: aiApplySourceOptions, platform: aiApplyPlatformOptions,
  routeStatus: aiApplyRouteStatusOptions, destinationPlatform: aiApplyDestinationPlatformOptions, stuck: aeStuckOptions } as const;
const maximumSearchLength = 200;
export const maximumAiApplySearchLength = 1400;

export function parseAiApplyTicketList(search: string): number[] {
  if (search.length > maximumAiApplySearchLength) return [];
  if (!/^A\s*#\s*[1-9]\d{0,8}(?:[\s,;]+A\s*#\s*[1-9]\d{0,8})+$/i.test(search)) return [];
  const numbers = [...search.matchAll(/A\s*#\s*(\d+)/gi)].map(match => Number(match[1]));
  return numbers.length <= 100 ? [...new Set(numbers)] : [];
}

function optionValue<T extends string>(choices: readonly (readonly [T, string])[], requested: string | null): T | "" {
  return choices.find(([value]) => value === requested)?.[0] ?? "";
}

export function validActivityDate(value: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(value + "T00:00:00Z");
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

function validZone(zone: string) {
  if (zone === "UTC") return true;
  if (zone.length > 90 || !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+$/.test(zone)) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; }
  catch { return false; }
}

export function parseAiApplyQueueFilters(params: URLSearchParams) {
  const date = params.get("activityDate") ?? "";
  const zone = params.get("activityZone") ?? "";
  const candidateId = params.get("candidateId") ?? "";
  const search = (params.get("search") ?? "").trim();
  const stuck = optionValue(options.stuck, params.get("stuck"));
  return {
    // Only the AE Queue sends this, so AI Apply filters and reset cursors keep their shape.
    ...(stuck && { stuck }),
    candidateId: SUBMISSION_UUID.test(candidateId) ? candidateId.toLowerCase() : "",
    worker: (params.get("worker") ?? "").trim().slice(0, 120),
    blocker: optionValue(options.blocker, params.get("blocker")),
    method: optionValue(options.method, params.get("method")),
    activityDate: validActivityDate(date) ? date : "",
    activityZone: validActivityDate(date) && validZone(zone) ? zone : "",
    timeline: optionValue(options.timeline, params.get("timeline")),
    action: optionValue(options.action, params.get("action")),
    source: optionValue(options.source, params.get("source")),
    platform: optionValue(options.platform, params.get("platform")),
    routeStatus: optionValue(options.routeStatus, params.get("routeStatus")),
    destinationPlatform: optionValue(options.destinationPlatform, params.get("destinationPlatform")),
    // Keep invalid input intact until validation. Truncating a list can turn
    // a malformed search into a valid reset for only part of the selection.
    search,
  };
}

// Snapshot filters predate the platform facet; keep the new field optional so
// existing reset-all callers/cursors can omit the default empty value.
type ParsedFilters = ReturnType<typeof parseAiApplyQueueFilters>;
type OptionalFacets = "stuck" | "activityDate" | "activityZone" | "platform" | "routeStatus" | "destinationPlatform" | "worker" | "method" | "blocker";
export type AiApplyQueueFilters = Omit<ParsedFilters, OptionalFacets> & Partial<Pick<ParsedFilters, OptionalFacets>>;

export function invalidAiApplyQueueFilters(params: URLSearchParams) {
  const date = params.get("activityDate");
  const zone = params.get("activityZone");
  if (params.getAll("activityDate").length > 1 || params.getAll("activityZone").length > 1 ||
      (date && (!validActivityDate(date) || params.get("timeline"))) || (zone && (!date || !validZone(zone)))) return true;
  const candidates = params.getAll("candidateId");
  if (params.getAll("worker").length > 1 || (params.get("worker") ?? "").trim().length > 120) return true;
  if (candidates.length > 1 || candidates.some(id => id !== "" && !SUBMISSION_UUID.test(id))) return true;
  const search = (params.get("search") ?? "").trim();
  return Object.entries(options).some(([name, choices]) => {
    const values = params.getAll(name);
    return values.length > 1 || (values.length === 1 && !choices.some(([allowed]) => allowed === values[0]));
  }) || params.getAll("search").length > 1 || search.length > maximumAiApplySearchLength ||
    ((search.length > maximumSearchLength || /^A\s*#\s*\d+[\s,;]+/i.test(search)) && !parseAiApplyTicketList(search).length);
}
