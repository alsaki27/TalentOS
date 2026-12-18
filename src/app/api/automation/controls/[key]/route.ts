import { NextRequest, NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { recordAuditEvent } from "@/server/repositories/aiAdminAuditRepository";
import {
  AUTOMATION_CONTROL_KEYS, AutomationControlError, setAutomationControl,
} from "@/server/services/automationControls";
import type { AutomationControlKey } from "@/lib/automationTypes";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };
const fail = (error: string, status: number, code?: string) =>
  NextResponse.json(code ? { error, code } : { error }, { status, headers: NO_STORE });

export async function PUT(request: NextRequest, { params }: { params: Promise<{ key: string }> | { key: string } }) {
  const { context, response } = await requireCurrentUser(["admin", "manager"]);
  if (response) return response;
  const { key } = await params;
  if (!(AUTOMATION_CONTROL_KEYS as readonly string[]).includes(key)) return fail("Unknown automation control.", 404);
  let body: unknown;
  try { body = await request.json(); } catch { return fail("Invalid JSON body.", 400); }
  const { enabled, reason } = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (typeof enabled !== "boolean") return fail("enabled must be true or false.", 400);
  const trimmed = typeof reason === "string" ? reason.trim() : "";
  if (trimmed.length < 3 || trimmed.length > 300) return fail("Reason must be 3 to 300 characters.", 400, "invalid_reason");
  try {
    const control = await setAutomationControl(key as AutomationControlKey, enabled, trimmed, context!.profile.user_id);
    await recordAuditEvent({
      actorUserId: context!.profile.user_id, actorEmail: context!.profile.email ?? null,
      action: key === "ai_apply_pause_all" ? "automation_pause_changed" : "automation_control_changed",
      metadata: { key, enabled, reason: trimmed },
    });
    return NextResponse.json({ control }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof AutomationControlError) return fail(error.message, error.status, error.code);
    return fail("Could not change the automation control.", 503);
  }
}
