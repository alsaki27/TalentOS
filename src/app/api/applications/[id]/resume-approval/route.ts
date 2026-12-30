// GET  -> does the saved résumé of this ticket still need approving?
// POST -> a staff member confirms the saved résumé and approves its PDF. The stage does not change.

import { NextRequest, NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { museNumberFromName } from "@/lib/museQueue";
import {
  approveEvidenceResumeForApplication, findResumeApprovalDetails,
  ResumeReleaseChangedError, ResumeReleaseError,
} from "@/server/services/resumeEvidenceReleaseService";

type Context = { params: { id: string } };

export async function GET(_req: NextRequest, { params }: Context) {
  const { response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  const details = await findResumeApprovalDetails(params.id);
  if (!details || details.status === "approved") return NextResponse.json({ needsApproval: false });
  return NextResponse.json({
    needsApproval: true, revision: details.revision, updating: details.pdf_refresh_state === "pending",
  });
}

export async function POST(req: NextRequest, { params }: Context) {
  const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  if (museNumberFromName(context!.profile.display_name || context!.profile.email || "")) {
    return NextResponse.json({ error: "A staff member has to approve the edited résumé." }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  if (typeof body?.revision !== "string") {
    return NextResponse.json({ error: "Confirm the current saved résumé." }, { status: 400 });
  }
  const details = await findResumeApprovalDetails(params.id);
  if (!details) return NextResponse.json({ error: "This ticket has no saved résumé to approve." }, { status: 409 });
  try {
    await approveEvidenceResumeForApplication(params.id, context!.profile.user_id, details.stage, body.revision);
    return NextResponse.json({ needsApproval: false });
  } catch (error) {
    if (error instanceof ResumeReleaseChangedError || error instanceof ResumeReleaseError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
