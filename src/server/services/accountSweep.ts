// Resets the password of every employer account a candidate already has, without a ticket,
// and saves each one. Workday only. One named worker PC calls it (scripts/sweep-account-passwords.cjs
// in talent-os-ai). The accounts are the ones the shared mailbox has had account email from.
// Passwords and links are never logged.
import { createHash, randomUUID } from "node:crypto";
import { query, queryOne } from "@/server/db/neon";
import { encryptSecret, isEncryptionAvailable } from "@/server/security/secretCrypto";
import { listActiveSharedGmailAccount } from "@/server/repositories/gmailIntegrationRepository";
import { findApprovedLoginEmail } from "@/server/services/candidateAccountEmail";
import { findRecentEmployerAccountEmails, readVerifiedEmployerAccountRecoveryMessage } from "@/server/services/employerAccountRecoveryEmailLocator";
import { extractRecoveryLinkCandidates } from "@/server/services/accountRecoveryEmailContent";
import { isAutomationEffective } from "@/server/services/automationControls";
import { BrowserWorkerQueueError, workerHash } from "@/server/services/browserWorkerQueueService";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const workdayOrigin = /^https:\/\/([a-z0-9][a-z0-9-]{0,62})\.wd\d+\.myworkdayjobs\.com$/;

/** No password TalentOS knows to work, from the worker or from staff. */
const noWorkingPassword = (candidate: string, origin: string) =>
  `NOT EXISTS (SELECT 1 FROM candidate_employer_credentials k WHERE k.candidate_id=${candidate} AND k.portal_origin=${origin} AND k.state='confirmed')
   AND NOT EXISTS (SELECT 1 FROM candidate_employer_credential_versions v WHERE v.candidate_id=${candidate} AND v.portal_origin=${origin}
     AND (v.state='confirmed' OR (v.state='pending' AND v.source LIKE 'ae\\_%')))`;

// Workday's account mail comes from <employer>@myworkday.com or <employer>@otp.workday.com.
const mailAccounts = `SELECT m.candidate_id, lower(split_part(m.sender_email,'@',1)) AS tenant, max(m.sent_at) AS last_mail_at
    FROM candidate_account_mail_events m JOIN candidates c ON c.id=m.candidate_id AND c.status='active'
   WHERE lower(m.sender_email) LIKE '%@otp.workday.com' OR lower(m.sender_email) LIKE '%@myworkday.com'
   GROUP BY 1,2`;

// The sign-in address is taken from any job link or Workday email that names the employer's site.
const address = "https://([A-Za-z0-9-]+)\\.(wd[0-9]+)\\.myworkdayjobs\\.com/(?:[a-z]{2}-[A-Z]{2}/)?([A-Za-z0-9_-]+)";
const listSql = `WITH accounts AS (${mailAccounts}),
  links AS (
    SELECT regexp_matches(concat_ws(' ',apply_url,source_url), $1, 'g') AS m FROM jobs
     WHERE apply_url ILIKE '%.myworkdayjobs.com/%' OR source_url ILIKE '%.myworkdayjobs.com/%'
    UNION ALL
    SELECT regexp_matches(concat_ws(' ',body_text,body_html), $1, 'g') FROM email_communications
     WHERE from_email ILIKE '%workday%'),
  sites AS (
    SELECT DISTINCT ON (tenant) tenant, origin, site FROM (
      SELECT lower(m[1]) AS tenant, 'https://'||lower(m[1])||'.'||lower(m[2])||'.myworkdayjobs.com' AS origin, m[3] AS site, count(*) AS seen
        FROM links GROUP BY 1,2,3) found
     WHERE lower(site) NOT IN ('wday','login','passwordreset','activate')
     ORDER BY tenant, seen DESC, site)
 SELECT a.candidate_id AS "candidateId", a.tenant, s.origin, s.site, a.last_mail_at::text AS "lastMailAt"
   FROM accounts a LEFT JOIN sites s ON s.tenant=a.tenant
  WHERE s.origin IS NULL OR (${noWorkingPassword("a.candidate_id", "s.origin")}
    AND (SELECT count(*) FROM candidate_employer_account_events e WHERE e.candidate_id=a.candidate_id
          AND e.portal_origin=s.origin AND e.event_type='reset_submitted' AND e.occurred_at>now()-interval '24 hours') < 2)
  ORDER BY s.origin IS NULL, a.last_mail_at DESC`;

async function sweepWorker(request: Request): Promise<string> {
  const label = process.env.ACCOUNT_SWEEP_WORKER?.trim();
  // Off unless the owner names the one PC that may do this, and the reset bot is not paused.
  if (!label || !(await isAutomationEffective("account_recovery"))) throw new BrowserWorkerQueueError(404, "Account sweep is disabled");
  const worker = await queryOne<{ id: string }>(
    "SELECT id FROM browser_worker_queue_workers WHERE credential_hash=$1 AND revoked_at IS NULL AND label=$2",
    [workerHash(request), label]);
  if (!worker) throw new BrowserWorkerQueueError(403, "This worker may not sweep accounts");
  if (!isEncryptionAvailable()) throw new BrowserWorkerQueueError(503, "Credential encryption is unavailable");
  return worker.id;
}

type Attempt = { candidate_id: string; portal_origin: string; login_email: string; occurred_at: string };

/** An attempt this worker opened in the last half hour, which is as long as a reset link is read for. */
async function openAttempt(workerId: string, attemptId: unknown): Promise<Attempt> {
  if (typeof attemptId !== "string" || !uuid.test(attemptId)) throw new BrowserWorkerQueueError(400, "Invalid attempt");
  const attempt = await queryOne<Attempt>(
    `SELECT e.candidate_id,e.portal_origin,e.login_email,e.occurred_at::text FROM candidate_employer_account_events e
       JOIN candidates c ON c.id=e.candidate_id AND c.status='active'
      WHERE e.instance_id=$1::uuid AND e.event_id=$2::uuid AND e.event_type='reset_submitted'
        AND e.occurred_at>now()-interval '30 minutes'`, [workerId, attemptId]);
  if (!attempt) throw new BrowserWorkerQueueError(404, "No open attempt");
  return attempt;
}

async function start(workerId: string, candidateId: unknown, origin: unknown) {
  if (typeof candidateId !== "string" || !uuid.test(candidateId) || typeof origin !== "string" || !workdayOrigin.test(origin))
    throw new BrowserWorkerQueueError(400, "Send a candidate and a Workday sign-in site");
  const loginEmail = await findApprovedLoginEmail(candidateId);
  if (!loginEmail) throw new BrowserWorkerQueueError(422, "This candidate has no approved employer login email");
  const attemptId = randomUUID();
  // Only for an account the mailbox has seen, with no working password, at most twice in 24 hours.
  const opened = await queryOne<{ id: string }>(
    `INSERT INTO candidate_employer_account_events
       (event_id,candidate_id,instance_id,portal_key,portal_origin,page_url,login_email,event_type,password_field_seen,occurred_at,content_hash)
     SELECT $1::uuid,$2::uuid,$3::uuid,$4::text,$4::text,$4::text||'/',$5,'reset_submitted',true,now(),$6
      WHERE EXISTS (SELECT 1 FROM (${mailAccounts}) a WHERE a.candidate_id=$2::uuid AND a.tenant=$7)
        AND ${noWorkingPassword("$2::uuid", "$4::text")}
        AND (SELECT count(*) FROM candidate_employer_account_events e WHERE e.candidate_id=$2::uuid
              AND e.portal_origin=$4::text AND e.event_type='reset_submitted' AND e.occurred_at>now()-interval '24 hours') < 2
     RETURNING id`,
    [attemptId, candidateId, workerId, origin, loginEmail,
      createHash("sha256").update(`${candidateId}:${origin}:${attemptId}`).digest("hex"), workdayOrigin.exec(origin)![1]]);
  if (!opened) throw new BrowserWorkerQueueError(409, "This account is not due for a reset");
  return { attemptId, loginEmail };
}

async function link(workerId: string, attemptId: unknown) {
  const attempt = await openAttempt(workerId, attemptId);
  const mailbox = await listActiveSharedGmailAccount();
  if (!mailbox) throw new BrowserWorkerQueueError(503, "Shared recovery mailbox is unavailable");
  // The mailbox lookup takes a ticket id only to tie the two reads together. There is no ticket here.
  const ticketId = attemptId as string;
  const target = { ticketId, candidateId: attempt.candidate_id, recipient: attempt.login_email,
    portalDomain: new URL(attempt.portal_origin).hostname, kind: "password_reset" as const, mailboxAccountId: mailbox.id };
  const found = await findRecentEmployerAccountEmails(target);
  if (!found) throw new BrowserWorkerQueueError(503, "Shared recovery mailbox is unavailable");
  const since = Date.parse(attempt.occurred_at) - 60_000;
  for (const evidence of found.matches.filter(item => Date.parse(item.receivedAt) >= since)) {
    const content = await readVerifiedEmployerAccountRecoveryMessage(
      { ticketId, sourceObservationId: ticketId, mailboxAccountId: mailbox.id }, evidence);
    if (content.status !== "verified") continue;
    // Every Workday tenant is a different employer.
    const url = extractRecoveryLinkCandidates({ portalOrigin: attempt.portal_origin, text: content.text, html: content.html,
      receivedAt: evidence.receivedAt, now: Date.parse(evidence.receivedAt), subjectKind: "password_reset" })
      .map(item => item.url).find(item => new URL(item).origin === attempt.portal_origin);
    if (url) return { status: "found" as const, link: url };
  }
  return { status: "waiting" as const };
}

/** Saved before the site gets it, so a reset can never leave a password nobody has. */
async function save(workerId: string, attemptId: unknown, password: unknown) {
  if (typeof password !== "string" || password.length < 8 || password.length > 64 || /[\p{Cc}\p{Cf}]/u.test(password))
    throw new BrowserWorkerQueueError(400, "Invalid password");
  const attempt = await openAttempt(workerId, attemptId);
  const saved = await queryOne<{ candidate_id: string }>(
    `INSERT INTO candidate_employer_credentials
       (candidate_id,portal_origin,login_email,encrypted_password,state,created_by_worker_id,updated_at)
     VALUES ($1::uuid,$2,$3,$4,'pending',$5::uuid,now())
     ON CONFLICT (candidate_id,portal_origin) DO UPDATE SET login_email=EXCLUDED.login_email,
       encrypted_password=EXCLUDED.encrypted_password,created_by_worker_id=EXCLUDED.created_by_worker_id,updated_at=now()
     WHERE candidate_employer_credentials.state='pending'
     RETURNING candidate_id`,
    [attempt.candidate_id, attempt.portal_origin, attempt.login_email, await encryptSecret(password), workerId]);
  if (!saved) throw new BrowserWorkerQueueError(409, "A working password is already saved for this account");
  return { status: "saved" as const };
}

/** A sign-in with the saved password worked. Anything else leaves it unconfirmed. */
async function confirm(workerId: string, attemptId: unknown) {
  const attempt = await openAttempt(workerId, attemptId);
  const changed = await query<{ candidate_id: string }>(
    `UPDATE candidate_employer_credentials SET state='confirmed',confirmed_at=now(),updated_at=now()
      WHERE candidate_id=$1::uuid AND portal_origin=$2 AND state='pending' AND created_by_worker_id=$3::uuid
        AND updated_at>=$4::timestamptz RETURNING candidate_id`,
    [attempt.candidate_id, attempt.portal_origin, workerId, attempt.occurred_at]);
  if (!changed.length) throw new BrowserWorkerQueueError(409, "No password from this attempt is waiting");
  return { status: "confirmed" as const };
}

const fields: Record<string, string[]> = {
  list: [], start: ["candidateId", "origin"], link: ["attemptId"], save: ["attemptId", "password"], confirm: ["attemptId"],
};

export async function accountSweep(request: Request, raw: unknown) {
  const workerId = await sweepWorker(request);
  const body = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const allowed = Object.prototype.hasOwnProperty.call(fields, String(body.action)) ? fields[String(body.action)] : null;
  if (!allowed || Object.keys(body).some(key => key !== "action" && !allowed.includes(key)))
    throw new BrowserWorkerQueueError(400, "Invalid account sweep request");
  if (body.action === "start") return start(workerId, body.candidateId, body.origin);
  if (body.action === "link") return link(workerId, body.attemptId);
  if (body.action === "save") return save(workerId, body.attemptId, body.password);
  if (body.action === "confirm") return confirm(workerId, body.attemptId);
  return { accounts: await query(listSql, [address]) };
}
