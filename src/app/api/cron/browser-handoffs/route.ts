import { NextResponse } from "next/server";
import { queryOne } from "@/server/db/neon";
import { expireHandoffs } from "@/server/services/browserHandoffService";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    // Expiry only closes existing work. Keep it running during pause/hard-off,
    // while remaining harmless in environments without the handoff migrations.
    const schema = await queryOne<{ installed: boolean }>(`SELECT
      to_regclass('browser_handoff_tickets') IS NOT NULL
      AND to_regclass('browser_handoff_events') IS NOT NULL
      AND to_regclass('browser_worker_queue_jobs') IS NOT NULL
      AND to_regclass('browser_worker_queue_workers') IS NOT NULL AS installed`);
    if (!schema?.installed) {
      return NextResponse.json({ status: "skipped", skipped: true }, { headers: { "Cache-Control": "no-store" } });
    }
    await expireHandoffs();
    return NextResponse.json({ status: "ok" });
  } catch {
    console.error("[browser-handoffs] Scheduled handoff expiry failed.");
    return NextResponse.json({ error: "Could not expire browser handoffs." }, { status: 503 });
  }
}
