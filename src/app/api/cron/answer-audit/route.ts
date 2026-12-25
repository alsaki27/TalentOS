import { NextResponse } from "next/server";
import { runAnswerAuditSweep } from "@/server/services/aiApplyAgents/answerAuditorService";
import { isAiApplyPaused, isAutomationEffective } from "@/server/services/automationControls";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    if (process.env.AI_APPLY_AGENTS_ENABLED !== "true" || await isAiApplyPaused() ||
        !await isAutomationEffective("ai_apply_agent_dispatcher")) {
      return NextResponse.json({ status: "disabled", checked: 0 }, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ status: "ok", ...await runAnswerAuditSweep() }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("[answer-audit] Sweep failed.");
    return NextResponse.json({ error: "Could not audit saved answers." }, { status: 503 });
  }
}
