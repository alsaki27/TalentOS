import { NextRequest, NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { recordAuditEvent } from "@/server/repositories/aiAdminAuditRepository";
import { AutomationControlError, removePilotCandidate } from "@/server/services/automationControls";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const fail = (error: string, status: number, code?: string) =>
  NextResponse.json(code ? { error, code } : { error }, { status, headers: NO_STORE });

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ candidateId: string }> | { candidateId: string } }) {
  const { context, response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  const { candidateId } = await params;
  if (!UUID.test(candidateId)) return fail("candidateId must be a UUID.", 400);
  let body: unknown;
  try { body = await request.json(); } catch { return fail("Invalid JSON body.", 400); }
  const { reason } = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const trimmed = typeof reason === "string" ? reason.trim() : "";
  if (trimmed.length < 3 || trimmed.length > 300) return fail("Reason must be 3 to 300 characters.", 400, "invalid_reason");
  try {
    const removed = await removePilotCandidate(candidateId.toLowerCase());
    if (!removed) return fail("Pilot candidate not found.", 404);
    await recordAuditEvent({
      actorUserId: context!.profile.user_id, actorEmail: context!.profile.email ?? null,
      action: "automation_pilot_changed", metadata: { change: "removed", candidateId: candidateId.toLowerCase(), reason: trimmed },
    });
    return NextResponse.json({ removed: true }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof AutomationControlError) return fail(error.message, error.status, error.code);
    return fail("Could not remove the pilot candidate.", 503);
  }
}
