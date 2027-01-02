// Lets staff save the login they used on a job site, so the next person or the
// worker can open the same account. Passwords are encrypted before they are
// stored and are never returned, logged or put in an audit entry.
import { randomUUID } from "node:crypto";
import { query, queryOne } from "@/server/db/neon";
import { decryptSecret, encryptSecret, isEncryptionAvailable } from "@/server/security/secretCrypto";
import { findApprovedLoginEmail } from "@/server/services/candidateAccountEmail";
import { pruneEmployerCredentialHistorySql } from "@/server/services/employerCredentialHistory";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const kinds = ["signup", "reset", "login"] as const;
export type EmployerLoginKind = (typeof kinds)[number];

export class EmployerLoginError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}

/** The one default password for employer accounts, when the owner has set it as a secret. */
export function defaultEmployerPassword(): string | null {
  const value = process.env.EMPLOYER_DEFAULT_PASSWORD;
  return typeof value === "string" && value.length >= 8 && value.length <= 2048 ? value : null;
}

/** Any link on the job site will do: only its https origin is kept. */
export function employerLoginSite(value: unknown): string {
  let url: URL | null = null;
  try { url = typeof value === "string" && value.trim().length <= 2048 ? new URL(value.trim()) : null; } catch { url = null; }
  if (!url || url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".") || url.origin.length > 253)
    throw new EmployerLoginError("invalid_site", "Paste the job site's https link, such as the job posting or its sign-in page.");
  return url.origin;
}

export function parseEmployerLoginInput(raw: unknown) {
  const body = raw as Record<string, unknown>;
  const allowed = ["site", "loginEmail", "password", "useDefault", "kind", "applicationId"];
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key)))
    throw new EmployerLoginError("validation_error", "The login details are not valid.");
  const kind = body.kind === undefined ? "login" : body.kind;
  if (!kinds.includes(kind as EmployerLoginKind)) throw new EmployerLoginError("validation_error", "kind must be signup, reset or login.");
  if (body.applicationId !== undefined && (typeof body.applicationId !== "string" || !uuid.test(body.applicationId)))
    throw new EmployerLoginError("validation_error", "applicationId must be the ticket's id.");
  if (body.loginEmail !== undefined && typeof body.loginEmail !== "string")
    throw new EmployerLoginError("invalid_email", "Enter the email used to sign in.");
  if (body.useDefault !== undefined && typeof body.useDefault !== "boolean")
    throw new EmployerLoginError("validation_error", "useDefault must be true or false.");
  if (body.useDefault === true && body.password !== undefined)
    throw new EmployerLoginError("validation_error", "Send a password or useDefault, not both.");
  return { site: employerLoginSite(body.site), kind: kind as EmployerLoginKind, useDefault: body.useDefault === true,
    password: body.password, loginEmail: body.loginEmail as string | undefined, applicationId: body.applicationId as string | undefined };
}

export async function saveEmployerLogin(input: { candidateId: string; actorUserId: string; site: string; kind: EmployerLoginKind;
  useDefault?: boolean; password?: unknown; loginEmail?: string; applicationId?: string }) {
  if (!uuid.test(input.candidateId) || !uuid.test(input.actorUserId)) throw new EmployerLoginError("validation_error", "The candidate is not valid.");
  const origin = employerLoginSite(input.site);
  const password = input.useDefault ? defaultEmployerPassword() : input.password;
  if (input.useDefault && !password)
    throw new EmployerLoginError("default_not_set", "The default password is not set in TalentOS yet. Type the password instead.", 409);
  if (typeof password !== "string" || password.length < 8 || password.length > 2048 || /[\p{Cc}\p{Cf}]/u.test(password))
    throw new EmployerLoginError("invalid_password", "The password must be 8 to 2048 characters with no control characters.");
  if (!isEncryptionAvailable()) throw new EmployerLoginError("encryption_unavailable", "Password encryption is unavailable.", 503);
  const candidate = await queryOne<{ id: string }>("SELECT id FROM candidates WHERE id=$1::uuid", [input.candidateId]);
  if (!candidate) throw new EmployerLoginError("not_found", "Candidate not found.", 404);
  if (input.applicationId) {
    const ticket = await queryOne<{ id: string }>("SELECT id FROM applications WHERE id=$1::uuid AND candidate_id=$2::uuid", [input.applicationId, input.candidateId]);
    if (!ticket) throw new EmployerLoginError("ticket_unavailable", "That ticket does not belong to this candidate.", 404);
  }
  const typed = input.loginEmail?.trim().toLowerCase();
  if (typed !== undefined && (typed.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typed)))
    throw new EmployerLoginError("invalid_email", "Enter the email used to sign in.");
  const loginEmail = typed || await findApprovedLoginEmail(input.candidateId);
  if (!loginEmail) throw new EmployerLoginError("no_login_email", "This candidate has no login email on their profile. Enter the email used.", 422);
  // The table ties a reset to a ticket. Without one it is stored as a login that works.
  const source = input.kind === "signup" ? "ae_signup" : input.kind === "reset" && input.applicationId ? "ae_reset" : "ae_login";
  const saved = await queryOne<{ id: string }>(
    `WITH inserted AS (INSERT INTO candidate_employer_credential_versions
        (candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,created_by_user_id,idempotency_key)
      VALUES($1::uuid,$2::uuid,$3,$4,$5,$6,'pending',$7::uuid,$8::uuid) RETURNING id,candidate_id,application_id),
      audit AS (INSERT INTO candidate_employer_credential_version_events(version_id,candidate_id,application_id,actor_user_id,action)
        SELECT id,candidate_id,application_id,$7::uuid,'credential_captured' FROM inserted)
     SELECT id FROM inserted`,
    [input.candidateId, input.applicationId ?? null, origin, loginEmail, await encryptSecret(password), source, input.actorUserId, randomUUID()]);
  if (!saved) throw new EmployerLoginError("save_failed", "The login was not saved.", 500);
  await query(pruneEmployerCredentialHistorySql, [input.candidateId, origin]);
  return { versionId: saved.id, site: origin, loginEmail, state: "pending" as const };
}

type Row = { id: string; portal_origin: string; login_email: string; encrypted_password: string; source: string; state: string;
  created_at: string; saved_by: string | null };

/** Saved logins for one candidate, newest first. Never the password: only whether it is the default one. */
export async function listEmployerLogins(candidateId: string) {
  if (!uuid.test(candidateId)) throw new EmployerLoginError("validation_error", "The candidate is not valid.");
  const rows = await query<Row>(
    `SELECT v.id,v.portal_origin,v.login_email,v.encrypted_password,v.source,v.state,v.created_at,p.display_name AS saved_by
       FROM candidate_employer_credential_versions v LEFT JOIN profiles p ON p.user_id=v.created_by_user_id
      WHERE v.candidate_id=$1::uuid AND v.state IN ('pending','confirmed')
      ORDER BY v.created_at DESC,v.id DESC LIMIT 200`, [candidateId]);
  const standard = defaultEmployerPassword();
  const logins = [];
  for (const row of rows) {
    let usesDefault: boolean | null = null;
    if (standard && isEncryptionAvailable()) {
      try { usesDefault = await decryptSecret(row.encrypted_password) === standard; } catch { usesDefault = null; }
    }
    logins.push({ id: row.id, site: row.portal_origin, loginEmail: row.login_email, state: row.state, usesDefault,
      savedBy: row.source.startsWith("worker_") ? "Worker" : row.saved_by ?? "Staff", savedAt: row.created_at });
  }
  return { logins, defaultPasswordSet: standard !== null };
}
