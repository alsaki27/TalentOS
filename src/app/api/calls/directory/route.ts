// GET /api/calls/directory?page= -> recordings that exist but the viewer may not open.
// Deliberately bare: when, how long, what type and the viewer's own request. Never add
// the title, candidate, attendees or anything taken from the content.
import { NextResponse } from "next/server";
import { isCallAdmin, visibleCallsSql } from "@/lib/calls/access";
import { isOutreach } from "@/lib/calls/categories";
import { query, queryOne } from "@/server/db/neon";
import { PRIVATE_HEADERS, requireCallViewer } from "../_shared";

export const dynamic = "force-dynamic";
const PAGE_SIZE = 25;

export async function GET(request: Request) {
  const { response, viewer } = await requireCallViewer();
  if (response) return response;

  const page = Number(new URL(request.url).searchParams.get("page") || 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100_000) {
    return NextResponse.json({ error: "Invalid page." }, { status: 400 });
  }
  // Admins can open everything, so they have no "other" recordings.
  if (isCallAdmin(viewer)) {
    return NextResponse.json({ isAdmin: true, page, pageSize: PAGE_SIZE, total: 0, calls: [] }, { headers: PRIVATE_HEADERS });
  }

  const visible = visibleCallsSql(viewer, "r", 1);
  // A call still being uploaded is not a recording anyone could open yet.
  const hidden = `r.processing_state <> 'receiving' AND NOT ${visible.sql}`;
  const count = await queryOne<{ total: number }>(`SELECT count(*)::int AS total FROM call_records r WHERE ${hidden}`, visible.params);
  const userParam = visible.params.length + 1;
  const rows = await query<Record<string, any>>(
    `SELECT r.id, r.started_at, r.duration_ms, r.kind, r.category, mine.state AS request_state
     FROM call_records r
     LEFT JOIN call_access_requests mine ON mine.call_id = r.id AND mine.user_id = $${userParam}::uuid
     WHERE ${hidden}
     ORDER BY r.started_at DESC NULLS LAST, r.created_at DESC, r.id
     LIMIT ${PAGE_SIZE} OFFSET $${userParam + 1}`,
    [...visible.params, viewer.userId, (page - 1) * PAGE_SIZE],
  );

  return NextResponse.json({
    isAdmin: false,
    page,
    pageSize: PAGE_SIZE,
    total: count?.total ?? 0,
    calls: rows.map((row) => ({
      id: row.id,
      startedAt: row.started_at,
      durationMs: Number(row.duration_ms),
      // Outreach and consultation calls are not internal; the other categories are not told apart here.
      type: isOutreach(row.category) ? row.category : row.kind === "candidate" || row.kind === "internal" ? row.kind : "unsorted",
      requestState: row.request_state ?? null,
    })),
  }, { headers: PRIVATE_HEADERS });
}
