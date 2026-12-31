import { NextRequest, NextResponse } from "next/server";
import { MINUTE, issueToken, randomToken, requireAccount, revokeTokens, sha256Hex, endSessions } from "@/server/auth/staffAccounts";
import { sendResetLink } from "@/server/auth/staffLinks";
import { queryOne } from "@/server/db/neon";
import { recordAuditEvent } from "@/server/repositories/auditLogRepository";

const ACTIONS = ["reset_link", "one_time_code", "exempt", "require", "sign_out"] as const;

/** Admin help for one person's sign-in. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const { context, response } = await requireAccount(["admin"]);
  if (response) return response;
  const body = await req.json().catch(() => ({}));
  const action = body.action as (typeof ACTIONS)[number];
  if (!ACTIONS.includes(action)) return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  const member = await queryOne<{ user_id: string; email: string; display_name: string; is_active: boolean }>(
    "SELECT user_id, email, display_name, is_active FROM profiles WHERE user_id::text = $1",
    [params.id],
  );
  if (!member) return NextResponse.json({ error: "Team member not found." }, { status: 404 });
  if (!member.is_active) return NextResponse.json({ error: "This account is deactivated." }, { status: 409 });

  let result: Record<string, unknown> = { ok: true };
  if (action === "reset_link") {
    if (!await sendResetLink(member, context!.profile.user_id)) {
      return NextResponse.json({ error: "The email could not be sent. Try again later." }, { status: 502 });
    }
  } else if (action === "one_time_code") {
    await revokeTokens("admin_code", member.user_id);
    const code = randomToken().slice(0, 10).toUpperCase();
    await issueToken({
      purpose: "admin_code", userId: member.user_id, email: member.email, token: randomToken(),
      codeHash: await sha256Hex(`${member.user_id}:${code}`), seconds: 15 * MINUTE, createdBy: context!.profile.user_id,
    });
    result = { ok: true, code, minutes: 15 };
  } else if (action === "sign_out") {
    await endSessions(member.user_id);
  } else {
    await queryOne("UPDATE profiles SET code_exempt = $2 WHERE user_id = $1 RETURNING user_id", [member.user_id, action === "exempt"]);
  }
  await recordAuditEvent({
    actor_user_id: context!.profile.user_id, actor_email: context!.profile.email, action: `user.sign_in_${action}`,
    entity_type: "profile", entity_id: member.user_id,
  });
  return NextResponse.json(result);
}
