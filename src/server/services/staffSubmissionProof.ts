import { BrowserWorkerQueueError } from "./browserWorkerQueueService";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";

const utcFormats = [
  {pattern:/^\d{4}-\d\d-\d\d$/, suffix:"T00:00:00.000Z", length:86400000, precision:"day"},
  {pattern:/^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/, suffix:":00.000Z", length:60000, precision:"minute"},
  {pattern:/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/, suffix:".000Z", length:1000, precision:"second"},
  {pattern:/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/, suffix:"Z", length:1, precision:"millisecond"},
] as const;

export function readStaffSubmissionProof(input: unknown) {
  const body = input as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 4 ||
      !isApplicationFactUuid(body.attemptId) || !isApplicationFactUuid(body.proofId) ||
      body.confirmWorkerSubmission !== true || (body.submittedAt !== null && typeof body.submittedAt !== "string")) {
    throw new BrowserWorkerQueueError(400, "Select proof for this attempt and confirm that the worker submitted the application.");
  }
  const value = body.submittedAt;
  // Preserve the precision shown in the employer's evidence. Do not invent
  // an exact submission time when the site shows a date or time to the minute.
  const period = value === null ? null : utcFormats.find(format => format.pattern.test(value));
  const start = period && value ? value.replace(/Z$/, "") + period.suffix : null;
  const time = start ? Date.parse(start) : NaN;
  if (value !== null && (!period || !Number.isFinite(time) || time < 0 || new Date(time).toISOString() !== start)) {
    throw new BrowserWorkerQueueError(400, "Use the UTC date or time shown by the employer, or leave it empty.");
  }
  return {attemptId: body.attemptId, proofId: body.proofId, reportedSubmissionTime:value,
    timePrecision:period?.precision ?? "unknown", start,
    end:period ? new Date(time + period.length).toISOString() : null};
}
