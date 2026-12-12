import { NextResponse } from "next/server";
import { dispatchAiApplyOutbox } from "@/server/services/aiApplyAgents/aiApplyOutboxDispatcher";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await dispatchAiApplyOutbox();
    return NextResponse.json({ status: "ok", ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("[ai-apply-agents] Scheduled outbox dispatch failed.");
    return NextResponse.json({ error: "Could not dispatch AI Apply outbox work." }, { status: 503 });
  }
}
