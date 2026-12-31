// POST /api/calls/access-requests/{requestId} {action:"approve"|"deny"|"revoke"} (admin).
import { NextResponse } from "next/server";
import { isCallAdmin } from "@/lib/calls/access";
import { queryOne } from "@/server/db/neon";
import { sendCallAccessEmail } from "@/server/services/callEmail";
import { PRIVATE_HEADERS, auditCall, isUuid, requireCallViewer } from "../../_shared";

export const dynamic = "force-dynamic";

const TRANSITIONS = {
  approve: { to: "approved", from: ["pending", "denied", "revoked"] },
  deny: { to: "denied", from: ["pending"] },
  revoke: { to: "revoked", from: ["approved"] },
} as const;

export async function POST(request: Request, { params }: { params: { requestId: string } }) {
  const { response, viewer, context } = await requireCallViewer();
  if (response) return response;
  if (!isCallAdmin(viewer)) return NextResponse.json({ error: "Permission denied" }, { status: 403 });

  const action: unknown = (await request.json().catch(() => null))?.action;
  if (action !== "approve" && action !== "deny" && action !== "revoke") {
    return NextResponse.json({ error: "Choose approve, deny or revoke." }, { status: 400 });
  }
  const notFound = () => NextResponse.json({ error: "Request not found." }, { status: 404 });
  if (!isUuid(params.requestId)) return notFound();

  const { to, from } = TRANSITIONS[action];
  const changed = await queryOne<{ call_id: string; user_id: string }>(
    `UPDATE call_access_requests SET state = $2, decided_by = $3::uuid, decided_at = now(),
       emailed_at = CASE WHEN $2 = 'approved' THEN NULL ELSE emailed_at END
     WHERE id = $1::uuid AND state = ANY($4::text[])
     RETURNING call_id, user_id`,
    [params.requestId, to, context.user.id, [...from]],
  );
  if (!changed) {
    const exists = await queryOne("SELECT 1 AS ok FROM call_access_requests WHERE id = $1::uuid", [params.requestId]);
    return exists ? NextResponse.json({ error: "This request was already decided." }, { status: 409 }) : notFound();
  }

  await auditCall(context, `call_access_${to}`, { callId: changed.call_id, userId: changed.user_id, requestId: params.requestId });

  // The approval is already saved; a mail problem is reported, not rolled back.
  let emailError = false;
  let emailSent = false;
  if (action === "approve") {
    try {
      // Reports a failed send in its result; "switched off" is not a failure.
      const result = await sendCallAccessEmail(params.requestId);
      emailSent = result.sent;
      emailError = Boolean(result.error);
    } catch (error) {
      console.error("[Calls] access email failed:", error instanceof Error ? error.message : String(error));
      emailError = true;
    }
  }
  return NextResponse.json({ ok: true, state: to, emailError, emailSent }, { headers: PRIVATE_HEADERS });
}
