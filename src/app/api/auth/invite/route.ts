import { NextRequest, NextResponse } from "next/server";
import { hashPassword } from "@/server/auth/crypto";
import { featureOff, passwordProblem, sha256Hex } from "@/server/auth/staffAccounts";
import { queryOne } from "@/server/db/neon";
import { recordAuditEvent } from "@/server/repositories/auditLogRepository";

const gone = () => NextResponse.json({ error: "This invite is invalid or has expired. Ask an admin for a new one." }, { status: 400 });

/** With only a token this describes the invite; with a password it accepts it. */
export async function POST(req: NextRequest) {
  const off = featureOff();
  if (off) return off;
  const body = await req.json().catch(() => ({}));
  const token = String(body.token ?? "");
  if (!token) return gone();
  const tokenHash = await sha256Hex(token);

  if (body.password === undefined) {
    const invite = await queryOne<{ email: string; display_name: string }>(
      `SELECT email, details->>'display_name' AS display_name FROM staff_account_tokens
        WHERE purpose = 'invite' AND token_hash = $1 AND used_at IS NULL AND expires_at > now()`,
      [tokenHash],
    );
    return invite ? NextResponse.json(invite) : gone();
  }

  const password = String(body.password);
  const problem = passwordProblem(password);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  // One statement: the invite is spent only when the account is actually created.
  const created = await queryOne<{ user_id: string; email: string }>(
    `WITH invite AS (
       SELECT id, email, details FROM staff_account_tokens i
        WHERE purpose = 'invite' AND token_hash = $1 AND used_at IS NULL AND expires_at > now()
          AND NOT EXISTS (SELECT 1 FROM profiles p WHERE lower(p.email) = i.email)
        FOR UPDATE
     ), claimed AS (
       UPDATE staff_account_tokens t SET used_at = now() FROM invite WHERE t.id = invite.id
     )
     INSERT INTO profiles (user_id, email, display_name, role, role_variant, is_active, password_hash,
                           email_verified, email_confirmed_at, updated_at)
     SELECT $2, email, details->>'display_name', details->>'role', details->>'role_variant', true, $3, true, now(), now()
       FROM invite
     RETURNING user_id, email`,
    [tokenHash, crypto.randomUUID(), await hashPassword(password)],
  );
  if (!created) return gone();
  await recordAuditEvent({
    actor_user_id: created.user_id, actor_email: created.email, action: "user.invite_accepted",
    entity_type: "profile", entity_id: created.user_id,
  });
  return NextResponse.json({ ok: true });
}
