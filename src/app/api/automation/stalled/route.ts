import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { readStalledSummary } from "@/server/services/stalledTickets";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  const { response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  try {
    return NextResponse.json(await readStalledSummary(), { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: "Stopped ticket totals are unavailable." }, { status: 503, headers: NO_STORE });
  }
}
