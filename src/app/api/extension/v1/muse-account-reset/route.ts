// POST /api/extension/v1/muse-account-reset   Scope: extension:account:reset
// { action: "read", applicationId, siteOrigin, kind? }            -> reset or verification link
// { action: "save", applicationId, siteOrigin, password }         -> { versionId }
// { action: "outcome", applicationId, siteOrigin, versionId, outcome: "worked" | "failed" }
// { action: "save_login", applicationId | candidateId, siteOrigin, password, kind?: "signup" | "login", loginEmail? }
//   -> { versionId }. Any job site; the ticket may be applied or unclaimed, or left out with a candidateId.
// Only for a ticket a Muse has claimed. See MUSE_ACCOUNT_RESET.md.

import { NextRequest, NextResponse } from "next/server";
import { authenticateExtension, extensionError, EXTENSION_SCOPES } from "@/lib/extensionAuth";
import { checkRateLimit } from "@/lib/rateLimit";
import { MuseResetError, readMuseAccountEmail, recordMuseAccountOutcome, saveMuseAccountPassword, saveMuseSiteLogin } from "@/server/services/museAccountReset";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const auth = await authenticateExtension(request, EXTENSION_SCOPES.accountReset);
  if (auth instanceof NextResponse) return auth;
  if (!checkRateLimit("muse-account-reset:" + auth.key.id, { maxRequests: 30, windowMs: 60_000 }).allowed)
    return extensionError("rate_limited", "Too many requests. Wait a minute.", 429);

  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 8192) return extensionError("payload_too_large", "Request exceeds 8 KB.", 413);
    body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
  } catch {
    return extensionError("validation_error", "Send a JSON object.", 400);
  }

  const common = { applicationId: body.applicationId, siteOrigin: body.siteOrigin, keyCandidateId: auth.key.candidate_id };
  try {
    const result = body.action === "read" ? await readMuseAccountEmail({ ...common, kind: body.kind })
      : body.action === "save" ? await saveMuseAccountPassword({ ...common, password: body.password })
      : body.action === "save_login" ? await saveMuseSiteLogin({ ...common, candidateId: body.candidateId, password: body.password,
          kind: body.kind, loginEmail: body.loginEmail, keyOwnerUserId: auth.key.owner_user_id ?? null })
      : body.action === "outcome" ? await recordMuseAccountOutcome({ ...common, versionId: body.versionId, outcome: body.outcome })
      : null;
    if (!result) return extensionError("validation_error", "action must be read, save, save_login or outcome.", 400);
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof MuseResetError) return extensionError(error.code, error.message, error.status);
    // Provider and database errors can quote request values; log the type only.
    console.error("[muse-reset] failed", error instanceof Error ? error.name : typeof error);
    return extensionError("internal_error", "The request failed. Retry shortly.", 502);
  }
}
