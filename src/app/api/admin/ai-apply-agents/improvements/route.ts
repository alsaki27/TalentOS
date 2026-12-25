import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { getImprovementReport } from "@/server/services/aiApplyAgents/improvementReport";

export const dynamic = "force-dynamic";

export async function GET() {
  const { response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  try {
    return NextResponse.json(await getImprovementReport(), { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "The improvement report is unavailable." }, { status: 503 });
  }
}
