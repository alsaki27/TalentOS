// GET /api/calls/access-requests?state=pending|approved (admin).
import { NextResponse } from "next/server";
import { isCallAdmin } from "@/lib/calls/access";
import { query } from "@/server/db/neon";
import { PRIVATE_HEADERS, requireCallViewer } from "../_shared";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { response, viewer } = await requireCallViewer();
  if (response) return response;
  if (!isCallAdmin(viewer)) return NextResponse.json({ error: "Permission denied" }, { status: 403 });

  const state = new URL(request.url).searchParams.get("state") || "pending";
  if (state !== "pending" && state !== "approved") {
    return NextResponse.json({ error: "Choose pending or approved." }, { status: 400 });
  }
  const rows = await query<Record<string, any>>(
    `SELECT q.id, q.call_id, q.state, q.note, q.requested_at, q.decided_at, q.emailed_at,
        p.display_name, p.email, r.title, r.started_at, c.name AS candidate_name
     FROM call_access_requests q
     JOIN call_records r ON r.id = q.call_id
     JOIN profiles p ON p.user_id = q.user_id
     LEFT JOIN candidates c ON c.id = r.candidate_id
     WHERE q.state = $1
     ORDER BY q.requested_at ${state === "pending" ? "ASC" : "DESC"}, q.id
     LIMIT 200`,
    [state],
  );
  return NextResponse.json({
    requests: rows.map((row) => ({
      id: row.id,
      callId: row.call_id,
      callTitle: row.title,
      callStartedAt: row.started_at,
      candidateName: row.candidate_name,
      requesterName: row.display_name,
      requesterEmail: row.email,
      note: row.note,
      state: row.state,
      requestedAt: row.requested_at,
      decidedAt: row.decided_at,
      emailedAt: row.emailed_at,
    })),
  }, { headers: PRIVATE_HEADERS });
}
