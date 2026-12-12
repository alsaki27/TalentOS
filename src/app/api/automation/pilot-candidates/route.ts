import { NextRequest, NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { recordAuditEvent } from "@/server/repositories/aiAdminAuditRepository";
import { AutomationControlError, addPilotCandidate, listPilotCandidates } from "@/server/services/automationControls";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const fail = (error: string, status: number, code?: string) =>
  NextResponse.json(code ? { error, code } : { error }, { status, headers: NO_STORE });

export async function GET() {
  const { response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  const candidates = await listPilotCandidates();
  return NextResponse.json({ candidates: candidates ?? [] }, { headers: NO_STORE });
}

export async function POST(request: NextRequest) {
  const { context, response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  let body: unknown;
  try { body = await request.json(); } catch { return fail("Invalid JSON body.", 400); }
  const { candidateId, note, reason } = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (typeof candidateId !== "string" || !UUID.test(candidateId)) return fail("candidateId must be a UUID.", 400);
  if (note !== undefined && note !== null && (typeof note !== "string" || note.length > 300)) return fail("note must be at most 300 characters.", 400);
  const trimmed = typeof reason === "string" ? reason.trim() : "";
  if (trimmed.length < 3 || trimmed.length > 300) return fail("Reason must be 3 to 300 characters.", 400, "invalid_reason");
  try {
    const candidate = await addPilotCandidate(candidateId.toLowerCase(), typeof note === "string" && note.trim() ? note.trim() : null,
      context!.profile.user_id);
    await recordAuditEvent({
      actorUserId: context!.profile.user_id, actorEmail: context!.profile.email ?? null,
      action: "automation_pilot_changed", metadata: { change: "added", candidateId: candidate.candidateId, reason: trimmed },
    });
    return NextResponse.json({ candidate }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof AutomationControlError) return fail(error.message, error.status, error.code);
    return fail("Could not add the pilot candidate.", 503);
  }
}
