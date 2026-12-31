import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserContext } from "@/lib/auth";
import { auditAccount, codeMode, staffAccountsEnabled } from "@/server/auth/staffAccounts";
import { queryOne } from "@/server/db/neon";

export const dynamic = "force-dynamic";

export async function GET() {
  const context = await getCurrentUserContext();
  if (!context) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  if (!staffAccountsEnabled()) return NextResponse.json({ enabled: false });
  const row = await queryOne(
    `SELECT user_id, display_name, email, email_confirmed_at, avatar_key IS NOT NULL AS has_photo,
            totp_enabled_at IS NOT NULL AS authenticator
       FROM profiles WHERE user_id = $1`,
    [context.user.id],
  );
  return NextResponse.json({ enabled: true, codes: codeMode(), ...row });
}

export async function PATCH(req: NextRequest) {
  const context = await getCurrentUserContext();
  if (!context) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  if (!staffAccountsEnabled()) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  // Control characters and runs of spaces have no place in a name shown across the app.
  const displayName = String(body.display_name ?? "").replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
  if (!displayName || displayName.length > 120) return NextResponse.json({ error: "Enter a name." }, { status: 400 });
  await queryOne("UPDATE profiles SET display_name = $2, updated_at = now() WHERE user_id = $1 RETURNING user_id", [context.user.id, displayName]);
  if (displayName !== context.profile.display_name) {
    await auditAccount(context.profile, "user.name_changed", { from: context.profile.display_name, to: displayName });
  }
  return NextResponse.json({ ok: true });
}
