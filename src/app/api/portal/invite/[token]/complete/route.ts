import { NextRequest, NextResponse } from "next/server";
import { candidateHasPortalAccount } from "@/lib/candidateHasPortalAccount";
import {
  createCandidateAuthResponse,
  findCandidateByPortalToken,
  isCandidateInviteActive,
} from "@/server/auth/candidateAuth";
import { hashPassword } from "@/server/auth/crypto";
import { queryOne } from "@/server/db/neon";

function emailAlreadyUsed() {
  return NextResponse.json({ error: "An account already uses this email. Sign in or contact the Skarion team." }, { status: 409 });
}

export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  const candidate = await findCandidateByPortalToken(params.token);
  if (!candidate) {
    return NextResponse.json({ error: "Invite link not found." }, { status: 404 });
  }
  if (!isCandidateInviteActive(candidate)) {
    return NextResponse.json({ error: "Invite link expired." }, { status: 410 });
  }
  if (candidateHasPortalAccount(candidate)) {
    return NextResponse.json({ error: "This invite has already been used. Please log in instead." }, { status: 409 });
  }

  const body = await req.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";

  if (!/^[^\s@\u0000]+@[^\s@\u0000]+$/.test(email)) {
    return NextResponse.json({ error: "A valid email is required." }, { status: 400 });
  }
  if (password.length < 8) {
    return NextResponse.json({ error: "Password must be at least 8 characters." }, { status: 400 });
  }
  if (password !== body?.confirmPassword) {
    return NextResponse.json({ error: "Passwords do not match." }, { status: 400 });
  }

  const existingEmail = await queryOne(
    "SELECT 1 FROM candidates WHERE LOWER(account_email) = $1 AND id <> $2 LIMIT 1",
    [email, candidate.id]
  );
  if (existingEmail) return emailAlreadyUsed();
  const passwordHash = await hashPassword(password);

  let claimed: { id: string; account_email: string } | null;
  try {
    claimed = await queryOne<{ id: string; account_email: string }>(
      `UPDATE candidates
          SET account_email = $1, password_hash = $2, account_created_at = NOW()
        WHERE id = $3 AND portal_token = $4 AND portal_token_revoked_at IS NULL
          AND (portal_token_expires_at IS NULL OR portal_token_expires_at > NOW())
          AND account_created_at IS NULL AND last_login_at IS NULL AND google_sub IS NULL
          AND (account_email IS NULL OR password_hash IS NULL)
        RETURNING id, account_email`,
      [email, passwordHash, candidate.id, params.token]
    );
  } catch (error) {
    const dbError = error as { code?: string; constraint?: string };
    if (dbError?.code === "23505" && dbError.constraint === "candidates_account_email_idx") {
      return emailAlreadyUsed();
    }
    throw error;
  }

  if (!claimed) {
    return NextResponse.json({
      error: "This invite is no longer available. Sign in if your account is set up, or ask for a new invite.",
    }, { status: 409 });
  }

  return createCandidateAuthResponse(claimed);
}
