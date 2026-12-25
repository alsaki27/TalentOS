import { NextRequest, NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { decideAiApplyAgentSuggestion } from "@/server/services/aiApplyAgents/aiApplySuggestions";
import { listGapBriefs } from "@/server/services/aiApplyAgents/gapFinderService";
import { queryOne } from "@/server/db/neon";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET() {
  const { response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  try {
    return NextResponse.json({ briefs: await listGapBriefs() }, { headers });
  } catch {
    return NextResponse.json({ error: "Recurring stops are temporarily unavailable." }, { status: 503 });
  }
}

/** `accepted` means a fix is being built, `rejected` that it is not worth one. */
export async function PATCH(request: NextRequest) {
  const { context, response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  const body = await request.json().catch(() => null);
  if (!body || typeof body.id !== "string" || !UUID.test(body.id) || !["accepted", "rejected"].includes(body.decision))
    return NextResponse.json({ error: "Invalid decision." }, { status: 400 });
  try {
    const gap = await queryOne<{ id: string }>(
      "SELECT id FROM ai_apply_agent_suggestions WHERE id=$1::uuid AND kind='adapter_gap'", [body.id]);
    if (!gap || !await decideAiApplyAgentSuggestion({ suggestionId: body.id, status: body.decision, decidedBy: context!.profile.user_id }))
      return NextResponse.json({ error: "This brief is no longer open." }, { status: 404 });
    return NextResponse.json({ status: "saved" }, { headers });
  } catch {
    return NextResponse.json({ error: "Could not save the decision." }, { status: 503 });
  }
}
