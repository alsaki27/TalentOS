// POST /api/calls/{id}/match (admin). A person confirms every candidate match and category.
import { NextResponse } from "next/server";
import { isCallCategory, isOutreach, wrongStyleSql } from "@/lib/calls/categories";
import { execute, queryOne } from "@/server/db/neon";
import { cancelCallEmail, queueCallEmail, resendCallEmail } from "@/server/services/callEmail";
import { PRIVATE_HEADERS, auditCall, callNotFound, isUuid, requireCallAdmin } from "../../_shared";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const { response, context } = await requireCallAdmin(params.id);
  if (response) return response;

  const body = await request.json().catch(() => null);
  const action = body?.action;
  // Processes a failed call, or one left without minutes, again. The match is not touched.
  if (action === "retry") {
    const { rowCount } = await execute(
      `WITH target AS (
         UPDATE call_records r SET processing_state = 'queued', processing_error = NULL, attempts = 0, lease_until = NULL, updated_at = now()
          WHERE r.id = $1::uuid AND (r.processing_state = 'failed' OR (r.processing_state = 'ready' AND r.processing_error LIKE 'needs_review%'))
         RETURNING r.id
       ), cleared AS (
         DELETE FROM call_minutes m USING target t WHERE m.call_id = t.id AND btrim(m.overview) = ''
       )
       SELECT id FROM target`,
      [params.id],
    );
    if (!rowCount) return NextResponse.json({ error: "This call does not need processing again." }, { status: 409 });
    await auditCall(context, "call_processing_retried", { callId: params.id });
    return NextResponse.json({ ok: true }, { headers: PRIVATE_HEADERS });
  }
  // Only for an email that failed. An admin has checked whether it arrived.
  if (action === "resend") {
    if (!(await resendCallEmail(params.id))) {
      return NextResponse.json({ error: "There is no failed email to send again." }, { status: 409 });
    }
    await auditCall(context, "call_email_resent", { callId: params.id });
    return NextResponse.json({ ok: true }, { headers: PRIVATE_HEADERS });
  }
  if (action !== "confirm" && action !== "category" && action !== "internal" && action !== "unmatch") {
    return NextResponse.json({ error: "Choose a candidate or a category." }, { status: 400 });
  }
  const category = action === "internal" ? "internal" : action === "category" ? body.category : null;
  if (action === "category" && !isCallCategory(category)) {
    return NextResponse.json({ error: "Choose one of the categories." }, { status: 400 });
  }
  let candidateId: string | null = null;
  if (action === "confirm") {
    if (!isUuid(body.candidateId) || !(await queryOne("SELECT 1 AS ok FROM candidates WHERE id = $1::uuid", [body.candidateId]))) {
      return NextResponse.json({ error: "Choose an existing candidate." }, { status: 400 });
    }
    candidateId = body.candidateId;
  }

  // Every category is a call that is not with a candidate, so it is admin only.
  const kind = action === "confirm" ? "candidate" : category ? "internal" : "unknown";
  const matchState = action === "confirm" ? "confirmed" : "unmatched";
  // Access granted on request does not carry over to an internal call or to a different candidate.
  await execute(
    `UPDATE call_access_requests q SET state = 'revoked', decided_by = $4::uuid, decided_at = now()
       FROM call_records r WHERE r.id = $1::uuid AND q.call_id = r.id AND q.state = 'approved'
        AND ($2 = 'internal' OR (r.match_state = 'confirmed' AND r.candidate_id IS DISTINCT FROM $3::uuid))`,
    [params.id, kind, candidateId, context.user.id],
  );
  const { rowCount } = await execute(
    `UPDATE call_records SET kind = $2, match_state = $3, candidate_id = $4::uuid, proposed_candidate_id = NULL,
       match_reason = NULL, reviewed_by = $5::uuid, reviewed_at = now(), updated_at = now(), category = $6
     WHERE id = $1::uuid`,
    [params.id, kind, matchState, candidateId, context.user.id, category],
  );
  if (!rowCount) return callNotFound();
  // Minutes written for another kind of call are written again before anything is emailed.
  await execute(
    `UPDATE call_records r SET processing_state = 'queued', processing_error = NULL, attempts = 0, lease_until = NULL, updated_at = now()
      WHERE r.id = $1::uuid AND r.processing_state = 'ready'
        AND EXISTS (SELECT 1 FROM call_minutes m WHERE m.call_id = r.id AND ${wrongStyleSql("r")})`,
    [params.id],
  );

  await auditCall(context, `call_match_${action === "confirm" ? "confirmed" : category ? "categorised" : "removed"}`,
    { callId: params.id, candidateId, category });

  // The match is already saved; a mail queue problem is reported, not rolled back.
  let emailError = false;
  try {
    // Anything still waiting may be for the wrong people now.
    await cancelCallEmail(params.id);
    if (action === "confirm" || isOutreach(category)) await queueCallEmail(params.id);
  } catch (error) {
    console.error("[Calls] email queue update failed:", error instanceof Error ? error.message : String(error));
    emailError = true;
  }
  return NextResponse.json({ ok: true, emailError }, { headers: PRIVATE_HEADERS });
}
