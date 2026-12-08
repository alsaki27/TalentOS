import { SUBMISSION_UUID } from "./submissionRecords";

export const aiApplyTimelineOptions = [
  ["", "Any time"], ["24h", "Last 1 day"], ["2d", "Last 2 days"], ["3d", "Last 3 days"],
  ["4d", "Last 4 days"], ["5d", "Last 5 days"], ["6d", "Last 6 days"], ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
] as const;

export const aiApplyActionOptions = [
  ["", "All actions"], ["pending", "Waiting or running"], ["needs_attention", "Staff action needed"],
  ["needs_answers", "Answers needed"], ["prepared", "Review reached"], ["submitted", "Applied by AI"],
  ["submission_unknown", "Check submission"], ["receipt_sync_pending", "Record confirmed submission"],
  ["taken_over", "Staff took over"],
] as const;

export const aiApplySourceOptions = [
  ["", "All posting sources"], ["linkedin", "LinkedIn"], ["indeed", "Indeed"], ["glassdoor", "Glassdoor"],
  ["simplyhired", "SimplyHired"], ["ziprecruiter", "ZipRecruiter"], ["workday", "Workday"],
  ["site", "Other website"], ["other", "No posting link"],
] as const;

const options = { timeline: aiApplyTimelineOptions, action: aiApplyActionOptions, source: aiApplySourceOptions } as const;
const maximumSearchLength = 200;

function optionValue<T extends string>(choices: readonly (readonly [T, string])[], requested: string | null): T | "" {
  return choices.find(([value]) => value === requested)?.[0] ?? "";
}

export function parseAiApplyQueueFilters(params: URLSearchParams) {
  const candidateId = params.get("candidateId") ?? "";
  return {
    candidateId: SUBMISSION_UUID.test(candidateId) ? candidateId.toLowerCase() : "",
    timeline: optionValue(options.timeline, params.get("timeline")),
    action: optionValue(options.action, params.get("action")),
    source: optionValue(options.source, params.get("source")),
    search: (params.get("search") ?? "").trim().slice(0, maximumSearchLength),
  };
}

export type AiApplyQueueFilters = ReturnType<typeof parseAiApplyQueueFilters>;

export function invalidAiApplyQueueFilters(params: URLSearchParams) {
  const candidates = params.getAll("candidateId");
  if (candidates.length > 1 || candidates.some(id => id !== "" && !SUBMISSION_UUID.test(id))) return true;
  return Object.entries(options).some(([name, choices]) => {
    const values = params.getAll(name);
    return values.length > 1 || (values.length === 1 && !choices.some(([allowed]) => allowed === values[0]));
  }) || params.getAll("search").length > 1 || (params.get("search") ?? "").trim().length > maximumSearchLength;
}
