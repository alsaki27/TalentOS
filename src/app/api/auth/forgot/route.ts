import { NextRequest, NextResponse } from "next/server";
import { overLimit } from "@/server/auth/loginThrottle";
import { findProfileByEmail } from "@/server/auth/profiles";
import { MINUTE, featureOff, normalizeEmail } from "@/server/auth/staffAccounts";
import { sendResetLink } from "@/server/auth/staffLinks";
import { backgroundDispatch } from "@/server/lib/waitUntil";

export async function POST(req: NextRequest) {
  const off = featureOff();
  if (off) return off;
  // The same answer for every address, so this cannot be used to find accounts.
  const generic = NextResponse.json({ ok: true, message: "If an account exists, a reset link has been sent." });
  const body = await req.json().catch(() => ({}));
  const email = normalizeEmail(body.email);
  if (!email) return generic;
  // Set by Cloudflare and not forgeable by the caller. Absent in local runs.
  const address = req.headers.get("cf-connecting-ip");
  if (address && await overLimit(`forgot|${address}`, 10, 15 * MINUTE)) {
    return NextResponse.json({ error: "Too many requests. Try again in 15 minutes." }, { status: 429 });
  }
  // The link is sent after the answer, so the time taken does not show
  // whether the address belongs to an account either.
  backgroundDispatch((async () => {
    const profile = await findProfileByEmail(email);
    if (profile?.is_active) await sendResetLink(profile);
  })().catch((error) => console.error("[staff-forgot-password] could not send a link", error)));
  return generic;
}
