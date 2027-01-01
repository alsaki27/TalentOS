// Lets the Muse agent finish an employer password reset on a ticket it has claimed:
// read the link or code from the shared mailbox, then save the new password.
// Links, codes and passwords are never logged.
import { randomUUID } from "node:crypto";
import { query, queryOne } from "@/server/db/neon";
import { encryptSecret, isEncryptionAvailable } from "@/server/security/secretCrypto";
import { listActiveSharedGmailAccount } from "@/server/repositories/gmailIntegrationRepository";
import { findApprovedLoginEmail } from "@/server/services/candidateAccountEmail";
import { findRecentEmployerAccountEmails, readVerifiedEmployerAccountRecoveryMessage } from "@/server/services/employerAccountRecoveryEmailLocator";
import { describeEmailLinks, extractRecoveryLinkCandidates } from "@/server/services/accountRecoveryEmailContent";
import { readEmployerEmailVerificationCode } from "@/server/services/emailCodeReader";
import { pruneEmployerCredentialHistorySql } from "@/server/services/employerCredentialHistory";
import { EmployerLoginError, employerLoginSite, saveEmployerLogin } from "@/server/services/employerLoginBook";

/** Sites whose account mail the sender rules can tie to the employer's own host. */
const siteRoots = ["myworkdayjobs.com", "ultipro.com", "icims.com", "paycomonline.net"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class MuseResetError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}

const rootOf = (host: string) => siteRoots.find(root => host.endsWith(`.${root}`));

function siteOrigin(value: unknown): URL {
  let url: URL | null = null;
  try { url = typeof value === "string" && value.length <= 253 ? new URL(value) : null; } catch { url = null; }
  if (!url || url.protocol !== "https:" || url.origin !== value || !rootOf(url.hostname))
    throw new MuseResetError("site_not_supported", "siteOrigin must be the employer's sign-in site, such as https://name.wd1.myworkdayjobs.com (Workday, UKG/UltiPro, iCIMS or Paycom).");
  return url;
}

type Ticket = { candidate_id: string; status: string; claimed_by: string; muse_number: number; job_url: string | null };

async function claimedTicket(applicationId: unknown, origin: URL, keyCandidateId: string | null) {
  if (typeof applicationId !== "string" || !uuid.test(applicationId))
    throw new MuseResetError("validation_error", "applicationId must be the ticket's id.");
  const row = await queryOne<Ticket>(
    `SELECT a.candidate_id,a.status,k.claimed_by,k.muse_number,coalesce(j.apply_url,j.source_url) AS job_url
       FROM applications a JOIN muse_claims k ON k.application_id=a.id
       JOIN candidates c ON c.id=a.candidate_id AND c.status='active'
       LEFT JOIN jobs j ON j.id=a.job_id
      WHERE a.id=$1::uuid AND a.applied_at IS NULL AND a.ae_applied_at IS NULL AND k.claimed_by IS NOT NULL`, [applicationId]);
  if (!row) throw new MuseResetError("ticket_not_claimed", "Claim this ticket as Muse first. It must be unapplied and its candidate active.", 409);
  if (keyCandidateId && keyCandidateId !== row.candidate_id) throw new MuseResetError("forbidden", "This key cannot act for this candidate.", 403);
  // A ticket that already points at one of these sites can only be used for that site.
  let pinned: URL | null = null;
  try { pinned = row.job_url ? new URL(row.job_url) : null; } catch { pinned = null; }
  if (pinned && rootOf(pinned.hostname) && pinned.origin !== origin.origin)
    throw new MuseResetError("site_mismatch", "siteOrigin does not match this ticket's job link.", 409);
  return { ...row, applicationId };
}

/** Shows on the ticket's timeline, so staff can see each use. */
async function note(ticket: { applicationId: string; status: string; muse_number: number }, text: string) {
  await query("INSERT INTO application_events (application_id,from_status,to_status,note) VALUES ($1::uuid,$2,$2,$3)",
    [ticket.applicationId, ticket.status, `Muse ${ticket.muse_number} ${text}`]);
}

export async function readMuseAccountEmail(input: { applicationId: unknown; siteOrigin: unknown; kind: unknown; keyCandidateId: string | null }) {
  const origin = siteOrigin(input.siteOrigin);
  const kind = input.kind === "email_verification" ? "email_verification" : "password_reset";
  const ticket = await claimedTicket(input.applicationId, origin, input.keyCandidateId);
  const recipient = await findApprovedLoginEmail(ticket.candidate_id);
  if (!recipient) throw new MuseResetError("no_login_email", "This candidate has no approved employer login email.", 422);
  const mailbox = await listActiveSharedGmailAccount();
  if (!mailbox) throw new MuseResetError("mailbox_unavailable", "The shared mailbox is unavailable.", 503);
  const target = { ticketId: ticket.applicationId, candidateId: ticket.candidate_id, recipient,
    portalDomain: origin.hostname, kind, mailboxAccountId: mailbox.id } as const;
  const found = await findRecentEmployerAccountEmails(target);
  if (!found) throw new MuseResetError("mailbox_unavailable", "The shared mailbox is unavailable.", 503);
  const waiting = (rejected: string[]) => ({ status: "waiting" as const, loginEmail: recipient, rejected });
  if (!found.matches.length) {
    console.warn(`[muse-reset] ${JSON.stringify({ step: "find_email", site: origin.hostname, failed: found.failed })}`);
    return waiting(found.failed);
  }
  // A "password changed" notice can be newer than the email with the link, so try the next one.
  for (const evidence of found.matches) {
    const content = await readVerifiedEmployerAccountRecoveryMessage(
      { ticketId: ticket.applicationId, sourceObservationId: ticket.applicationId, mailboxAccountId: mailbox.id }, evidence);
    if (content.status !== "verified") continue;
    // Read the links as of the email's arrival, so an older email still shows its link.
    const links = extractRecoveryLinkCandidates({ portalOrigin: origin.origin, text: content.text, html: content.html,
      receivedAt: evidence.receivedAt, now: Date.parse(evidence.receivedAt), subjectKind: kind })
      .map(link => link.url)
      // Every Workday tenant is a different employer.
      .filter(url => rootOf(origin.hostname) !== "myworkdayjobs.com" || new URL(url).origin === origin.origin)
      .slice(0, 5);
    const read = kind === "email_verification" ? readEmployerEmailVerificationCode(content.text, content.html) : null;
    const code = read?.status === "ready" ? read.code : null;
    if (!links.length && !code) {
      console.warn(`[muse-reset] ${JSON.stringify({ step: "read_email", site: origin.hostname, links: describeEmailLinks(content.html, content.text) })}`);
      continue;
    }
    await note(ticket, `read ${kind === "password_reset" ? "a password reset" : "an account verification"} email for ${origin.origin}`);
    return { status: "found" as const, loginEmail: recipient, receivedAt: evidence.receivedAt, links, code };
  }
  return waiting(["no_link_in_email"]);
}

export async function saveMuseAccountPassword(input: { applicationId: unknown; siteOrigin: unknown; password: unknown; keyCandidateId: string | null }) {
  const origin = siteOrigin(input.siteOrigin);
  const password = input.password;
  if (typeof password !== "string" || password.length < 8 || password.length > 2048 || /[\p{Cc}\p{Cf}]/u.test(password))
    throw new MuseResetError("invalid_password", "The password must be 8 to 2048 characters with no control characters.");
  if (!isEncryptionAvailable()) throw new MuseResetError("encryption_unavailable", "Credential encryption is unavailable.", 503);
  const ticket = await claimedTicket(input.applicationId, origin, input.keyCandidateId);
  const loginEmail = await findApprovedLoginEmail(ticket.candidate_id);
  if (!loginEmail) throw new MuseResetError("no_login_email", "This candidate has no approved employer login email.", 422);
  const saved = await queryOne<{ id: string }>(
    `WITH inserted AS (INSERT INTO candidate_employer_credential_versions
        (candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,created_by_user_id,idempotency_key)
      VALUES($1::uuid,$2::uuid,$3,$4,$5,'ae_reset','pending',$6::uuid,$7::uuid) RETURNING id,candidate_id,application_id),
      audit AS (INSERT INTO candidate_employer_credential_version_events(version_id,candidate_id,application_id,actor_user_id,action)
        SELECT id,candidate_id,application_id,$6::uuid,'credential_captured' FROM inserted)
     SELECT id FROM inserted`,
    [ticket.candidate_id, ticket.applicationId, origin.origin, loginEmail, await encryptSecret(password), ticket.claimed_by, randomUUID()]);
  if (!saved) throw new MuseResetError("save_failed", "The password was not saved.", 500);
  await query(pruneEmployerCredentialHistorySql, [ticket.candidate_id, origin.origin]);
  await note(ticket, `saved a new password for ${origin.origin}`);
  return { status: "saved" as const, versionId: saved.id };
}

/**
 * Saves a login Muse created or used on any job site, so staff and the worker can open the same account.
 * Takes a ticket in any state (applied or no longer claimed too), or a candidate with no ticket.
 */
export async function saveMuseSiteLogin(input: { applicationId?: unknown; candidateId?: unknown; siteOrigin: unknown; password: unknown;
  kind?: unknown; loginEmail?: unknown; keyCandidateId: string | null; keyOwnerUserId: string | null }) {
  const kind = input.kind === undefined ? "login" : input.kind;
  if (kind !== "signup" && kind !== "login") throw new MuseResetError("validation_error", "kind must be signup or login.");
  const given = (value: unknown) => value !== undefined && value !== null;
  for (const id of [input.applicationId, input.candidateId])
    if (given(id) && (typeof id !== "string" || !uuid.test(id))) throw new MuseResetError("validation_error", "applicationId and candidateId must be ids.");
  if (!given(input.applicationId) && !given(input.candidateId))
    throw new MuseResetError("validation_error", "Send the ticket's applicationId, or the candidateId when there is no ticket.");
  if (given(input.loginEmail) && typeof input.loginEmail !== "string") throw new MuseResetError("invalid_email", "loginEmail must be the email used to sign in.");
  try {
    const site = employerLoginSite(input.siteOrigin);
    const applicationId = given(input.applicationId) ? input.applicationId as string : undefined;
    const ticket = applicationId ? await queryOne<{ candidate_id: string; status: string; claimed_by: string | null; muse_number: number | null }>(
      `SELECT a.candidate_id,a.status,k.claimed_by,k.muse_number FROM applications a
         LEFT JOIN muse_claims k ON k.application_id=a.id WHERE a.id=$1::uuid`, [applicationId]) : null;
    if (applicationId && !ticket) throw new MuseResetError("ticket_unavailable", "That ticket was not found.", 404);
    const candidateId = ticket?.candidate_id ?? input.candidateId as string;
    if (given(input.candidateId) && input.candidateId !== candidateId) throw new MuseResetError("candidate_mismatch", "That ticket belongs to another candidate.", 409);
    if (input.keyCandidateId && input.keyCandidateId !== candidateId) throw new MuseResetError("forbidden", "This key cannot act for this candidate.", 403);
    // The table records which staff login saved each password: the Muse that holds the ticket, else the key's owner.
    // The Muse key has no owner, so the last resort is the staff login that most recently claimed a ticket as Muse.
    const actorUserId = ticket?.claimed_by ?? input.keyOwnerUserId ?? (await queryOne<{ claimed_by: string }>(
      "SELECT claimed_by FROM muse_claims WHERE claimed_by IS NOT NULL ORDER BY claimed_at DESC LIMIT 1"))?.claimed_by;
    if (!actorUserId) throw new MuseResetError("key_owner_required", "No Muse login was found to record the save under. Claim a ticket as Muse first.", 403);
    const saved = await saveEmployerLogin({ candidateId, actorUserId, site, kind, password: input.password,
      ...(given(input.loginEmail) && { loginEmail: input.loginEmail as string }), ...(applicationId && { applicationId }) });
    if (applicationId && ticket) await query("INSERT INTO application_events (application_id,from_status,to_status,note) VALUES ($1::uuid,$2,$2,$3)",
      [applicationId, ticket.status, `Muse${ticket.muse_number ? ` ${ticket.muse_number}` : ""} saved a login for ${site}`]);
    return { status: "saved" as const, versionId: saved.versionId, site: saved.site, loginEmail: saved.loginEmail };
  } catch (error) {
    if (error instanceof EmployerLoginError) throw new MuseResetError(error.code, error.message, error.status);
    throw error;
  }
}

export async function recordMuseAccountOutcome(input: { applicationId: unknown; siteOrigin: unknown; versionId: unknown; outcome: unknown; keyCandidateId: string | null }) {
  const origin = siteOrigin(input.siteOrigin);
  if (typeof input.versionId !== "string" || !uuid.test(input.versionId) || (input.outcome !== "worked" && input.outcome !== "failed"))
    throw new MuseResetError("validation_error", "Send the versionId and outcome worked or failed.");
  const ticket = await claimedTicket(input.applicationId, origin, input.keyCandidateId);
  const state = input.outcome === "worked" ? "confirmed" : "invalid";
  const changed = await queryOne<{ id: string }>(
    `WITH changed AS (UPDATE candidate_employer_credential_versions
        SET state=$5,confirmed_at=CASE WHEN $5='confirmed' THEN now() END,invalidated_at=CASE WHEN $5='invalid' THEN now() END
      WHERE id=$1::uuid AND application_id=$2::uuid AND candidate_id=$3::uuid AND portal_origin=$4 AND source='ae_reset' AND state='pending'
      RETURNING id,candidate_id,application_id),
      audit AS (INSERT INTO candidate_employer_credential_version_events(version_id,candidate_id,application_id,actor_user_id,action)
        SELECT id,candidate_id,application_id,$6::uuid,CASE WHEN $5='confirmed' THEN 'credential_promoted' ELSE 'credential_invalidated' END FROM changed)
     SELECT id FROM changed`,
    [input.versionId, ticket.applicationId, ticket.candidate_id, origin.origin, state, ticket.claimed_by]);
  if (!changed) throw new MuseResetError("credential_state_conflict", "That saved password is no longer waiting for a result.", 409);
  await note(ticket, `reported that the new password for ${origin.origin} ${input.outcome}`);
  return { status: "recorded" as const, state };
}
