import { NextRequest, NextResponse } from "next/server";
import { queryOne } from "@/server/db/neon";
import { hashPassword } from "@/server/auth/crypto";
import { createHash } from "node:crypto";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const token = String(body?.token ?? "");
  const password = String(body?.password ?? "");
  if (!token || password.length < 8) return NextResponse.json({ error: "Use a valid token and a password of at least 8 characters." }, { status: 400 });
  // Claim and update in one statement so a retry cannot overwrite a newer password.
  const row = await queryOne<{ id: string }>(
    `WITH claimed AS (
       UPDATE candidate_password_resets
          SET used_at = NOW()
        WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
        RETURNING candidate_id
     )
     UPDATE candidates c
        SET password_hash = $2
       FROM claimed
      WHERE c.id = claimed.candidate_id
      RETURNING c.id`,
    [createHash("sha256").update(token).digest("hex"), await hashPassword(password)]
  );
  if (!row) {
    return NextResponse.json({ error: "This link is invalid or expired. Request a new link from the sign-in page." }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
