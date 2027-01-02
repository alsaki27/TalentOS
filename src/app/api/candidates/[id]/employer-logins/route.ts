// GET  /api/candidates/{id}/employer-logins  -> saved job site logins for the candidate, without passwords
// POST /api/candidates/{id}/employer-logins  { site, kind?, useDefault? | password, loginEmail?, applicationId? }
// For staff who apply for candidates. A password is stored encrypted and is never returned.
import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rateLimit";
import { recordAuditEvent } from "@/server/repositories/auditLogRepository";
import { assertStaffOperatorOrigin } from "@/app/api/browser-worker/v2/_http";
import { EmployerLoginError, listEmployerLogins, parseEmployerLoginInput, saveEmployerLogin } from "@/server/services/employerLoginBook";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEADERS = { "Cache-Control": "no-store, private" };

function fail(error: unknown) {
  if (error instanceof EmployerLoginError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status, headers: HEADERS });
  // Database and provider errors can quote request values; log the type only.
  console.error("[employer-logins] request failed", error instanceof Error ? error.name : typeof error);
  return NextResponse.json({ error: "Could not save or load the job site logins." }, { status: 500, headers: HEADERS });
}

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const { response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  if (!UUID.test(params.id)) return NextResponse.json({ error: "Invalid candidate ID" }, { status: 400, headers: HEADERS });
  try { return NextResponse.json(await listEmployerLogins(params.id), { headers: HEADERS }); }
  catch (error) { return fail(error); }
}

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  try { assertStaffOperatorOrigin(request); }
  catch { return NextResponse.json({ error: "Same-origin operator request required" }, { status: 403, headers: HEADERS }); }
  if (!UUID.test(params.id)) return NextResponse.json({ error: "Invalid candidate ID" }, { status: 400, headers: HEADERS });
  if (!checkRateLimit("employer-logins:" + context.user.id, { maxRequests: 30, windowMs: 60_000 }).allowed)
    return NextResponse.json({ error: "Too many saves. Wait a minute." }, { status: 429, headers: HEADERS });
  try {
    let body: unknown;
    try {
      const raw = await request.text();
      if (raw.length > 8192) throw new Error();
      body = JSON.parse(raw);
    } catch { throw new EmployerLoginError("validation_error", "The login details are not valid."); }
    const saved = await saveEmployerLogin({ candidateId: params.id, actorUserId: context.user.id, ...parseEmployerLoginInput(body) });
    try {
      await recordAuditEvent({ actor_user_id: context.user.id, actor_email: context.user.email, action: "candidate.employer_login_saved",
        entity_type: "candidate", entity_id: params.id, metadata: { site: saved.site, version_id: saved.versionId } });
    } catch (error) {
      console.error("[employer-logins] audit log write failed", error instanceof Error ? error.name : typeof error);
    }
    return NextResponse.json(saved, { headers: HEADERS });
  } catch (error) { return fail(error); }
}
