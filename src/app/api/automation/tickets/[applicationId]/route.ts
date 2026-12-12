import { NextRequest, NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { isUuid } from "@/server/services/automationActivity";
import { buildTicketJourney, getTicketAssignment } from "@/server/services/automationJourney";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

export async function GET(_request: NextRequest, { params }: { params: Promise<{ applicationId: string }> | { applicationId: string } }) {
  const { context, response } = await requireCurrentUser(["admin", "manager", "application_engineer"]);
  if (response) return response;
  const { applicationId } = await params;
  if (!isUuid(applicationId)) return json({ error: "applicationId must be a UUID." }, 400);
  try {
    const role = context?.profile.role;
    if (role === "application_engineer") {
      const assignment = await getTicketAssignment(applicationId);
      // Unassigned or someone else's ticket looks the same as a missing one to an AE.
      if (!assignment || assignment.assignedToUserId !== context?.profile.user_id) {
        return json({ error: "Ticket not found." }, 404);
      }
    }
    const journey = await buildTicketJourney(applicationId);
    if (!journey) return json({ error: "Ticket not found." }, 404);
    return json({ journey });
  } catch {
    return json({ error: "Ticket journey is unavailable." }, 503);
  }
}
