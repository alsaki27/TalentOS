// POST /api/cron/opencode-usage -> hourly, from worker-entry.mjs.
import { NextResponse } from "next/server";
import { checkOpenCodeUsage } from "@/server/services/openCodeUsageService";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json({ status: "ok", ...await checkOpenCodeUsage() }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("[opencode-usage] Check failed.");
    return NextResponse.json({ error: "Could not check OpenCode limits." }, { status: 503 });
  }
}
