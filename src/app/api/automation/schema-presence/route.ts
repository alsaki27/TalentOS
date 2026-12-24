import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { readAiApplySchemaPresence } from "@/server/services/aiApplySchemaPresence";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  const { response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  try {
    return NextResponse.json(await readAiApplySchemaPresence(), { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: "The database catalog could not be read." }, { status: 503, headers: NO_STORE });
  }
}
