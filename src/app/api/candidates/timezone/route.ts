import { NextRequest, NextResponse } from "next/server";
import { ALL_USER_ROLES, requireCurrentUser } from "@/lib/auth";
import { resolveLocationTimezone } from "@/server/services/locationTimezoneService";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { response } = await requireCurrentUser(ALL_USER_ROLES);
  if (response) return response;
  const location = req.nextUrl.searchParams.get("location") ?? "";
  if (location.length > 300) return NextResponse.json({ error: "Location is too long." }, { status: 400 });
  try {
    return NextResponse.json(await resolveLocationTimezone(location), { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Timezone lookup is unavailable. Try again." }, { status: 503 });
  }
}
