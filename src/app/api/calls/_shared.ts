// Shared by the staff call routes. Visibility itself lives only in src/lib/calls/access.ts.
import { NextResponse } from "next/server";
import { ALL_USER_ROLES, requireCurrentUser } from "@/lib/auth";
import { canViewCall, isCallAdmin, type CallViewer } from "@/lib/calls/access";
import { recordAuditEvent } from "@/server/repositories/aiAdminAuditRepository";

export const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export const callNotFound = () => NextResponse.json({ error: "Call not found." }, { status: 404, headers: PRIVATE_HEADERS });

export async function requireCallViewer() {
  const { context, response } = await requireCurrentUser(ALL_USER_ROLES);
  if (response || !context) {
    return { response: response ?? NextResponse.json({ error: "Authentication required" }, { status: 401 }), viewer: null, context: null };
  }
  const viewer: CallViewer = { userId: context.user.id, role: context.profile.role, roleVariant: context.profile.role_variant };
  return { response: null, viewer, context };
}

/** Admin-only change to one call. A call the caller may not see stays a 404. */
export async function requireCallAdmin(callId: string) {
  const session = await requireCallViewer();
  if (session.response) return session;
  if (!isCallAdmin(session.viewer)) {
    const response = (await canViewCall(session.viewer, callId))
      ? NextResponse.json({ error: "Permission denied" }, { status: 403 })
      : callNotFound();
    return { response, viewer: null, context: null };
  }
  if (!isUuid(callId)) return { response: callNotFound(), viewer: null, context: null };
  return session;
}

export function auditCall(
  context: { user: { id: string; email: string | null } },
  action: string,
  metadata: Record<string, unknown>,
) {
  return recordAuditEvent({ actorUserId: context.user.id, actorEmail: context.user.email, action, metadata });
}
