import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { getAgentScorecard } from "@/server/services/aiApplyAgents/agentScorecard";

export const dynamic = "force-dynamic";

export async function GET() {
  const { response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  try {
    return NextResponse.json(await getAgentScorecard(), { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "The agent scorecard is unavailable." }, { status: 503 });
  }
}
