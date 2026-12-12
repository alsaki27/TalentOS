import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { listAutomationControlStates } from "@/server/services/automationControls";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  const { response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  const controls = await listAutomationControlStates();
  return NextResponse.json({ controls }, { headers: NO_STORE });
}
