import { NextRequest, NextResponse } from "next/server";
import { verifyPassword } from "@/server/auth/crypto";
import { auditAccount, requireAccount } from "@/server/auth/staffAccounts";
import { buildTotpUri, createTotpSecret, verifyTotp } from "@/server/auth/totp";
import { queryOne } from "@/server/db/neon";
import { decryptSecret, encryptSecret } from "@/server/security/secretCrypto";

type Row = { totp_secret_encrypted: string | null; totp_enabled_at: string | null; password_hash: string | null };
const load = (userId: string) => queryOne<Row>(
  "SELECT totp_secret_encrypted, totp_enabled_at, password_hash FROM profiles WHERE user_id = $1", [userId]);

/** POST {password} starts setup; POST {code} finishes it. An authenticator app is the backup when mail fails. */
export async function POST(req: NextRequest) {
  const { context, response } = await requireAccount();
  if (response) return response;
  const userId = context!.profile.user_id;
  const body = await req.json().catch(() => ({}));
  const row = await load(userId);
  if (row?.totp_enabled_at) return NextResponse.json({ error: "An authenticator app is already set up." }, { status: 409 });
  if (body.code === undefined) {
    if (!row?.password_hash || !await verifyPassword(String(body.password ?? ""), row.password_hash)) {
      return NextResponse.json({ error: "Your current password is not right." }, { status: 401 });
    }
    const secret = createTotpSecret();
    await queryOne("UPDATE profiles SET totp_secret_encrypted = $2 WHERE user_id = $1 RETURNING user_id", [userId, await encryptSecret(secret)]);
    return NextResponse.json({ secret, uri: buildTotpUri(secret, context!.profile.email) });
  }
  if (!row?.totp_secret_encrypted || !await verifyTotp(await decryptSecret(row.totp_secret_encrypted), String(body.code))) {
    return NextResponse.json({ error: "That code is not right." }, { status: 400 });
  }
  await queryOne("UPDATE profiles SET totp_enabled_at = now(), totp_last_step = NULL WHERE user_id = $1 RETURNING user_id", [userId]);
  await auditAccount(context!.profile, "auth.authenticator_added");
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const { context, response } = await requireAccount();
  if (response) return response;
  const userId = context!.profile.user_id;
  const body = await req.json().catch(() => ({}));
  const row = await load(userId);
  if (!row?.password_hash || !await verifyPassword(String(body.password ?? ""), row.password_hash)) {
    return NextResponse.json({ error: "Your current password is not right." }, { status: 401 });
  }
  await queryOne("UPDATE profiles SET totp_secret_encrypted = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE user_id = $1 RETURNING user_id", [userId]);
  await auditAccount(context!.profile, "auth.authenticator_removed");
  return NextResponse.json({ ok: true });
}
