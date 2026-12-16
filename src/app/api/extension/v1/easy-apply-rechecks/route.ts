import { NextRequest, NextResponse } from "next/server";
import { authenticateExtension, checkRequiredHeaders, extensionError, EXTENSION_SCOPES, withExtensionCors } from "@/lib/extensionAuth";
import { SUBMISSION_UUID } from "@/lib/submissionRecords";
import { queryOne } from "@/server/db/neon";
import {
  claimEasyApplyRecheck, configuredRecheckOrigins, isSupportedRecheckOrigin,
  RECHECK_POLL_SECONDS, RECHECK_RATE_LIMIT_REASON, RECHECK_MIN_RATE_LIMIT_SECONDS, RECHECK_MAX_RATE_LIMIT_SECONDS,
  recordEasyApplyRecheck, type RecheckMode,
} from "@/server/services/jobEasyApplyRecheckService";

const scope = EXTENSION_SCOPES.easyApplyRecheck;
const postingKeyPattern = /^(?:linkedin:[0-9]+|indeed:[0-9a-f]{16}|glassdoor:[0-9]+|simplyhired:[A-Za-z0-9_-]{54})$/;
const modes = new Set<unknown>(["native", "external", "closed", "unknown"]);

async function readBoundedJson(request: Request): Promise<unknown> {
  const maxBytes = 8 * 1024;
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, text = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maxBytes) { await reader.cancel().catch(() => {}); return null; }
      text += decoder.decode(part.value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text);
  } catch { return null; }
  finally { reader.releaseLock(); }
}

export const POST = withExtensionCors(async (request: NextRequest) => {
  if (process.env.EASY_APPLY_TAGS_ENABLED !== "true" || process.env.EASY_APPLY_RECHECKS_ENABLED !== "true") {
    return extensionError("recheck_disabled", "Automatic Easy Apply checks are disabled.", 503);
  }
  const allowedOrigins = configuredRecheckOrigins();
  if (!allowedOrigins.length) {
    return extensionError("recheck_unconfigured", "No approved job-board origins are configured.", 503);
  }
  const headerError = checkRequiredHeaders(request);
  if (headerError) return headerError;

  const parsedBody = await readBoundedJson(request);
  if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
    return extensionError("validation_error", "Send a recheck claim or report.", 400);
  }
  const body = parsedBody as Record<string, unknown>;
  const auth = await authenticateExtension(request, scope);
  if (auth instanceof NextResponse) return auth;
  const { key } = auth;
  if (key.candidate_id || !key.owner_user_id || key.scopes.length !== 1
    || !await queryOne("SELECT user_id FROM profiles WHERE user_id=$1 AND is_active IS TRUE", [key.owner_user_id])) {
    return extensionError("invalid_recheck_key", "Use a dedicated Easy Apply recheck key owned by an active team member.", 403);
  }

  if (body.action === "claim" || body.action === "claim_job") {
    const { origins, jobId } = body;
    if (!Array.isArray(origins) || origins.length < 1 || origins.length > 16
      || origins.some(origin => typeof origin !== "string" || !isSupportedRecheckOrigin(origin))) {
      return extensionError("validation_error", "Provide exact HTTPS origins for the supported job boards.", 400);
    }
    if (body.action === "claim_job" && (typeof jobId !== "string" || !SUBMISSION_UUID.test(jobId))) {
      return extensionError("validation_error", "Provide the exact TalentOS job UUID.", 400);
    }
    if (body.action === "claim" && jobId !== undefined) {
      return extensionError("validation_error", "Use claim_job to select an exact TalentOS job.", 400);
    }
    const selectedOrigins = allowedOrigins.filter(origin => (origins as string[]).includes(origin));
    if (!selectedOrigins.length) {
      return extensionError("origin_not_allowed", "The verifier has no origins approved by TalentOS.", 403);
    }
    const check = await claimEasyApplyRecheck(key.id, selectedOrigins, allowedOrigins, body.action === "claim_job" ? jobId as string : undefined);
    return NextResponse.json({ checks: check ? [check] : [], retryAfterSeconds: RECHECK_POLL_SECONDS });
  }

  if (body.action === "report") {
    const { jobId, leaseId, postingKey, mode, reason, retryAfterSeconds } = body;
    if (typeof jobId !== "string" || !SUBMISSION_UUID.test(jobId)
      || typeof leaseId !== "string" || !SUBMISSION_UUID.test(leaseId)
      || typeof postingKey !== "string" || postingKey.length > 80 || !postingKeyPattern.test(postingKey)
      || !modes.has(mode)
      || (reason === RECHECK_RATE_LIMIT_REASON && mode !== "unknown")
      || (retryAfterSeconds !== undefined && (reason !== RECHECK_RATE_LIMIT_REASON || typeof retryAfterSeconds !== "number" || !Number.isInteger(retryAfterSeconds)
        || retryAfterSeconds < RECHECK_MIN_RATE_LIMIT_SECONDS || retryAfterSeconds > RECHECK_MAX_RATE_LIMIT_SECONDS))
      || (reason !== undefined && (typeof reason !== "string" || !/^[a-z][a-z0-9_]{0,79}$/.test(reason)))) {
      return extensionError("validation_error", "Provide a valid lease, exact posting identity and route outcome.", 400);
    }
    const result = await recordEasyApplyRecheck(key.id, { jobId, leaseId, postingKey, mode: mode as RecheckMode,
      reason: reason as string | undefined, retryAfterSeconds: retryAfterSeconds as number | undefined }, allowedOrigins);
    return result.accepted ? NextResponse.json(result)
      : extensionError("stale_recheck_lease", "The check lease expired or the posting changed.", 409);
  }

  return extensionError("validation_error", "Use the claim, claim_job or report action.", 400);
});

export const OPTIONS = POST;
