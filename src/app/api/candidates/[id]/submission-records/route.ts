import { NextResponse } from "next/server";
import { ALL_USER_ROLES, MASTER_DATA_MANAGER_ROLES, requireCurrentUser } from "@/lib/auth";
import { assertStaffOperatorOrigin } from "@/app/api/browser-worker/v2/_http";
import { SUBMISSION_RESOLUTIONS, SUBMISSION_UUID, type SubmissionResolution } from "@/lib/submissionRecords";
import { listCandidateSubmissionRecords, rejectSubmissionAnswer } from "@/server/services/submissionRecordService";
import { DismissalMigrationMissing } from "@/server/services/submissionSchema";
import { approveSubmissionAnswer } from "@/server/services/candidateApplicationFactsService";

export const dynamic = "force-dynamic";
export async function GET(request: Request, { params }: { params: { id: string } }) {
  const { response } = await requireCurrentUser(ALL_USER_ROLES);
  if (response) return response;
  if (!SUBMISSION_UUID.test(params.id)) return NextResponse.json({ error: "Candidate not found." }, { status: 404 });
  const search = new URL(request.url).searchParams;
  const status = search.get("status") ?? "all";
  if (status !== "all" && status !== "pending" && status !== "verified") {
    return NextResponse.json({ error: "Invalid review status." }, { status: 400 });
  }
  const page = Number(search.get("page") || 1), pageSize = Number(search.get("pageSize") || 25), q = search.get("q")?.trim() || "";
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100 || q.length > 200) return NextResponse.json({ error: "Invalid record filters." }, { status: 400 });
  try {
    const result = await listCandidateSubmissionRecords(params.id, q, page, pageSize, status);
    return result ? NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } }) : NextResponse.json({ error: "Candidate not found." }, { status: 404 });
  } catch { return NextResponse.json({ error: "Could not load submission records." }, { status: 500 }); }
}

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const { context, response } = await requireCurrentUser(MASTER_DATA_MANAGER_ROLES);
  if (response) return response;
  try { assertStaffOperatorOrigin(request); }
  catch { return NextResponse.json({ error: "Same-origin operator request required." }, { status: 403 }); }
  const body = await request.json().catch(() => null);
  if (!context || !SUBMISSION_UUID.test(params.id) || typeof body?.recordId !== "string" ||
      !SUBMISSION_UUID.test(body.recordId) || !["approve", "reject"].includes(body.action) ||
      (body.resolution !== undefined && (body.action !== "approve" || !SUBMISSION_RESOLUTIONS.includes(body.resolution)))) {
    return NextResponse.json({ error: "Invalid review request." }, { status: 400 });
  }
  try {
    const result = body.action === "approve"
      ? await approveSubmissionAnswer(params.id, body.recordId, context.profile.user_id, body.resolution as SubmissionResolution | undefined)
      : await rejectSubmissionAnswer(params.id, body.recordId, context.profile.user_id) ? "removed" : "unavailable";
    if (typeof result === "object") return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
    if (result === "unavailable") return NextResponse.json({ error: "This record is no longer pending. Refresh to see recent reviews." }, { status: 409 });
    if (result === "invalid") return NextResponse.json({ error: "This entry has no usable answer for the library." }, { status: 422 });
    if (result === "conflict") return NextResponse.json({
      error: "Could not verify this entry. The answer library changed or is full. Refresh and try again.",
    }, { status: 409 });
    return NextResponse.json({ result }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    if (cause instanceof DismissalMigrationMissing) {
      return NextResponse.json({ error: "Removing entries is not available until database migration 185 is applied." }, { status: 503 });
    }
    return NextResponse.json({ error: "Could not review this entry. Refresh and try again." }, { status: 500 });
  }
}
