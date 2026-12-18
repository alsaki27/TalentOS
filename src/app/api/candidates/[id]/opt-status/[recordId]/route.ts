import { NextRequest, NextResponse } from "next/server";
import { MASTER_DATA_MANAGER_ROLES, requireCurrentUser } from "@/lib/auth";
import { optTrackerFromRow, parseCandidateOptStatusData, parseOptTracker } from "@/lib/candidateOptStatus";
import { logActivity } from "@/lib/activity";
import { notifyTeamOfOptApproval } from "@/lib/candidateOptStatusNotifications";
import { backgroundDispatch } from "@/server/lib/waitUntil";
import { queryOne } from "@/server/db/neon";
import { optTrackingEnabled } from "@/lib/candidateCitizenship";
import { CANDIDATE_IS_CITIZEN_SQL, findCandidateOptProfile } from "@/server/repositories/candidatesRepository";
import { optStatusEntries, optStatusRecord } from "@/server/repositories/candidateOptStatusRepository";
import { isMissingPostgresColumn } from "@/server/db/schemaCompatibility";

const eligibleCandidate = `SELECT 1 FROM candidates c WHERE c.id = $2
  AND ${CANDIDATE_IS_CITIZEN_SQL} IS NOT TRUE FOR SHARE OF c`;

function recordActivity(userId: string, candidateId: string, recordId: string, country: string, action: "updated" | "deleted"): void {
  backgroundDispatch(logActivity({
    userId,
    type: action === "deleted" ? "delete" : "update",
    description: `${action === "updated" ? "Updated" : "Deleted"} ${country} OPT tracker`,
    entityType: "candidate_opt_status",
    entityId: candidateId,
    metadata: { candidate_id: candidateId, opt_record_id: recordId, country },
  }));
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string; recordId: string } }) {
  const { context, response } = await requireCurrentUser(MASTER_DATA_MANAGER_ROLES);
  if (response) return response;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const version = Number(body?.version);
  if (!Number.isSafeInteger(version) || version < 1) {
    return NextResponse.json({ error: "A valid record version is required." }, { status: 400 });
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
    const assignments = entries.map(({ column }, index) => `${column} = $${index + 4}`);
    const values = entries.map(({ value }) => value);
    const row = await queryOne<Record<string, unknown>>(
      `UPDATE candidate_opt_status
          SET ${assignments.join(", ")}, version = version + 1, updated_at = now()
        WHERE id = $1 AND candidate_id = $2 AND version = $3
          AND EXISTS (${eligibleCandidate})
        RETURNING *`,
      [params.recordId, params.id, version, ...values],
    );
    if (!row) {
      const exists = await queryOne(
        "SELECT id FROM candidate_opt_status WHERE id = $1 AND candidate_id = $2",
        [params.recordId, params.id],
      );
      return exists
        ? NextResponse.json({ error: "This record changed elsewhere. Reload it before saving to avoid overwriting another edit." }, { status: 409 })
        : NextResponse.json({ error: "OPT status record not found." }, { status: 404 });
    }
    const record = optStatusRecord(row);
    recordActivity(context!.profile.user_id, params.id, record.id, record.tracker.country, "updated");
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
    return NextResponse.json({ ...record, ...(notificationWarning ? { notificationWarning } : {}) });
  } catch (error: any) {
    if (isMissingPostgresColumn(error, "tracker_type")) {
      return NextResponse.json({ error: "Multiple OPT trackers require database migration 158." }, { status: 503 });
    }
    console.error("[Candidate OPT Status API] Update failed:", error?.message ?? error);
    return NextResponse.json({ error: "Could not save OPT status." }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string; recordId: string } }) {
  const { context, response } = await requireCurrentUser(MASTER_DATA_MANAGER_ROLES);
  if (response) return response;

  try {
    const candidate = await findCandidateOptProfile(params.id);
    if (!candidate) return NextResponse.json({ error: "Candidate not found." }, { status: 404 });
    if (!optTrackingEnabled(candidate.is_citizen)) {
      return NextResponse.json({ error: "OPT tracking is disabled for candidates marked as citizens." }, { status: 403 });
    }
    const deleted = await queryOne<Record<string, unknown>>(
      `DELETE FROM candidate_opt_status WHERE id = $1 AND candidate_id = $2
         AND EXISTS (${eligibleCandidate}) RETURNING *`,
      [params.recordId, params.id],
    );
    if (!deleted) return NextResponse.json({ error: "OPT status record not found." }, { status: 404 });
    recordActivity(context!.profile.user_id, params.id, params.recordId, optTrackerFromRow(deleted).country, "deleted");
    return NextResponse.json({ ok: true });
  } catch (error: any) {
    console.error("[Candidate OPT Status API] Delete failed:", error?.message ?? error);
    return NextResponse.json({ error: "Could not delete OPT status." }, { status: 500 });
  }
}
