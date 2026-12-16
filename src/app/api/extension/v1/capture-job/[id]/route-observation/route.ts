import { NextRequest, NextResponse } from "next/server";
import { authenticateExtension, checkIdempotencyKey, checkRequiredHeaders, extensionError, EXTENSION_SCOPES, withExtensionCors } from "@/lib/extensionAuth";
import { queryOne } from "@/server/db/neon";
import { recordJobApplicationRouteObservation } from "@/server/services/jobApplicationRouteService";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const routeKinds = new Set(["board_native", "direct_site", "external", "closed", "unknown"]);
const observationMethods = new Set(["unique_job_bound_native_control", "unique_job_bound_apply_control", "linkedin_safety_redirect_unique",
  "verified_final_main_frame_url", "verified_native_form_on_posting", "direct_source_posting_unverified", "explicit_closed_posting", "route_unresolved"]);
const reasonCodes = new Set(["posting_selection_unverified", "posting_closed", "search_card_only", "sign_in_or_verification_gate",
  "external_apply_link_hint", "external_apply_marker", "ats_source_page_unverified", "apply_control_unavailable",
      "apply_control_unverified", "destination_not_external", "destination_permission_missing", "destination_redirect_unverified",
  "destination_redirect_unrecognized", "destination_temporary_tab_observed", "destination_timed_out", "destination_inspection_failed"]);

async function readBoundedJson(request: Request, maxBytes: number): Promise<unknown> {
  const header = Number(request.headers.get("content-length"));
  if (Number.isFinite(header) && header > maxBytes) throw new Error("too_large");
  if (!request.body) throw new Error("invalid_json");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "", bytes = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > maxBytes) { await reader.cancel().catch(() => {}); throw new Error("too_large"); }
      text += decoder.decode(part.value, { stream: true });
    }
    text += decoder.decode();
  } finally { reader.releaseLock(); }
  try { return JSON.parse(text); } catch { throw new Error("invalid_json"); }
}

function cleanHttps(value: string): string | null {
  try {
    if (value.length > 2048 || /[\\\u0000-\u001f\u007f]/.test(value)) return null;
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || url.username || url.password || url.port || host === "localhost" || host.startsWith("[") ||
      host.endsWith(".local") || host.endsWith(".localhost") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return null;
    url.hash = "";
    return url.href;
  } catch { return null; }
}

export const POST = withExtensionCors(async (request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  if (process.env.JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED !== "true") return extensionError("route_observation_disabled", "Application route observations are disabled.", 404);
  const headerError = checkRequiredHeaders(request);
  if (headerError) return headerError;
  const idempotencyError = checkIdempotencyKey(request);
  if (idempotencyError) return idempotencyError;
  const auth = await authenticateExtension(request, EXTENSION_SCOPES.jobCapture);
  if (auth instanceof NextResponse) return auth;
  const { id } = await context.params;
  if (!UUID.test(id)) return extensionError("validation_error", "A valid job ID is required.", 400);

  let body: Record<string, unknown> | null = null;
  try {
    const parsed = await readBoundedJson(request, 8192);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch (error) {
    return error instanceof Error && error.message === "too_large"
      ? extensionError("payload_too_large", "Route observations must be under 8 KiB.", 413)
      : extensionError("validation_error", "Send valid route observation JSON.", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key =>
    !["sourceObservationId", "postingUrl", "observedAt", "routeKind", "destinationUrl", "observationMethod", "reasonCode"].includes(key))) {
    return extensionError("validation_error", "Send a bounded full-posting route observation.", 400);
  }
  const { sourceObservationId, postingUrl, observedAt, routeKind, destinationUrl, observationMethod, reasonCode } = body;
  const idempotencyKey = request.headers.get("idempotency-key") ?? "";
  const exactPostingUrl = typeof postingUrl === "string" ? cleanHttps(postingUrl) : null;
  const parsedObservedAt = typeof observedAt === "string" ? Date.parse(observedAt) : NaN;
  if (typeof sourceObservationId !== "string" || !UUID.test(sourceObservationId) || !exactPostingUrl ||
      typeof routeKind !== "string" || !routeKinds.has(routeKind) || typeof observationMethod !== "string" || !observationMethods.has(observationMethod) ||
      (destinationUrl !== undefined && destinationUrl !== null && (typeof destinationUrl !== "string" || !cleanHttps(destinationUrl))) ||
      (reasonCode !== undefined && (typeof reasonCode !== "string" || !reasonCodes.has(reasonCode))) ||
      idempotencyKey.length < 8 || idempotencyKey.length > 200 || !Number.isFinite(parsedObservedAt) ||
      parsedObservedAt > Date.now() + 5 * 60_000 || parsedObservedAt < Date.now() - 24 * 60 * 60_000) {
    return extensionError("validation_error", "The posting evidence or route fields are invalid or stale.", 400);
  }
  if (routeKind === "external") {
    if (destinationUrl !== undefined && destinationUrl !== null && cleanHttps(destinationUrl) === exactPostingUrl) {
      return extensionError("validation_error", "A destination hint must differ from the original posting.", 400);
    }
  } else if (destinationUrl !== undefined && destinationUrl !== null) {
    return extensionError("validation_error", "Only external or direct-site routes may include a destination hint.", 400);
  }

  try {
    const source = await queryOne<{ source_url: string }>(`SELECT source_url FROM job_source_observations WHERE id=$1::uuid AND job_id=$2::uuid`, [sourceObservationId, id]);
    if (!source || cleanHttps(source.source_url) !== exactPostingUrl) return extensionError("stale_route_observation", "The observed posting does not match this saved source observation.", 409);
    const result = await recordJobApplicationRouteObservation(auth.key.owner_user_id, {
      jobId: id,
      sourceObservationId,
      routeKind: routeKind as "board_native" | "direct_site" | "external" | "closed" | "unknown",
      destinationUrl: typeof destinationUrl === "string" ? cleanHttps(destinationUrl) : null,
      observationMethod,
      evidenceSource: "job_capture_extension",
      observedAt: new Date(parsedObservedAt).toISOString(),
      reasonCode: typeof reasonCode === "string" ? reasonCode : null,
      idempotencyKey,
    });
    if (result.outcome === "rejected") return extensionError("route_observation_rejected", "TalentOS could not bind this observation to the saved posting.", 409);
    return NextResponse.json({ outcome: result.outcome, routeId: result.routeId, routeVersion: result.routeVersion,
      destinationStatus: result.destinationStatus, postingKey: result.postingKey }, { status: result.outcome === "needs_review" ? 202 : 200 });
  } catch (error) {
    console.error("[job-route-observation] Route observation failed", error instanceof Error ? error.name : "unknown");
    return extensionError("route_observation_unavailable", "The route observation could not be saved.", 503);
  }
});

export const OPTIONS = POST;
