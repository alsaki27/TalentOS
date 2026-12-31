import { NextRequest, NextResponse } from "next/server";
import { getTeamRoleStorage } from "@/lib/auth";
import { isAssignableTeamRole } from "@/lib/auth-edge";
import { normalizeEmail, requireAccount, validEmail } from "@/server/auth/staffAccounts";
import { sendInvite } from "@/server/auth/staffLinks";
import { query, queryOne } from "@/server/db/neon";
import { recordAuditEvent } from "@/server/repositories/auditLogRepository";

export const dynamic = "force-dynamic";

export async function GET() {
  const { response } = await requireAccount(["admin"]);
  if (response) return response;
  return NextResponse.json(await query(
    `SELECT id, email, details->>'display_name' AS display_name, details->>'role' AS role,
            details->>'role_variant' AS role_variant, expires_at, expires_at <= now() AS expired, created_at
       FROM staff_account_tokens
      WHERE purpose = 'invite' AND used_at IS NULL
      ORDER BY created_at DESC`,
  ));
}

/** Sends a new invite. Sending again to the same address replaces the earlier link. */
export async function POST(req: NextRequest) {
  const { context, response } = await requireAccount(["admin"]);
  if (response) return response;
  const body = await req.json().catch(() => ({}));
  const email = normalizeEmail(body.email);
  const displayName = String(body.display_name ?? "").trim().slice(0, 120);
  if (!validEmail(email) || !displayName) {
    return NextResponse.json({ error: "Name and a valid email are required." }, { status: 400 });
  }
  if (!isAssignableTeamRole(body.role)) {
    return NextResponse.json({ error: "Choose an available team role." }, { status: 400 });
  }
  if (await queryOne("SELECT user_id FROM profiles WHERE lower(email) = $1", [email])) {
    return NextResponse.json({ error: "A user with this email already exists." }, { status: 409 });
  }
  const storage = getTeamRoleStorage(body.role);
  const invite = await sendInvite({
    email, displayName, role: storage.role, roleVariant: storage.role_variant, createdBy: context!.profile.user_id,
  });
  await recordAuditEvent({
    actor_user_id: context!.profile.user_id, actor_email: context!.profile.email, action: "user.invited",
    entity_type: "profile", metadata: { email, role: body.role },
  });
  if (!invite.sent) {
    return NextResponse.json({ error: "The invite was saved but the email could not be sent. Try again." }, { status: 502 });
  }
  return NextResponse.json({ ok: true, id: invite.id }, { status: 201 });
}
