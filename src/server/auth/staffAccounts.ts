// Staff invites, password reset and sign-in codes. Everything here is off until
// STAFF_ACCOUNTS_ENABLED is set; sign-in codes also need STAFF_SIGN_IN_CODES.
// See docs/STAFF_ACCOUNTS.md.
import { NextRequest, NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { sendEmail } from "@/lib/emailService";
import { isGraphMailConfigured } from "@/lib/msGraphMail";
import { createAuthResponse } from "@/server/auth/session";
import { execute, queryOne } from "@/server/db/neon";
import { recordAuditEvent } from "@/server/repositories/auditLogRepository";
import { envFlag, getCanonicalBaseUrl } from "@/server/runtimeConfig";

export const CHALLENGE_COOKIE = "skarion_staff_challenge";
export const DEVICE_COOKIE = "skarion_staff_device";

export const MINUTE = 60;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export type TokenPurpose =
  | "invite" | "reset" | "confirm_email" | "email_change" | "sign_in" | "admin_code" | "trusted_device";

export const staffAccountsEnabled = () => envFlag("STAFF_ACCOUNTS_ENABLED");

/** 404 while the feature is off, so a switched-off release exposes nothing new. */
export function featureOff() {
  return staffAccountsEnabled() ? null : NextResponse.json({ error: "Not found." }, { status: 404 });
}

export async function requireAccount(allowedRoles?: Parameters<typeof requireCurrentUser>[0]) {
  const off = featureOff();
  if (off) return { context: null, response: off };
  return requireCurrentUser(allowedRoles);
}

export async function sha256Hex(value: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomCode() {
  // Rejection sampling keeps all six-digit codes equally likely.
  const limit = 4_294_000_000;
  let value = limit;
  while (value >= limit) value = crypto.getRandomValues(new Uint32Array(1))[0];
  return String(value % 1_000_000).padStart(6, "0");
}

export const normalizeEmail = (value: unknown) => String(value ?? "").trim().toLowerCase();
export const validEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function appLink(path: string) {
  // The token travels after "#", which browsers never send to a server or a log.
  return `${getCanonicalBaseUrl()}${path}`;
}

/** Without real mail, a code could never arrive, so codes are never asked for. */
export function mailReady() {
  return isGraphMailConfigured() || Boolean(process.env.RESEND_API_KEY) || envFlag("LOCAL_FAKE_GMAIL_ENABLED");
}

export async function sendStaffEmail(to: string, subject: string, html: string) {
  if (!mailReady()) return false;
  const result = await sendEmail({ sensitive: true, to, subject, body: html });
  return result.success;
}

export async function issueToken(input: {
  purpose: TokenPurpose;
  email: string;
  userId?: string | null;
  token: string;
  codeHash?: string | null;
  seconds: number;
  details?: Record<string, unknown>;
  createdBy?: string | null;
}) {
  return queryOne<{ id: string }>(
    `INSERT INTO staff_account_tokens (purpose, user_id, email, token_hash, code_hash, details, expires_at, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7), $8)
     RETURNING id`,
    [input.purpose, input.userId ?? null, input.email, await sha256Hex(input.token), input.codeHash ?? null,
      JSON.stringify(input.details ?? {}), input.seconds, input.createdBy ?? null],
  );
}

export async function revokeTokens(purpose: TokenPurpose, userId: string) {
  await execute(
    "UPDATE staff_account_tokens SET used_at = now() WHERE purpose = $1 AND user_id = $2 AND used_at IS NULL",
    [purpose, userId],
  );
}

export async function recentTokenCount(purpose: TokenPurpose, userId: string, seconds: number) {
  const row = await queryOne<{ count: number }>(
    `SELECT count(*)::int AS count FROM staff_account_tokens
      WHERE purpose = $1 AND user_id = $2 AND created_at > now() - make_interval(secs => $3)`,
    [purpose, userId, seconds],
  );
  return row?.count ?? 0;
}

/** Ends every other session and remembered device for this person. */
export async function endSessions(userId: string) {
  await execute("UPDATE profiles SET session_version = session_version + 1 WHERE user_id = $1", [userId]);
  await revokeTokens("trusted_device", userId);
  await revokeTokens("sign_in", userId);
  // A new password or a deliberate sign-out starts the wrong-code count afresh.
  await execute("UPDATE staff_account_tokens SET attempts = 0 WHERE purpose = 'sign_in' AND user_id = $1", [userId]);
}

/** Records a change to someone's own sign-in details. Never stops the change itself. */
export async function auditAccount(profile: { user_id: string; email: string | null }, action: string, metadata?: Record<string, unknown>) {
  try {
    await recordAuditEvent({
      actor_user_id: profile.user_id, actor_email: profile.email, action,
      entity_type: "profile", entity_id: profile.user_id, metadata,
    });
  } catch (error) {
    console.error(`[staff-accounts] could not record ${action}`, error);
  }
}

/** Tells the owner of an account about a change they may not have made. Best effort. */
export async function notifyAccountChange(to: string, what: string) {
  try {
    await sendStaffEmail(to, "Your TalentOS sign-in details changed",
      `<p>${escapeHtml(what)}</p>
       <p>If this was you, nothing more is needed. If it was not, tell a TalentOS admin now.</p>`);
  } catch (error) {
    console.error("[staff-accounts] could not send a change notice", error);
  }
}

export const MAX_PASSWORD = 200;
export const passwordProblem = (password: string) =>
  password.length < 8 ? "Use a password of at least 8 characters."
    : password.length > MAX_PASSWORD ? `Use a password of at most ${MAX_PASSWORD} characters.` : null;

// ── Sign-in codes ──

/** Wrong sign-in codes one account may enter in an hour, across all its sign-ins. */
export const WRONG_CODES_PER_HOUR = 15;

export type CodeMode = "off" | "chosen" | "admins" | "confirmed";

export function codeMode(): CodeMode {
  if (!staffAccountsEnabled()) return "off";
  const value = (process.env.STAFF_SIGN_IN_CODES ?? "").trim().toLowerCase();
  return value === "chosen" || value === "admins" || value === "confirmed" ? value : "off";
}

function chosenEmails() {
  return (process.env.STAFF_SIGN_IN_CODE_EMAILS ?? "").split(",").map(normalizeEmail).filter(Boolean);
}

interface SignInProfile {
  user_id: string;
  email: string;
  display_name: string;
  role: "admin" | "manager" | "application_engineer";
  is_active: boolean;
}

export async function signInCodeNeeded(profile: SignInProfile, req: NextRequest) {
  const mode = codeMode();
  if (mode === "off") return false;
  let row: { confirmed: boolean; totp: boolean; code_exempt: boolean; session_version: number } | null;
  try {
    row = await queryOne(
      `SELECT email_confirmed_at IS NOT NULL AS confirmed, totp_enabled_at IS NOT NULL AS totp,
              code_exempt, session_version
         FROM profiles WHERE user_id = $1`,
      [profile.user_id],
    );
  } catch (error) {
    // Only a missing migration is forgiven. Any other fault stops the sign-in.
    if (!["42703", "42P01"].includes(String((error as { code?: string }).code))) throw error;
    console.error("[sign-in-code] migration 233 is missing; codes are not enforced");
    return false;
  }
  if (!row || row.code_exempt) return false;
  // Nobody is asked for a code they have not shown they can receive.
  if (!row.totp && !(row.confirmed && mailReady())) return false;
  const chosen = chosenEmails().includes(normalizeEmail(profile.email));
  const required = mode === "confirmed" || chosen || (mode === "admins" && profile.role === "admin");
  if (!required) return false;

  const device = req.cookies.get(DEVICE_COOKIE)?.value;
  if (!device) return true;
  const trusted = await queryOne(
    `SELECT 1 FROM staff_account_tokens
      WHERE purpose = 'trusted_device' AND user_id = $1 AND token_hash = $2
        AND used_at IS NULL AND expires_at > now()`,
    [profile.user_id, await sha256Hex(device)],
  );
  return !trusted;
}

const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge,
});

export function setChallengeCookie(response: NextResponse, value: string, seconds: number) {
  response.cookies.set(CHALLENGE_COOKIE, value, cookieOptions(seconds));
}

export function setDeviceCookie(response: NextResponse, value: string) {
  response.cookies.set(DEVICE_COOKIE, value, cookieOptions(30 * DAY));
}

export async function emailSignInCode(to: string, code: string) {
  return sendStaffEmail(to, "Your TalentOS sign-in code",
    `<p>Your TalentOS sign-in code is <strong style="font-size:22px">${code}</strong>.</p>
     <p>It works for 10 minutes. If you did not try to sign in, change your password.</p>`);
}

/** Starts the second step. No session cookie is issued here. */
export async function startCodeChallenge(profile: SignInProfile) {
  if (await recentTokenCount("sign_in", profile.user_id, 15 * MINUTE) >= 5) {
    return NextResponse.json({ error: "Too many sign-in codes. Try again in 15 minutes." }, { status: 429 });
  }
  // Five tries per code is not enough by itself: signing in again gives five more.
  const guesses = await queryOne<{ wrong: number }>(
    `SELECT COALESCE(sum(GREATEST(attempts - CASE WHEN details ? 'passed' THEN 1 ELSE 0 END, 0)), 0)::int AS wrong
       FROM staff_account_tokens
      WHERE purpose = 'sign_in' AND user_id = $1 AND created_at > now() - interval '1 hour'`,
    [profile.user_id],
  );
  if ((guesses?.wrong ?? 0) >= WRONG_CODES_PER_HOUR) {
    return NextResponse.json(
      { error: "Too many wrong codes. Try again in an hour, or ask an admin to send you a reset link." },
      { status: 429 },
    );
  }
  const challenge = randomToken();
  const code = randomCode();
  await issueToken({
    purpose: "sign_in", userId: profile.user_id, email: profile.email, token: challenge,
    codeHash: await sha256Hex(`${challenge}:${code}`), seconds: 10 * MINUTE,
    details: { sent_at: new Date().toISOString() },
  });
  const sent = await emailSignInCode(profile.email, code);
  const response = NextResponse.json({ codeRequired: true, emailSent: sent });
  setChallengeCookie(response, challenge, 10 * MINUTE);
  return response;
}

/** The one place a staff session starts after the password, Google or code step. */
export async function finishSignIn(profile: SignInProfile, status = 200) {
  if (!staffAccountsEnabled()) return createAuthResponse(profile, status);
  let sessionVersion = 0;
  try {
    const row = await queryOne<{ session_version: number }>(
      "UPDATE profiles SET last_login_at = now() WHERE user_id = $1 RETURNING session_version",
      [profile.user_id],
    );
    sessionVersion = row?.session_version ?? 0;
  } catch (error) {
    console.error("[staff-sign-in] could not record the sign-in", error);
  }
  return createAuthResponse({ ...profile, session_version: sessionVersion }, status);
}
