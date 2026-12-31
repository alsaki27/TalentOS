import { NextResponse } from "next/server";
import { clearAuthCookies } from "@/server/auth/session";
import { endSessions, requireAccount } from "@/server/auth/staffAccounts";

/** Sign out everywhere, including this browser. */
export async function DELETE() {
  const { context, response } = await requireAccount();
  if (response) return response;
  await endSessions(context!.profile.user_id);
  const done = NextResponse.json({ ok: true });
  clearAuthCookies(done);
  return done;
}
