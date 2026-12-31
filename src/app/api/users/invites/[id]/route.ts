import { NextRequest, NextResponse } from "next/server";
import { requireAccount } from "@/server/auth/staffAccounts";
import { queryOne } from "@/server/db/neon";
import { recordAuditEvent } from "@/server/repositories/auditLogRepository";

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const { context, response } = await requireAccount(["admin"]);
  if (response) return response;
  const row = await queryOne(
    "UPDATE staff_account_tokens SET used_at = now() WHERE id::text = $1 AND purpose = 'invite' AND used_at IS NULL RETURNING id",
    [params.id],
  );
  if (row) {
    await recordAuditEvent({
      actor_user_id: context!.profile.user_id, actor_email: context!.profile.email, action: "user.invite_cancelled",
      entity_type: "profile", metadata: { invite_id: params.id },
    });
  }
  return row ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Invite not found." }, { status: 404 });
}
