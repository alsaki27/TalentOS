import { NextResponse } from "next/server";
import { isAutomationEffective } from "@/server/services/automationControls";
import { expireHandoffs } from "@/server/services/browserHandoffService";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    if (process.env.AE_LIVE_HANDOFF_ENABLED !== "true" || !await isAutomationEffective("ae_live_handoff")) {
      return NextResponse.json({ status: "skipped", skipped: true }, { headers: { "Cache-Control": "no-store" } });
    }
    await expireHandoffs();
    return NextResponse.json({ status: "ok" });
  } catch {
    console.error("[browser-handoffs] Scheduled handoff expiry failed.");
    return NextResponse.json({ error: "Could not expire browser handoffs." }, { status: 503 });
  }
}
