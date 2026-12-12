import { NextRequest, NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { recordAuditEvent } from "@/server/repositories/aiAdminAuditRepository";
import { AutomationControlError, setAutomationControl } from "@/server/services/automationControls";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };
const fail = (error: string, status: number, code?: string) =>
  NextResponse.json(code ? { error, code } : { error }, { status, headers: NO_STORE });

export async function POST(request: NextRequest) {
  const { context, response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  let body: unknown;
  try { body = await request.json(); } catch { return fail("Invalid JSON body.", 400); }
  const { paused, reason } = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (typeof paused !== "boolean") return fail("paused must be true or false.", 400);
  const trimmed = typeof reason === "string" ? reason.trim() : "";
  if (trimmed.length < 3 || trimmed.length > 300) return fail("Reason must be 3 to 300 characters.", 400, "invalid_reason");
  try {
    await setAutomationControl("ai_apply_pause_all", paused, trimmed, context!.profile.user_id);
    await recordAuditEvent({
      actorUserId: context!.profile.user_id, actorEmail: context!.profile.email ?? null,
      action: "automation_pause_changed", metadata: { paused, reason: trimmed },
    });
    return NextResponse.json({ paused }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof AutomationControlError) return fail(error.message, error.status, error.code);
    return fail("Could not change the pause state.", 503);
  }
}
