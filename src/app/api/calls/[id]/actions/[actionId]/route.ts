// POST /api/calls/{id}/actions/{actionId} (admin): approve or dismiss an action item.
import { NextResponse } from "next/server";
import { execute } from "@/server/db/neon";
import { PRIVATE_HEADERS, auditCall, isUuid, requireCallAdmin } from "../../../_shared";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: { id: string; actionId: string } }) {
  const { response, context } = await requireCallAdmin(params.id);
  if (response) return response;

  const state = (await request.json().catch(() => null))?.state;
  if (state !== "approved" && state !== "dismissed") {
    return NextResponse.json({ error: "Choose approved or dismissed." }, { status: 400 });
  }
  const notFound = () => NextResponse.json({ error: "Action item not found." }, { status: 404 });
  if (!isUuid(params.actionId)) return notFound();

  const { rowCount } = await execute(
    `UPDATE call_action_items SET state = $3, decided_by = $4::uuid, decided_at = now()
     WHERE id = $2::uuid AND call_id = $1::uuid`,
    [params.id, params.actionId, state, context.user.id],
  );
  if (!rowCount) return notFound();

  await auditCall(context, `call_action_${state}`, { callId: params.id, actionId: params.actionId });
  return NextResponse.json({ ok: true }, { headers: PRIVATE_HEADERS });
}
