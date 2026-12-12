import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { buildPilotReadiness } from "@/server/services/automationReadiness";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  const { response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  try {
    return NextResponse.json(await buildPilotReadiness(), { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: "Pilot readiness is unavailable." }, { status: 503, headers: NO_STORE });
  }
}
