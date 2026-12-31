import { NextRequest, NextResponse } from "next/server";
import { verifyPassword } from "@/server/auth/crypto";
import {
  MINUTE, issueToken, notifyAccountChange, normalizeEmail, randomCode, randomToken, recentTokenCount, requireAccount, revokeTokens,
  sendStaffEmail, sha256Hex, validEmail,
} from "@/server/auth/staffAccounts";
import { queryOne } from "@/server/db/neon";
import { recordAuditEvent } from "@/server/repositories/auditLogRepository";
import { backgroundDispatch } from "@/server/lib/waitUntil";

/**
 * POST {} sends a code to the current address to confirm it.
 * POST {email, password} sends a code to a new address.
 * PUT {code} finishes either one.
 */
export async function POST(req: NextRequest) {
  const { context, response } = await requireAccount();
  if (response) return response;
  const userId = context!.profile.user_id;
  const body = await req.json().catch(() => ({}));
  const current = normalizeEmail(context!.profile.email);
  const next = normalizeEmail(body.email) || current;
  const changing = next !== current;
  if (!validEmail(next)) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  if (changing) {
    const row = await queryOne<{ password_hash: string | null }>("SELECT password_hash FROM profiles WHERE user_id = $1", [userId]);
    if (!row?.password_hash || !await verifyPassword(String(body.password ?? ""), row.password_hash)) {
      return NextResponse.json({ error: "Your current password is not right." }, { status: 401 });
    }
    if (await queryOne("SELECT user_id FROM profiles WHERE lower(email) = $1 AND user_id <> $2", [next, userId])) {
      return NextResponse.json({ error: "Another account already uses that email." }, { status: 409 });
    }
  }
  const purpose = changing ? "email_change" : "confirm_email";
  if (await recentTokenCount(purpose, userId, 15 * MINUTE) >= 3) {
    return NextResponse.json({ error: "Too many codes. Try again in 15 minutes." }, { status: 429 });
  }
  await revokeTokens("confirm_email", userId);
  await revokeTokens("email_change", userId);
  const code = randomCode();
  await issueToken({
    purpose, userId, email: next, token: randomToken(),
    codeHash: await sha256Hex(`${userId}:${code}`), seconds: 10 * MINUTE,
  });
  if (!await sendStaffEmail(next, "Confirm your TalentOS email",
    `<p>Your TalentOS confirmation code is <strong style="font-size:22px">${code}</strong>. It works for 10 minutes.</p>`)) {
    return NextResponse.json({ error: "The email could not be sent. Try again later." }, { status: 502 });
  }
  return NextResponse.json({ ok: true, sentTo: next });
}

export async function PUT(req: NextRequest) {
  const { context, response } = await requireAccount();
  if (response) return response;
  const userId = context!.profile.user_id;
  const body = await req.json().catch(() => ({}));
  const code = String(body.code ?? "").replace(/\s/g, "");
  const row = await queryOne<{ id: string; email: string; code_hash: string }>(
    `UPDATE staff_account_tokens SET attempts = attempts + 1
      WHERE id = (SELECT id FROM staff_account_tokens
                   WHERE user_id = $1 AND purpose IN ('confirm_email','email_change')
                     AND used_at IS NULL AND expires_at > now()
                   ORDER BY created_at DESC LIMIT 1)
        AND attempts < 5
      RETURNING id, email, code_hash`,
    [userId],
  );
  if (!row) return NextResponse.json({ error: "That code has expired. Ask for a new one." }, { status: 400 });
  if (row.code_hash !== await sha256Hex(`${userId}:${code}`)) {
    return NextResponse.json({ error: "That code is not right." }, { status: 400 });
  }
  const updated = await queryOne(
    `WITH claimed AS (
       UPDATE staff_account_tokens SET used_at = now() WHERE id = $2 AND used_at IS NULL RETURNING email
     )
     UPDATE profiles p SET email = c.email, email_confirmed_at = now(), updated_at = now()
       FROM claimed c
      WHERE p.user_id = $1
        AND NOT EXISTS (SELECT 1 FROM profiles o WHERE lower(o.email) = c.email AND o.user_id <> p.user_id)
      RETURNING p.user_id`,
    [userId, row.id],
  );
  if (!updated) return NextResponse.json({ error: "That email can no longer be used." }, { status: 409 });
  // A reset link already sent to the old address must stop working.
  await revokeTokens("reset", userId);
  await recordAuditEvent({
    actor_user_id: userId, actor_email: row.email, action: "auth.email_confirmed",
    entity_type: "profile", entity_id: userId, metadata: { previous_email: context!.profile.email },
  });
  const previous = normalizeEmail(context!.profile.email);
  if (previous && previous !== normalizeEmail(row.email)) {
    backgroundDispatch(notifyAccountChange(previous, `The email address on your TalentOS account was changed to ${row.email}.`));
  }
  return NextResponse.json({ ok: true });
}
