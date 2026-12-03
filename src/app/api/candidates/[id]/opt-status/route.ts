import { NextRequest, NextResponse } from "next/server";
import { MASTER_DATA_MANAGER_ROLES, requireCurrentUser } from "@/lib/auth";
import { parseCandidateOptStatusData, parseOptTracker } from "@/lib/candidateOptStatus";
import { logActivity } from "@/lib/activity";
import { notifyTeamOfOptApproval } from "@/lib/candidateOptStatusNotifications";
import { backgroundDispatch } from "@/server/lib/waitUntil";
import { query, queryOne } from "@/server/db/neon";
import { optTrackingEnabled } from "@/lib/candidateCitizenship";
import { CANDIDATE_IS_CITIZEN_SQL, findCandidateOptProfile } from "@/server/repositories/candidatesRepository";
import { optStatusEntries, optStatusRecord } from "@/server/repositories/candidateOptStatusRepository";
import { isMissingPostgresColumn } from "@/server/db/schemaCompatibility";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const { response } = await requireCurrentUser();
  if (response) return response;

  try {
    const candidate = await findCandidateOptProfile(params.id);
    if (!candidate) return NextResponse.json({ error: "Candidate not found." }, { status: 404 });
    if (!optTrackingEnabled(candidate.is_citizen)) {
      return NextResponse.json({ error: "OPT tracking is disabled for candidates marked as citizens." }, { status: 403 });
    }
    const rows = await query<Record<string, unknown>>(
      "SELECT * FROM candidate_opt_status WHERE candidate_id = $1 ORDER BY created_at, id",
      [params.id],
    );
    return NextResponse.json(rows.map(optStatusRecord), {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (error: any) {
    console.error("[Candidate OPT Status API] Load failed:", error?.message ?? error);
    return NextResponse.json({ error: "Could not load OPT status." }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const { context, response } = await requireCurrentUser(MASTER_DATA_MANAGER_ROLES);
  if (response) return response;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const parsed = parseCandidateOptStatusData(body?.data);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const settings = parseOptTracker(body?.tracker);
  if (!settings.ok) return NextResponse.json({ error: settings.error }, { status: 400 });

  try {
    const candidate = await findCandidateOptProfile(params.id);
    if (!candidate) return NextResponse.json({ error: "Candidate not found." }, { status: 404 });
    if (!optTrackingEnabled(candidate.is_citizen)) {
      return NextResponse.json({ error: "OPT tracking is disabled for candidates marked as citizens." }, { status: 403 });
    }
    const entries = optStatusEntries(parsed.data, body.tracker === undefined ? undefined : settings.tracker);
    const columns = entries.map(({ column }) => column);
    const values = entries.map(({ value }) => value);
    const placeholders = values.map((_, index) => `$${index + 2}`);
    const row = await queryOne<Record<string, unknown>>(
      `INSERT INTO candidate_opt_status (candidate_id, ${columns.join(", ")})
       SELECT c.id, ${placeholders.join(", ")} FROM candidates c
       WHERE c.id = $1 AND ${CANDIDATE_IS_CITIZEN_SQL} IS NOT TRUE
       FOR SHARE OF c
       RETURNING *`,
      [params.id, ...values],
    );
    if (!row) return NextResponse.json({ error: "OPT tracking availability changed. Reload the candidate profile." }, { status: 409 });
    const record = optStatusRecord(row);
    backgroundDispatch(logActivity({
      userId: context!.profile.user_id,
      type: "create",
      description: `Added ${record.tracker.country} OPT tracker`,
      entityType: "candidate_opt_status",
      entityId: params.id,
      metadata: { candidate_id: params.id, opt_record_id: record.id, country: record.tracker.country },
    }));
    let notificationWarning: string | undefined;
    const approvalDate = parsed.data.approvalDate;
    if (approvalDate) {
      try {
        await notifyTeamOfOptApproval({ candidateId: candidate.id, candidateName: candidate.name, approvalDate, tracker: record.tracker });
      } catch (notificationError: any) {
        console.error("[Candidate OPT Status API] Team notification failed:", notificationError?.message ?? notificationError);
        notificationWarning = "OPT status was saved, but the team notification could not be delivered.";
      }
    }
    return NextResponse.json({ ...record, ...(notificationWarning ? { notificationWarning } : {}) }, { status: 201 });
  } catch (error: any) {
    if (isMissingPostgresColumn(error, "tracker_type") || error?.constraint === "candidate_opt_status_candidate_id_key") {
      return NextResponse.json({ error: "Multiple OPT trackers require database migration 158." }, { status: 503 });
    }
    console.error("[Candidate OPT Status API] Create failed:", error?.message ?? error);
    return NextResponse.json({ error: "Could not create OPT status." }, { status: 500 });
  }
}
