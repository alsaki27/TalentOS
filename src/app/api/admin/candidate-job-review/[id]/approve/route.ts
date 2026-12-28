import { NextRequest, NextResponse } from "next/server";
import { requireCurrentUser, CANDIDATE_JOB_REVIEW_ROLES } from "@/lib/auth";
import { approveReviewItem } from "@/server/services/candidateJobReviewQueueService";
import { TicketWarningError } from "@/server/services/ticketGate";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireCurrentUser(CANDIDATE_JOB_REVIEW_ROLES);
  if (auth.response) return auth.response;
  try {
    const body = await request.json().catch(() => ({}));
    const result = await approveReviewItem(params.id, auth.context.profile.user_id, body?.warning_signature);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof TicketWarningError) return NextResponse.json(error.body(), { status: 409 });
    console.error("[candidate-job-review] Approve failed:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not approve this item." }, { status: 400 });
  }
}
