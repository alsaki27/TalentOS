import { NextRequest, NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { listStalledTickets } from "@/server/services/stalledTickets";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  const { response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  const after = new URL(request.url).searchParams.get("after");
  if (after !== null && !UUID.test(after)) {
    return NextResponse.json({ error: "Invalid cursor." }, { status: 400, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await listStalledTickets(after), { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: "Stopped tickets are unavailable." }, { status: 503, headers: NO_STORE });
  }
}
