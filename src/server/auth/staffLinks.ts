// Emails that carry a one-use link: password reset and invitation.
import {
  DAY, HOUR, MINUTE, appLink, escapeHtml, issueToken, randomToken, recentTokenCount, revokeTokens, sendStaffEmail,
} from "@/server/auth/staffAccounts";
import { execute } from "@/server/db/neon";

export async function sendResetLink(profile: { user_id: string; email: string; display_name: string }, createdBy?: string) {
  // Limits what a stranger can send to someone's inbox. An admin's own request always goes out.
  if (!createdBy && (await recentTokenCount("reset", profile.user_id, 15 * MINUTE) >= 3 ||
      await recentTokenCount("reset", profile.user_id, DAY) >= 10)) return false;
  await revokeTokens("reset", profile.user_id);
  const token = randomToken();
  await issueToken({ purpose: "reset", userId: profile.user_id, email: profile.email, token, seconds: 30 * MINUTE, createdBy });
  return sendStaffEmail(profile.email, "Reset your TalentOS password",
    `<p>Hi ${escapeHtml(profile.display_name)},</p>
     <p><a href="${appLink(`/reset-password#token=${token}`)}">Choose a new password</a>. The link works once, for 30 minutes.</p>
     <p>If you did not ask for this, you can ignore it. Your password has not changed.</p>`);
}

export const INVITE_SECONDS = 3 * DAY;

export async function sendInvite(input: {
  email: string; displayName: string; role: string; roleVariant: string | null; createdBy: string;
}) {
  await execute(
    "UPDATE staff_account_tokens SET used_at = now() WHERE purpose = 'invite' AND email = $1 AND used_at IS NULL",
    [input.email],
  );
  const token = randomToken();
  const invite = await issueToken({
    purpose: "invite", email: input.email, token, seconds: INVITE_SECONDS, createdBy: input.createdBy,
    details: { display_name: input.displayName, role: input.role, role_variant: input.roleVariant },
  });
  const sent = await sendStaffEmail(input.email, "You are invited to TalentOS",
    `<p>Hi ${escapeHtml(input.displayName)},</p>
     <p><a href="${appLink(`/invite#token=${token}`)}">Set up your TalentOS account</a>. The link works once, for ${INVITE_SECONDS / HOUR} hours.</p>`);
  return { id: invite?.id ?? null, sent };
}
