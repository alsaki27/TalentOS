// GET /api/calls?candidateId=&queue=unmatched&page=  -> calls the signed-in person may see.
import { NextResponse } from "next/server";
import { isCallAdmin, visibleCallsSql } from "@/lib/calls/access";
import { query, queryOne } from "@/server/db/neon";
import { PRIVATE_HEADERS, isUuid, requireCallViewer } from "./_shared";

export const dynamic = "force-dynamic";
const PAGE_SIZE = 25;

export async function GET(request: Request) {
  const { response, viewer } = await requireCallViewer();
  if (response) return response;

  const search = new URL(request.url).searchParams;
  const page = Number(search.get("page") || 1);
  const candidateId = search.get("candidateId");
  if (!Number.isSafeInteger(page) || page < 1 || page > 100_000 || (candidateId && !isUuid(candidateId))) {
    return NextResponse.json({ error: "Invalid call filters." }, { status: 400 });
  }

  const admin = isCallAdmin(viewer);
  const visible = visibleCallsSql(viewer, "r", 1);
  const conditions = [visible.sql];
  const params: unknown[] = [...visible.params];
  if (candidateId) {
    params.push(candidateId);
    conditions.push(`r.candidate_id = $${params.length}::uuid`);
  }
  // The matching queue is an admin tool; the filter means nothing to anyone else.
  if (admin && search.get("queue") === "unmatched") {
    // A confirmed call whose candidate was deleted needs an admin again.
    conditions.push("(r.match_state <> 'confirmed' OR r.candidate_id IS NULL) AND r.kind <> 'internal'");
  }
  const where = conditions.join(" AND ");

  const count = await queryOne<{ total: number }>(`SELECT count(*)::int AS total FROM call_records r WHERE ${where}`, params);
  const waiting = admin && !candidateId ? await queryOne<{ total: number }>(
    `SELECT count(*)::int AS total FROM call_records r
      WHERE (r.match_state <> 'confirmed' OR r.candidate_id IS NULL) AND r.kind <> 'internal'`) : null;
  const rows = await query<Record<string, any>>(
    `SELECT r.id, r.title, r.started_at, r.duration_ms, r.processing_state, r.candidate_id, c.name AS candidate_name
      ${admin ? `, r.kind, r.match_state, r.match_reason, r.processing_error, r.proposed_candidate_id, pc.name AS proposed_candidate_name,
        r.category, r.proposed_category,
        (SELECT e.state FROM call_emails e WHERE e.call_id = r.id ORDER BY e.state = 'cancelled', e.created_at DESC LIMIT 1) AS email_state` : ""}
     FROM call_records r
     LEFT JOIN candidates c ON c.id = r.candidate_id
     ${admin ? "LEFT JOIN candidates pc ON pc.id = r.proposed_candidate_id" : ""}
     WHERE ${where}
     ORDER BY r.started_at DESC NULLS LAST, r.created_at DESC, r.id
     LIMIT ${PAGE_SIZE} OFFSET $${params.length + 1}`,
    [...params, (page - 1) * PAGE_SIZE],
  );

  return NextResponse.json({
    isAdmin: admin,
    page,
    pageSize: PAGE_SIZE,
    total: count?.total ?? 0,
    ...(waiting && { unmatchedTotal: waiting.total }),
    calls: rows.map((row) => ({
      id: row.id,
      title: row.title,
      startedAt: row.started_at,
      durationMs: Number(row.duration_ms),
      processingState: row.processing_state,
      candidateId: row.candidate_id,
      candidateName: row.candidate_name,
      ...(admin && {
        kind: row.kind,
        matchState: row.match_state,
        matchReason: row.match_reason,
        processingError: row.processing_error,
        proposedCandidateId: row.proposed_candidate_id,
        proposedCandidateName: row.proposed_candidate_name,
        emailState: row.email_state,
        category: row.category,
        proposedCategory: row.proposed_category,
      }),
    })),
  }, { headers: PRIVATE_HEADERS });
}
