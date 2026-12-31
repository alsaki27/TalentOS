import { NextRequest, NextResponse } from "next/server";
import { findProfileByEmail } from "@/server/auth/profiles";
import {
  CHALLENGE_COOKIE, DAY, featureOff, finishSignIn, issueToken, randomToken, setDeviceCookie, sha256Hex,
} from "@/server/auth/staffAccounts";
import { matchTotpStep } from "@/server/auth/totp";
import { queryOne } from "@/server/db/neon";
import { decryptSecret } from "@/server/security/secretCrypto";

const expired = () => NextResponse.json({ error: "That code has expired. Sign in again." }, { status: 401 });

/** Second sign-in step: an emailed code, an authenticator code or an admin's one-time code. */
export async function POST(req: NextRequest) {
  const off = featureOff();
  if (off) return off;
  const challenge = req.cookies.get(CHALLENGE_COOKIE)?.value;
  const body = await req.json().catch(() => ({}));
  const code = String(body.code ?? "").replace(/[\s-]/g, "").toUpperCase();
  if (!challenge) return expired();
  if (!code) return NextResponse.json({ error: "Enter the code." }, { status: 400 });

  // The attempt is counted before the code is checked, so parallel guesses cannot pass the limit.
  const row = await queryOne<{ id: string; user_id: string; email: string; code_hash: string }>(
    `UPDATE staff_account_tokens SET attempts = attempts + 1
      WHERE purpose = 'sign_in' AND token_hash = $1 AND used_at IS NULL AND expires_at > now() AND attempts < 5
      RETURNING id, user_id, email, code_hash`,
    [await sha256Hex(challenge)],
  );
  if (!row) return expired();

  let valid = row.code_hash === await sha256Hex(`${challenge}:${code}`);
  if (!valid && /^\d{6}$/.test(code)) {
    const totp = await queryOne<{ totp_secret_encrypted: string }>(
      "SELECT totp_secret_encrypted FROM profiles WHERE user_id = $1 AND totp_enabled_at IS NOT NULL",
      [row.user_id],
    );
    const step = totp ? await matchTotpStep(await decryptSecret(totp.totp_secret_encrypted), code) : null;
    if (step !== null) {
      // Each authenticator code works once, also against two sign-ins at the same moment.
      valid = Boolean(await queryOne(
        `UPDATE profiles SET totp_last_step = $2
          WHERE user_id = $1 AND COALESCE(totp_last_step, 0) < $2 RETURNING user_id`,
        [row.user_id, step],
      ));
    }
  }
  if (!valid) {
    valid = Boolean(await queryOne(
      `UPDATE staff_account_tokens SET used_at = now()
        WHERE purpose = 'admin_code' AND user_id = $1 AND code_hash = $2 AND used_at IS NULL AND expires_at > now()
        RETURNING id`,
      [row.user_id, await sha256Hex(`${row.user_id}:${code}`)],
    ));
  }
  if (!valid) return NextResponse.json({ error: "That code is not right." }, { status: 401 });

  const claimed = await queryOne(
    `UPDATE staff_account_tokens SET used_at = now(), details = details || '{"passed":true}'::jsonb
      WHERE id = $1 AND used_at IS NULL RETURNING id`,
    [row.id],
  );
  if (!claimed) return expired();
  const profile = await findProfileByEmail(row.email);
  if (!profile || profile.user_id !== row.user_id || !profile.is_active) return expired();

  const response = await finishSignIn(profile);
  if (body.remember === true) {
    const device = randomToken();
    await issueToken({ purpose: "trusted_device", userId: profile.user_id, email: profile.email, token: device, seconds: 30 * DAY });
    setDeviceCookie(response, device);
  }
  response.cookies.set(CHALLENGE_COOKIE, "", { path: "/", maxAge: 0 });
  return response;
}
