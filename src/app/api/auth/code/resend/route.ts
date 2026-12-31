import { NextRequest, NextResponse } from "next/server";
import { CHALLENGE_COOKIE, emailSignInCode, featureOff, randomCode, sha256Hex } from "@/server/auth/staffAccounts";
import { queryOne } from "@/server/db/neon";

export async function POST(req: NextRequest) {
  const off = featureOff();
  if (off) return off;
  const challenge = req.cookies.get(CHALLENGE_COOKIE)?.value;
  if (!challenge) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const code = randomCode();
  // One new code a minute, at most three per sign-in. The earlier code stops working.
  const row = await queryOne<{ email: string }>(
    `UPDATE staff_account_tokens
        SET code_hash = $2,
            details = jsonb_build_object('sent_at', now(), 'resends', COALESCE((details->>'resends')::int, 0) + 1)
      WHERE purpose = 'sign_in' AND token_hash = $1 AND used_at IS NULL AND expires_at > now()
        AND (details->>'sent_at')::timestamptz <= now() - interval '60 seconds'
        AND COALESCE((details->>'resends')::int, 0) < 3
      RETURNING email`,
    [await sha256Hex(challenge), await sha256Hex(`${challenge}:${code}`)],
  );
  if (!row) return NextResponse.json({ error: "Wait a minute before asking again, or sign in again." }, { status: 429 });
  if (!await emailSignInCode(row.email, code)) {
    return NextResponse.json({ error: "The email could not be sent. Ask an admin for a one-time code." }, { status: 503 });
  }
  return NextResponse.json({ ok: true });
}
