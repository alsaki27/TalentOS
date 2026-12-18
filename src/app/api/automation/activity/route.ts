import { NextRequest, NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import {
  ACTIVITY_DEFAULT_LIMIT,
  ACTIVITY_MAX_LIMIT,
  isUuid,
  listAutomationActivity,
} from "@/server/services/automationActivity";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function bad(error: string) {
  return NextResponse.json({ error }, { status: 400, headers: NO_STORE });
}

export async function GET(request: NextRequest) {
  const { response } = await requireCurrentUser(["admin", "manager", "application_engineer"]);
  if (response) return response;
  const params = request.nextUrl.searchParams;
  const applicationId = params.get("applicationId");
  const candidateId = params.get("candidateId");
  if (applicationId !== null && !isUuid(applicationId)) return bad("applicationId must be a UUID.");
  if (candidateId !== null && !isUuid(candidateId)) return bad("candidateId must be a UUID.");
  let limit = ACTIVITY_DEFAULT_LIMIT;
  const rawLimit = params.get("limit");
  if (rawLimit !== null) {
    if (!/^\d+$/.test(rawLimit)) return bad(`limit must be an integer from 1 to ${ACTIVITY_MAX_LIMIT}.`);
    limit = Number(rawLimit);
    if (limit < 1 || limit > ACTIVITY_MAX_LIMIT) return bad(`limit must be an integer from 1 to ${ACTIVITY_MAX_LIMIT}.`);
  }
  try {
    const events = await listAutomationActivity({ applicationId, candidateId, limit });
    return NextResponse.json({ events }, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: "Automation activity is unavailable." }, { status: 503, headers: NO_STORE });
  }
}
