import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, DESTRUCTIVE_MANAGER_ROLES, hasRole, requireCurrentUser } from "@/lib/auth";
import { VOLUNTARY_ANSWERS, type VoluntaryAnswersNeeded } from "@/lib/voluntaryAnswers";
import { query } from "@/server/db/neon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const fields = VOLUNTARY_ANSWERS.map(item => item.field);
const missing = fields.map(field => `CASE WHEN btrim(COALESCE(c.${field},''))='' THEN '${field}' END`).join(",");

// Which candidates with open tickets have no saved voluntary answer. The saved
// answers themselves never leave the profile through this route.
export async function GET() {
  const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  try {
    const rows = await query<VoluntaryAnswersNeeded>(`SELECT c.id AS "candidateId",c.name AS "candidateName",
        array_remove(ARRAY[${missing}]::text[],NULL) AS missing,count(a.id)::int AS "openTickets"
      FROM candidates c JOIN applications a ON a.candidate_id=c.id
      WHERE COALESCE(a.application_stage,a.ae_stage)='ready_for_application'
        AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
        AND ($2::boolean OR a.assigned_to_user_id=$1)
        AND (${fields.map(field => `btrim(COALESCE(c.${field},''))=''`).join(" OR ")})
      GROUP BY c.id ORDER BY count(a.id) DESC,c.name,c.id LIMIT 200`,
    [context.user.id, hasRole(context.profile, DESTRUCTIVE_MANAGER_ROLES)]);
    return NextResponse.json({ candidates: rows }, { headers });
  } catch {
    return NextResponse.json({ error: "Voluntary answers are temporarily unavailable" }, { status: 500, headers });
  }
}
