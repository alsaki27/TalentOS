import { NextRequest, NextResponse } from "next/server";
import { findProfileByEmail } from "@/server/auth/profiles";
import { featureOff, normalizeEmail } from "@/server/auth/staffAccounts";
import { sendResetLink } from "@/server/auth/staffLinks";

export async function POST(req: NextRequest) {
  const off = featureOff();
  if (off) return off;
  // The same answer for every address, so this cannot be used to find accounts.
  const generic = NextResponse.json({ ok: true, message: "If an account exists, a reset link has been sent." });
  const body = await req.json().catch(() => ({}));
  const email = normalizeEmail(body.email);
  if (!email) return generic;
  try {
    const profile = await findProfileByEmail(email);
    if (profile?.is_active) await sendResetLink(profile);
  } catch (error) {
    console.error("[staff-forgot-password] could not send a link", error);
  }
  return generic;
}
