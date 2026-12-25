import { NextResponse } from "next/server";
import { autoRollBackPrompts } from "@/server/services/aiApplyAgents/promptVersioning";

export const dynamic = "force-dynamic";

// Restoring a version needs no model and is safe while AI Apply is paused.
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await autoRollBackPrompts();
    if (result.rolledBack.length) console.log("[prompt-rollback]", result.rolledBack.join(","));
    return NextResponse.json({ status: "ok", ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("[prompt-rollback] Check failed.");
    return NextResponse.json({ error: "Could not check prompt versions." }, { status: 503 });
  }
}
