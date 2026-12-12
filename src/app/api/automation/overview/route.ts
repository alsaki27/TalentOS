import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { buildAutomationOverview } from "@/server/services/automationOverview";
import { listAutomationControlStates, isAiApplyPaused } from "@/server/services/automationControls";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  const { response } = await requireCurrentUser(["admin", "manager", "application_engineer"]);
  if (response) return response;
  try {
    const overview = await buildAutomationOverview({
      controls: listAutomationControlStates,
      paused: isAiApplyPaused,
    });
    return NextResponse.json(overview, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: "Automation overview is unavailable." }, { status: 503, headers: NO_STORE });
  }
}
