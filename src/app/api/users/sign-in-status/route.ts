import { NextResponse } from "next/server";
import { codeMode, mailReady, requireAccount } from "@/server/auth/staffAccounts";
import { query } from "@/server/db/neon";

export const dynamic = "force-dynamic";

export async function GET() {
  const { response } = await requireAccount(["admin"]);
  if (response) return response;
  const members = await query(
    `SELECT user_id, display_name, email, is_active, email_confirmed_at, last_login_at, code_exempt,
            totp_enabled_at IS NOT NULL AS authenticator, avatar_key IS NOT NULL AS has_photo
       FROM profiles ORDER BY is_active DESC, display_name`,
  );
  return NextResponse.json({ codes: codeMode(), mailReady: mailReady(), members });
}
