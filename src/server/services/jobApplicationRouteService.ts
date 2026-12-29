import { createHash } from "node:crypto";
import { queryOne } from "@/server/db/neon";
import { unwrapLinkedInRedirect } from "@/lib/linkedInRedirect";
import { jobApplicationRoutesEnabled } from "./jobApplicationRouteProjection";
export { jobApplicationRoutesEnabled } from "./jobApplicationRouteProjection";
import {
  ensureJobApplicationRouteCase as ensureRouteCase,
  readJobApplicationRoute,
  resolveJobApplicationPostingKey,
  type JobApplicationRouteRow,
} from "@/server/repositories/jobApplicationRouteRepository";

export type JobRouteKind = "board_native" | "direct_site" | "external" | "closed" | "unknown";
export type JobRouteObservationOutcome = "accepted" | "idempotent" | "needs_review" | "stale" | "rejected";

export interface RecordJobApplicationRouteObservationInput {
  jobId: string;
  sourceObservationId: string;
  routeKind: JobRouteKind;
  destinationUrl?: string | null;
  observationMethod: string;
  evidenceSource: string;
  observedAt: string;
  reasonCode?: string | null;
  idempotencyKey: string;
  expectedRouteVersion?: number;
}

export interface JobRouteOperationResult {
  outcome: JobRouteObservationOutcome;
  postingKey: string | null;
  routeId: string | null;
  routeVersion: number | null;
  destinationStatus: JobApplicationRouteRow["destination_status"] | null;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idempotency = /^[A-Za-z0-9._:-]{8,200}$/;
const validRouteKinds = new Set<JobRouteKind>(["board_native", "direct_site", "external", "closed", "unknown"]);
const routeCaseReasons = new Set([
  "route_not_verified", "conflicting_route_observation", "stale_or_conflicting_observation",
  "application_route_unresolved", "application_route_platform_not_qualified", "application_route_worker_unavailable",
  "new_platform_onboarding", "legacy_external_without_destination", "idempotency_payload_conflict",
]);

export function jobApplicationRouteObservationsEnabled() {
  return process.env.JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED === "true";
}

function verifiedMethod(evidenceSource: string, routeKind: JobRouteKind, method: string): boolean {
  if (evidenceSource === "background_verifier") {
    if (routeKind === "board_native") return method === "verified_native_form_on_posting";
    if (routeKind === "external" || routeKind === "direct_site") return method === "verified_final_main_frame_url";
  }
  return false;
}

export function exactPublicHttpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048 || value.trim() !== value || /[\u0000-\u001f\u007f]/.test(value)) return null;
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    if (parsed.href !== value || parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port ||
        value.includes("\\") || value.includes("[") || value.includes("]") ||
        parsed.hostname.endsWith(".") || !host || host === "localhost" || host.endsWith(".localhost") ||
        /\.(?:local|internal|test|example|invalid)$/.test(host) || /^\d+(?:\.\d+){3}$/.test(host) ||
        parsed.href.length > 2048) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function parseDate(value: string) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString() !== value) return null;
  return new Date(timestamp).toISOString();
}

export async function recordJobApplicationRouteObservation(
  actorUserId: string | null,
  input: RecordJobApplicationRouteObservationInput,
): Promise<JobRouteOperationResult> {
  if (!jobApplicationRouteObservationsEnabled()) return { outcome: "rejected", postingKey: null, routeId: null, routeVersion: null, destinationStatus: null };
  if (!uuid.test(input.jobId) || !uuid.test(input.sourceObservationId) || !validRouteKinds.has(input.routeKind) ||
      typeof input.observationMethod !== "string" || input.observationMethod.length < 1 || input.observationMethod.length > 80 ||
      typeof input.evidenceSource !== "string" || input.evidenceSource.length < 1 || input.evidenceSource.length > 80 ||
      !idempotency.test(input.idempotencyKey) || (actorUserId !== null && !uuid.test(actorUserId)) ||
      (input.expectedRouteVersion !== undefined && (!Number.isSafeInteger(input.expectedRouteVersion) || input.expectedRouteVersion < 0))) {
    return { outcome: "rejected", postingKey: null, routeId: null, routeVersion: null, destinationStatus: null };
  }
  const observedAt = parseDate(input.observedAt);
  if (!observedAt || Date.parse(observedAt) > Date.now() + 5 * 60_000) {
    return { outcome: "rejected", postingKey: null, routeId: null, routeVersion: null, destinationStatus: null };
  }
  // Installed capture extensions still send LinkedIn's redirect page. Save the employer address inside it.
  const destinationUrl = input.destinationUrl == null ? null
    : exactPublicHttpsUrl(unwrapLinkedInRedirect(input.destinationUrl) ?? input.destinationUrl);
  if (input.destinationUrl != null && !destinationUrl) {
    return { outcome: "rejected", postingKey: null, routeId: null, routeVersion: null, destinationStatus: null };
  }
  if ((input.routeKind === "board_native" || input.routeKind === "closed") && destinationUrl) {
    return { outcome: "rejected", postingKey: null, routeId: null, routeVersion: null, destinationStatus: null };
  }
  const trusted = verifiedMethod(input.evidenceSource, input.routeKind, input.observationMethod);
  const requestDigest = digest({
    jobId: input.jobId, sourceObservationId: input.sourceObservationId, routeKind: input.routeKind,
    destinationUrl, observationMethod: input.observationMethod, evidenceSource: input.evidenceSource,
    observedAt, reasonCode: input.reasonCode ?? null, expectedRouteVersion: input.expectedRouteVersion ?? null,
  });
  const row = await queryOne<{
    outcome: JobRouteObservationOutcome;
    posting_key: string | null;
    route_id: string | null;
    route_version: number | null;
    destination_status: JobRouteOperationResult["destinationStatus"];
  }>(
    `SELECT outcome,posting_key,route_id::text,route_version::int AS route_version,destination_status
       FROM record_job_application_route_observation(
         $1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::text,$7::timestamptz,$8::text,
         $9::text,$10::text,$11::uuid,$12::bigint,$13::boolean)`,
    [input.jobId, input.sourceObservationId, input.routeKind, destinationUrl, input.observationMethod,
      input.evidenceSource, observedAt, input.reasonCode?.slice(0, 200) ?? null, input.idempotencyKey,
      requestDigest, actorUserId, input.expectedRouteVersion ?? null, trusted],
  );
  return row ? {
    outcome: row.outcome,
    postingKey: row.posting_key,
    routeId: row.route_id,
    routeVersion: row.route_version,
    destinationStatus: row.destination_status,
  } : { outcome: "rejected", postingKey: null, routeId: null, routeVersion: null, destinationStatus: null };
}

export async function readJobApplicationRouteForSource(
  jobId: string,
  sourceUrl: string,
  verifiedJobPage = false,
) {
  const postingKey = await resolveJobApplicationPostingKey(sourceUrl, verifiedJobPage);
  return postingKey ? readJobApplicationRoute(jobId, postingKey) : null;
}

/** Open or return the one central case for this exact route identity. */
export async function ensureJobApplicationRouteCase(
  jobId: string,
  sourceObservationId: string,
  reasonCode?: string,
  evidence: Record<string, string | number | boolean | null> = {},
) {
  if (!jobApplicationRouteObservationsEnabled() || !uuid.test(jobId) || !uuid.test(sourceObservationId) ||
      (reasonCode !== undefined && !routeCaseReasons.has(reasonCode))) return null;
  const safeEvidence: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(evidence)) {
    if (!/^(platformId|workerFamily|routeKind|reason|ruleId)$/.test(key)) continue;
    if (typeof value === "string" && value.length > 120) continue;
    if (typeof value === "number" && !Number.isFinite(value)) continue;
    if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") safeEvidence[key] = value;
  }
  const result = await ensureRouteCase(jobId, sourceObservationId, reasonCode, safeEvidence);
  return result ? { routeId: result.route_id, postingKey: result.posting_key, routeVersion: result.route_version,
    destinationStatus: result.destination_status } : null;
}

export async function approveJobApplicationRouteObservation(input: {
  jobId: string;
  observationId: string;
  actorUserId: string;
  expectedRouteVersion: number;
  reason: string;
  idempotencyKey: string;
}): Promise<JobRouteOperationResult> {
  return reviewJobApplicationRoute(input, "approve");
}

export async function rejectJobApplicationRouteObservation(input: {
  jobId: string;
  observationId: string;
  actorUserId: string;
  expectedRouteVersion: number;
  reason: string;
  idempotencyKey: string;
}): Promise<JobRouteOperationResult> {
  return reviewJobApplicationRoute(input, "reject");
}

async function reviewJobApplicationRoute(
  input: { jobId: string; observationId: string; actorUserId: string; expectedRouteVersion: number; reason: string; idempotencyKey: string },
  action: "approve" | "reject",
): Promise<JobRouteOperationResult> {
  if (!jobApplicationRouteObservationsEnabled() || !uuid.test(input.jobId) || !uuid.test(input.observationId) ||
      !uuid.test(input.actorUserId) || !Number.isSafeInteger(input.expectedRouteVersion) || input.expectedRouteVersion < 0 ||
      input.reason.trim().length < 5 || input.reason.trim().length > 500 || !idempotency.test(input.idempotencyKey)) {
    return { outcome: "rejected", postingKey: null, routeId: null, routeVersion: null, destinationStatus: null };
  }
  const requestDigest = digest({ ...input, action, reason: input.reason.trim() });
  const row = await queryOne<{ outcome: JobRouteObservationOutcome; route_id: string | null; route_version: number | null; destination_status: JobRouteOperationResult["destinationStatus"] }>(
    `SELECT outcome,route_id::text,route_version::int AS route_version,destination_status
       FROM review_job_application_route_observation($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5::text,$6::text,$7::text,$8::text)`,
    [input.jobId,input.observationId,input.actorUserId,input.expectedRouteVersion,action,input.reason.trim(),input.idempotencyKey,requestDigest],
  );
  const route = row?.route_id ? await queryOne<{ posting_key: string }>("SELECT posting_key FROM job_application_routes WHERE id=$1::uuid", [row.route_id]) : null;
  return {
    outcome: row?.outcome ?? "rejected", postingKey: route?.posting_key ?? null, routeId: row?.route_id ?? null,
    routeVersion: row?.route_version ?? null, destinationStatus: row?.destination_status ?? null,
  };
}
