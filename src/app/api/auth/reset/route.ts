import { NextRequest, NextResponse } from "next/server";
import { hashPassword } from "@/server/auth/crypto";
import { endSessions, featureOff, sha256Hex } from "@/server/auth/staffAccounts";
import { queryOne } from "@/server/db/neon";
import { recordAuditEvent } from "@/server/repositories/auditLogRepository";

export async function POST(req: NextRequest) {
  const off = featureOff();
  if (off) return off;
  const body = await req.json().catch(() => ({}));
  const token = String(body.token ?? "");
  const password = String(body.password ?? "");
  if (!token || password.length < 8) {
    return NextResponse.json({ error: "Use a password of at least 8 characters." }, { status: 400 });
  }
  // Claim the link and set the password in one statement. Following a link sent
  // to the current address also shows that the address receives mail.
  const row = await queryOne<{ user_id: string; email: string }>(
    `WITH claimed AS (
       UPDATE staff_account_tokens SET used_at = now()
        WHERE purpose = 'reset' AND token_hash = $1 AND used_at IS NULL AND expires_at > now()
        RETURNING user_id, email
     )
     UPDATE profiles p
        SET password_hash = $2,
            email_confirmed_at = CASE WHEN lower(p.email) = lower(c.email)
                                      THEN COALESCE(p.email_confirmed_at, now()) ELSE p.email_confirmed_at END,
            updated_at = now()
       FROM claimed c
      WHERE p.user_id = c.user_id AND p.is_active
      RETURNING p.user_id, p.email`,
    [await sha256Hex(token), await hashPassword(password)],
  );
  if (!row) return NextResponse.json({ error: "This link is invalid or has expired. Ask for a new one." }, { status: 400 });
  await endSessions(row.user_id);
  await recordAuditEvent({
    actor_user_id: row.user_id, actor_email: row.email, action: "auth.password_reset",
    entity_type: "profile", entity_id: row.user_id,
  });
  return NextResponse.json({ ok: true });
}
