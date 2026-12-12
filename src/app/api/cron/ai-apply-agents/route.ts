import { NextResponse } from "next/server";
import { isAiApplyPaused, isAutomationEffective } from "@/server/services/automationControls";
import { dispatchAiApplyOutbox } from "@/server/services/aiApplyAgents/aiApplyOutboxDispatcher";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (process.env.AI_APPLY_AGENTS_ENABLED !== "true") {
    return NextResponse.json({ status: "disabled", claimed: 0, done: 0, skipped: 0, retried: 0, failed: 0 },
      { headers: { "Cache-Control": "no-store" } });
  }
  try {
    if (await isAiApplyPaused()) {
      return NextResponse.json({ status: "paused", claimed: 0, done: 0, skipped: 0, retried: 0, failed: 0 },
        { headers: { "Cache-Control": "no-store" } });
    }
    if (!await isAutomationEffective("ai_apply_agent_dispatcher")) {
      return NextResponse.json({ status: "disabled", claimed: 0, done: 0, skipped: 0, retried: 0, failed: 0 },
        { headers: { "Cache-Control": "no-store" } });
    }
    const result = await dispatchAiApplyOutbox();
    return NextResponse.json({ status: "ok", ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("[ai-apply-agents] Scheduled outbox dispatch failed.");
    return NextResponse.json({ error: "Could not dispatch AI Apply outbox work." }, { status: 503 });
  }
}
