// POST /api/calls/{id}/access-request {note?} -> ask an admin to open one recording.
import { NextResponse } from "next/server";
import { canViewCall } from "@/lib/calls/access";
import { queryOne } from "@/server/db/neon";
import { PRIVATE_HEADERS, auditCall, callNotFound, isUuid, requireCallViewer } from "../../_shared";

export const dynamic = "force-dynamic";
const NOTE_LIMIT = 500;

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const { response, viewer, context } = await requireCallViewer();
  if (response) return response;
  if (!isUuid(params.id)) return callNotFound();

  const note = (await request.json().catch(() => null))?.note ?? "";
  if (typeof note !== "string" || note.length > NOTE_LIMIT) {
    return NextResponse.json({ error: `The note must be text of at most ${NOTE_LIMIT} characters.` }, { status: 400 });
  }
  if (!(await queryOne("SELECT 1 AS ok FROM call_records WHERE id = $1::uuid", [params.id]))) return callNotFound();
  if (await canViewCall(viewer, params.id)) {
    return NextResponse.json({ error: "You can already open this call." }, { status: 409 });
  }

  // A revoked request stays revoked; only an admin can undo that.
  const saved = await queryOne(
    `INSERT INTO call_access_requests AS car (call_id, user_id, note) VALUES ($1::uuid, $2::uuid, $3)
     ON CONFLICT (call_id, user_id) DO UPDATE SET state = 'pending', note = excluded.note, requested_at = now(),
       decided_by = NULL, decided_at = NULL, emailed_at = NULL
       WHERE car.state IN ('pending', 'denied')
     RETURNING id`,
    [params.id, viewer.userId, note.trim() || null],
  );
  if (!saved) return NextResponse.json({ error: "Access to this call cannot be requested again." }, { status: 409 });

  await auditCall(context, "call_access_requested", { callId: params.id });
  return NextResponse.json({ ok: true, requestState: "pending" }, { headers: PRIVATE_HEADERS });
}
