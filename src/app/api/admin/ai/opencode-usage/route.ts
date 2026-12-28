import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { sanitizeApiError } from "@/lib/utils";
import { checkOpenCodeUsage, listOpenCodeUsage } from "@/server/services/openCodeUsageService";

export const dynamic = "force-dynamic";

export async function GET() {
  const { response } = await requireCurrentUser(["admin"]);
  if (response) return response;
  try {
    return NextResponse.json({ keys: await listOpenCodeUsage() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  }
}

/** "Check now". */
export async function POST() {
  const { response } = await requireCurrentUser(["admin"]);
  if (response) return response;
  try {
    await checkOpenCodeUsage();
    return NextResponse.json({ keys: await listOpenCodeUsage() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  }
}
