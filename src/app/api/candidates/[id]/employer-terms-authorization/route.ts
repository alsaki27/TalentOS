import { NextResponse } from "next/server";
import { MASTER_DATA_MANAGER_ROLES, requireCurrentUser } from "@/lib/auth";
import { recordAuditEvent } from "@/server/repositories/auditLogRepository";
import { assertStaffOperatorOrigin } from "@/app/api/browser-worker/v2/_http";
import {
  EmployerTermsError, authorizeEmployerTerms, getEmployerTermsAuthorization, parseEmployerTermsInput, revokeEmployerTerms,
} from "@/server/services/employerTermsAuthorization";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEADERS = { "Cache-Control": "no-store, private" };

function fail(error: unknown) {
  if (error instanceof EmployerTermsError) return NextResponse.json({ error: error.message }, { status: error.status, headers: HEADERS });
  console.error("[Employer terms authorization] request failed:", error instanceof Error ? error.message : "unknown error");
  return NextResponse.json({ error: "Could not update the employer terms authorization." }, { status: 500, headers: HEADERS });
}

function sameOrigin(request: Request) {
  try { assertStaffOperatorOrigin(request); return null; }
  catch { return NextResponse.json({ error: "Same-origin operator request required" }, { status: 403, headers: HEADERS }); }
}

/** The events table is the atomic audit trail; this audit_logs entry is best effort and never carries the note text. */
async function audit(context: { user: { id: string; email: string | null } }, action: string, candidateId: string, version: string | null) {
  try {
    await recordAuditEvent({ actor_user_id: context.user.id, actor_email: context.user.email, action, entity_type: "candidate",
      entity_id: candidateId, metadata: { authorization_version: version } });
  } catch (error) {
    console.error("[Employer terms authorization] audit log write failed:", error instanceof Error ? error.message : "unknown error");
  }
}

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const { response } = await requireCurrentUser(MASTER_DATA_MANAGER_ROLES);
  if (response) return response;
  if (!UUID.test(params.id)) return NextResponse.json({ error: "Invalid candidate ID" }, { status: 400, headers: HEADERS });
  try { return NextResponse.json(await getEmployerTermsAuthorization(params.id), { headers: HEADERS }); }
  catch (error) { return fail(error); }
}

export async function PUT(request: Request, { params }: { params: { id: string } }) {
  const { context, response } = await requireCurrentUser(MASTER_DATA_MANAGER_ROLES);
  if (response) return response;
  const blocked = sameOrigin(request);
  if (blocked) return blocked;
  if (!UUID.test(params.id)) return NextResponse.json({ error: "Invalid candidate ID" }, { status: 400, headers: HEADERS });
  try {
    let body: unknown;
    try { body = await request.json(); } catch { throw new EmployerTermsError(400, "Request body must be valid JSON."); }
    const input = parseEmployerTermsInput(body);
    if (!input.authorized) {
      // PUT with authorized:false is the same as revoking.
      const revoked = await revokeEmployerTerms(params.id, context.user.id);
      if (revoked) await audit(context, "candidate.employer_terms_revoked", params.id, revoked.authorizationVersion);
      return NextResponse.json(revoked ?? await getEmployerTermsAuthorization(params.id), { headers: HEADERS });
    }
    const state = await authorizeEmployerTerms(params.id, context.user.id, input);
    await audit(context, "candidate.employer_terms_authorized", params.id, state.authorizationVersion);
    return NextResponse.json(state, { headers: HEADERS });
  } catch (error) { return fail(error); }
}

export async function DELETE(request: Request, { params }: { params: { id: string } }) {
  const { context, response } = await requireCurrentUser(MASTER_DATA_MANAGER_ROLES);
  if (response) return response;
  const blocked = sameOrigin(request);
  if (blocked) return blocked;
  if (!UUID.test(params.id)) return NextResponse.json({ error: "Invalid candidate ID" }, { status: 400, headers: HEADERS });
  try {
    const revoked = await revokeEmployerTerms(params.id, context.user.id);
    if (!revoked) return NextResponse.json({ error: "No current authorization to revoke." }, { status: 404, headers: HEADERS });
    await audit(context, "candidate.employer_terms_revoked", params.id, revoked.authorizationVersion);
    return NextResponse.json(revoked, { headers: HEADERS });
  } catch (error) { return fail(error); }
}
