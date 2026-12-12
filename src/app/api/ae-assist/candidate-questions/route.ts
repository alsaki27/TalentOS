import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, DESTRUCTIVE_MANAGER_ROLES, hasRole, requireCurrentUser } from "@/lib/auth";
import { listCandidateQuestionFollowups } from "@/server/services/aiApplyAgents/candidateQuestionLoop";

export const dynamic = "force-dynamic";

export async function GET() {
  const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  try {
    const followups = await listCandidateQuestionFollowups(context!.user.id,
      hasRole(context!.profile, DESTRUCTIVE_MANAGER_ROLES));
    return NextResponse.json({ followups }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Candidate question follow-ups are temporarily unavailable." }, { status: 503 });
  }
}
