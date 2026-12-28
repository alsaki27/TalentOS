import { classifyAccountMail } from "@/lib/integrations/accountMail";
import { GmailHttpError, gmailFetch } from "@/lib/integrations/gmailApi";
import { portalKey } from "@/lib/employerAccountObservation";
import { queryOne } from "@/server/db/neon";
import { getDecryptedGmailAccount, listActiveSharedGmailAccount } from "@/server/repositories/gmailIntegrationRepository";
import { describeEmailWording } from "@/server/services/accountRecoveryEmailContent";
import { ensureFreshAccessToken } from "@/server/services/gmailSyncService";
import { isLocalFakeSharedMailboxId, localFakeGmailFetch, localFakeGmailRequested, localFakeGmailToken, localFakeSharedMailboxAccount } from "@/server/services/localFakeGmailMailbox";

type Header = { name: string; value: string };
export type RecoveryEmailTarget = { ticketId: string; sourceObservationId: string; mailboxAccountId: string };
export type RecoveryEmailEvidence = {
  gmailMessageId: string; mailboxAccountId: string; ticketId: string; sourceObservationId: string;
  portalDomain: string; recipient: string; sender: string;
  subject: "email_verification" | "password_reset"; receivedAt: string;
};
export type RecoveryEmailResult = { status: "verified"; evidence: RecoveryEmailEvidence }
  | { status: "unverified" | "unavailable" };
export type RecoveryMessageContent = { status: "verified"; text: string; html: string; parts?: string[] }
  | { status: "unavailable" | "unverified" };
export type RecoveryEmailScope = {
  ticketId: string; sourceObservationId: string; mailboxAccountId: string;
  candidateId: string; recipient: string; portalDomain: string; requestedAt: string;
  kind: "email_verification" | "password_reset";
};
export type MetadataMessage = { id?: unknown; internalDate?: unknown; labelIds?: unknown; payload?: { headers?: unknown } };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const emailPattern = /^[a-z0-9.!#$%&'*+\-/=?^_`{|}~]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const messageIdPattern = /^[a-z0-9_-]{1,128}$/i;
const windowMs = 30 * 60_000;
const maxMessages = 10;
// Exact domains observed in the owner-approved Gmail header review. Keep this
// allowlist exact: lookalike and subdomain senders must not inherit trust.
const recoverySenderAuthDomains: Record<string, readonly string[]> = {
  "bureauveritas.com": ["bureauveritas.com"],
  "paycomonline.com": ["paycomonline.com"],
  "notifications.ukg.net": ["notifications.ukg.net", "ukg.net"],
  "alert.refer.io": ["alert.refer.io", "refer.io"],
  "otp.workday.com": ["otp.workday.com", "workday.com"],
  // Candidate account mail: "<tenant>@myworkday.com", subject "Verify your candidate account".
  // Every tenant shares this domain, so the link itself must still be on the ticket's own tenant.
  "myworkday.com": ["myworkday.com"],
  "icims.com": ["icims.com"],
};
const recoverySenderDomains = new Set(Object.keys(recoverySenderAuthDomains));
// Forwarded mail is accepted only when the exact sender domain is known to
// belong to the ATS family hosting this ticket. Employer notifications that
// are not reliably tied to an ATS host remain intentionally unmapped.
const recoverySenderPortalRoots: Record<string, readonly string[]> = {
  "otp.workday.com": ["myworkdayjobs.com"],
  "myworkday.com": ["myworkdayjobs.com"],
  "paycomonline.com": ["paycomonline.net"],
  "notifications.ukg.net": ["ultipro.com"],
  "icims.com": ["icims.com"],
};

function email(value: string): string | null {
  const trimmed = value.trim();
  const match = /^(?:[^<>,;\r\n]*<([^<>,;\r\n]+)>|([^<>,;\r\n]+))$/.exec(trimmed);
  const address = (match?.[1] ?? match?.[2] ?? "").trim().toLowerCase();
  return emailPattern.test(address) && address.length <= 320 ? address : null;
}

function values(headers: Header[], key: string): string[] {
  return headers.filter(h => h.name.toLowerCase() === key).map(h => h.value.replace(/\r?\n[ \t]+/g, " ").trim());
}

function one(headers: Header[], key: string): string | null {
  const found = values(headers, key);
  return found.length === 1 ? found[0] : null;
}

function domainMatches(domain: string, portal: string): boolean {
  return domain === portal || domain.endsWith(`.${portal}`);
}

export function forwardedSenderMatchesPortal(senderDomain: string, portalDomain: string): boolean {
  const roots = recoverySenderPortalRoots[senderDomain];
  return !!roots?.some(root => domainMatches(portalDomain, root));
}

function subjectKind(raw: string): RecoveryEmailScope["kind"] | null {
  const value = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (/^(?:verify your email(?: address)?|confirm your email(?: address)?|email verification|confirm your account|verify your candidate account)$/.test(value)) return "email_verification";
  if (/^(?:reset your password|password reset|password reset request|reset password instructions)$/.test(value)) return "password_reset";
  // Workday calls the same thing a "candidate account" password. A notice that a password was already changed isn't a request.
  if (/^(?:please )?(?:reset|change) (?:your |the )?(?:candidate |candidate home |workday )?(?:account )?password$/.test(value) ||
      /^(?:your )?(?:candidate |candidate home |workday )?(?:account )?password reset(?: request| instructions| link)?$/.test(value)) return "password_reset";
  return null;
}

/** The first authentication rule a message fails, as a fixed code, or null when it passes them all. */
function authenticationFailure(headers: Header[], senderDomain: string): string | null {
  const authHeaders = values(headers, "authentication-results");
  if (authHeaders.length !== 1) return "auth_results_count";
  const auth = authHeaders[0].replace(/\r?\n[ \t]+/g, " ");
  if (!/^mx\.google\.com\s*;/i.test(auth)) return "auth_results_host";
  const alignedDomains = recoverySenderAuthDomains[senderDomain] ?? [senderDomain];
  const domainPattern = alignedDomains.map(domain => domain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const dmarcAligned = new RegExp(`\\bdmarc=pass\\b[^;]*\\bheader\\.from=(?:${domainPattern})(?:\\s|;|$)`, "i").test(auth);
  const signatures = values(headers, "dkim-signature");
  const alignedSignature = signatures.some(raw => {
    const tags = new Map(raw.split(";").map(v => /^([a-z]+)\s*=\s*(.*)$/i.exec(v.trim())).filter(v => v !== null).map(v => [v[1].toLowerCase(), v[2].trim()]));
    if (!alignedDomains.includes(tags.get("d")?.toLowerCase() ?? "") || !tags.get("s") || tags.has("l")) return false;
    const signed = new Set((tags.get("h") ?? "").toLowerCase().split(":").map(v => v.trim()));
    if (!["from", "to", "subject", "date"].every(v => signed.has(v))) return false;
    const prefix = tags.get("b")?.replace(/\s/g, "").slice(0, 8);
    return !!prefix && prefix.length >= 6 && auth.split(";").some(v => /^dkim=pass\b/i.test(v.trim()) &&
      new RegExp(`(?:^|\\s)header\\.i=[^\\s]*@(?:${domainPattern})(?:\\s|$)`, "i").test(v) &&
      v.includes(`header.s=${tags.get("s")}`) && v.includes(`header.b=${prefix}`));
  });
  if (!dmarcAligned) return "dmarc";
  if (!alignedSignature) return "dkim";

  const forwarded = values(headers, "x-forwarded-to").length > 0 || values(headers, "resent-to").length > 0;
  const received = values(headers, "received");
  if (!forwarded) return received.length === 1 && /\bby\s+mx\.google\.com\s+with\s+E?SMTPS?\b/i.test(received[0]) ? null : "received";

  if (!/\barc=pass\b/i.test(auth)) return "arc_result";
  const aar = values(headers, "arc-authentication-results");
  const seals = values(headers, "arc-seal");
  const messageSignatures = values(headers, "arc-message-signature");
  if (!aar.length || aar.length > 10 || seals.length !== aar.length || messageSignatures.length !== aar.length) return "arc_count";
  const parseIndex = (v: string) => Number((/\bi\s*=\s*(\d+)/i.exec(v) ?? [])[1]);
  const indices = [...aar, ...seals, ...messageSignatures].map(parseIndex);
  if (indices.some(i => !Number.isInteger(i) || i < 1 || i > aar.length) ||
      new Set(indices).size !== aar.length || new Set(aar.map(parseIndex)).size !== aar.length) return "arc_index";
  const byIndex = (list: string[]) => new Map(list.map(v => [parseIndex(v), v]));
  const sealByIndex = byIndex(seals);
  const signatureByIndex = byIndex(messageSignatures);
  for (let i = 1; i <= aar.length; i++) {
    const seal = sealByIndex.get(i) ?? "";
    const signature = signatureByIndex.get(i) ?? "";
    if (!/\bd=google\.com\b/i.test(seal) || !/\bd=google\.com\b/i.test(signature)) return "arc_signer";
    const cv = /\bcv=([a-z]+)/i.exec(seal)?.[1]?.toLowerCase();
    if (i === aar.length ? cv !== "pass" : (i === 1 ? cv !== "none" : cv !== "pass")) return "arc_chain";
  }
  const originalAuthentication = (byIndex(aar).get(1) ?? "").replace(/\r?\n[ \t]+/g, " ");
  return new RegExp(`\\bdkim=pass\\b[^;]*\\bheader\\.i=[^\\s]*@(?:${domainPattern})(?:\\s|;|$)`, "i").test(originalAuthentication) &&
    new RegExp(`\\bdmarc=pass\\b[^;]*\\bheader\\.from=(?:${domainPattern})(?:\\s|;|$)`, "i").test(originalAuthentication) ? null : "original_authentication";
}

function headerEmails(headers: Header[], key: string): string[] | null {
  const raw = values(headers, key);
  if (!raw.length || raw.length > 2) return null;
  const parsed = raw.map(value => email(value));
  return parsed.every((value): value is string => value !== null) ? parsed : null;
}

/** Pure metadata check. It never reads snippet, MIME parts, or message body. */
export function matchRecoveryEmail(scope: RecoveryEmailScope, message: MetadataMessage, mailboxEmail: string): RecoveryEmailEvidence | null {
  const checked = checkRecoveryEmail(scope, message, mailboxEmail);
  return "evidence" in checked ? checked.evidence : null;
}

/** The same check, naming the first rule that failed with a fixed code. */
export function checkRecoveryEmail(scope: RecoveryEmailScope, message: MetadataMessage, mailboxEmail: string,
  subjectAllowed = (subject: string) => subjectKind(subject) === scope.kind):
  { evidence: RecoveryEmailEvidence } | { failed: string } {
  const requested = Date.parse(scope.requestedAt);
  const received = Number(message.internalDate);
  if (!uuid.test(scope.ticketId) || !uuid.test(scope.sourceObservationId) || !uuid.test(scope.mailboxAccountId) ||
      !uuid.test(scope.candidateId) || !email(scope.recipient) || email(scope.recipient) !== scope.recipient ||
      !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(scope.portalDomain) ||
      !Number.isFinite(requested) || !Number.isSafeInteger(received) ||
      received < requested - 60_000 || received > requested + windowMs ||
      typeof message.id !== "string" || !messageIdPattern.test(message.id) ||
      !Array.isArray(message.labelIds) || message.labelIds.some(v => ["SENT", "DRAFT", "TRASH", "SPAM"].includes(v))) return { failed: "scope_or_window" };
  const headers = message.payload?.headers;
  if (!Array.isArray(headers) || headers.length > 128 || headers.some(h => typeof h?.name !== "string" || typeof h.value !== "string" || h.value.length > 4096)) return { failed: "header_shape" };
  const sender = email(one(headers, "from") ?? "");
  const to = headerEmails(headers, "to");
  const delivered = headerEmails(headers, "delivered-to");
  const forwardedTo = headerEmails(headers, "x-forwarded-to");
  const rawSubject = one(headers, "subject");
  const signedDate = one(headers, "date");
  const senderDomain = sender?.split("@")[1] ?? "";
  const recipient = to?.length === 1 ? to[0] : null;
  const isForwarded = values(headers, "x-forwarded-to").length > 0 || values(headers, "resent-to").length > 0;
  const deliveryMatches = isForwarded
    ? !!recipient && !!delivered && delivered.length === 2 && new Set(delivered).size === 2 &&
      delivered.includes(recipient) && delivered.includes(mailboxEmail) && forwardedTo?.length === 1 && forwardedTo[0] === mailboxEmail
    : !!recipient && !!delivered && delivered.length === 1 && delivered[0] === mailboxEmail &&
      recipient === mailboxEmail && !values(headers, "resent-to").length;
  const senderAllowed = isForwarded
    ? recoverySenderDomains.has(senderDomain) && forwardedSenderMatchesPortal(senderDomain, scope.portalDomain)
    : domainMatches(senderDomain, scope.portalDomain);
  if (!sender) return { failed: "sender" };
  if (!recipient || recipient !== scope.recipient) return { failed: "recipient" };
  if (!deliveryMatches) return { failed: isForwarded ? "forwarded_delivery" : "direct_delivery" };
  if (!senderAllowed) return { failed: "sender_portal" };
  if (!rawSubject || !subjectAllowed(rawSubject)) return { failed: "subject" };
  if (!signedDate || values(headers, "date").length !== 1) return { failed: "date" };
  const authentication = authenticationFailure(headers, senderDomain);
  if (authentication) return { failed: `authentication:${authentication}` };
  const sent = Date.parse(signedDate);
  if (!Number.isFinite(sent) || sent < requested - 60_000 || sent > requested + windowMs || sent > received + 60_000 || received - sent > windowMs) return { failed: "date" };
  return { evidence: { gmailMessageId: message.id, mailboxAccountId: scope.mailboxAccountId,
    ticketId: scope.ticketId, sourceObservationId: scope.sourceObservationId,
    portalDomain: scope.portalDomain, recipient, sender, subject: scope.kind,
    receivedAt: new Date(received).toISOString() } };
}

/** What a failed match may record: fixed codes, allowlisted domains, and the subject without digits. */
export type RecoveryEmailTrace = (entry: Record<string, unknown>) => void;

function traceMismatch(message: MetadataMessage, failed: string): Record<string, unknown> {
  const headers = (Array.isArray(message.payload?.headers) ? message.payload!.headers : []) as Header[];
  const senderDomain = email(one(headers, "from") ?? "")?.split("@")[1] ?? "";
  const known = recoverySenderDomains.has(senderDomain);
  return { failed, senderDomain: known ? senderDomain : "other",
    ...(known && { subject: (one(headers, "subject") ?? "").replace(/\S*[\d@]\S*/g, "#").slice(0, 80),
      dkimDomains: values(headers, "dkim-signature").map(raw => /(?:^|;)\s*d\s*=\s*([a-z0-9.-]{1,100})/i.exec(raw)?.[1]?.toLowerCase() ?? "?").slice(0, 4),
      counts: Object.fromEntries(["to", "delivered-to", "x-forwarded-to", "received", "authentication-results", "arc-seal"]
        .map(name => [name, values(headers, name).length])) }) };
}

/** Gmail answers 204 with no body when nothing matches a list request that names its fields. */
async function readGmailList(response: Response): Promise<{ messages?: { id?: unknown }[]; nextPageToken?: unknown }> {
  return response.status === 204 ? { messages: [] } : response.json();
}

/** How many recent messages delivered to each address reached the shared mailbox. Counts only; opens no message.
 * A word narrows the count to messages that mention it, such as an employer's name. */
export async function countForwardedMail(addresses: string[], days: number, word?: string): Promise<(number | null)[]> {
  const shared = await listActiveSharedGmailAccount();
  const mention = word && /^[a-z0-9-]{2,63}$/i.test(word) ? ` "${word}"` : "";
  // The listed record holds no usable token; only the decrypted one does.
  const account = shared && await getDecryptedGmailAccount(shared.id);
  if (!account || account.status !== "active") return addresses.map(() => null);
  const token = await ensureFreshAccessToken(account);
  const counts: (number | null)[] = [];
  for (const raw of addresses) {
    const address = email(raw);
    if (!address) { counts.push(null); continue; }
    try {
      const params = new URLSearchParams({ q: `deliveredto:${address} newer_than:${days}d${mention}`, maxResults: "100", fields: "messages/id" });
      counts.push((await readGmailList(await gmailFetch(`/messages?${params}`, token, { signal: AbortSignal.timeout(8_000) }))).messages?.length ?? 0);
    } catch (error) {
      console.warn(`[account-readiness] Mail count failed (${error instanceof GmailHttpError ? error.status : "other"}).`);
      counts.push(null);
    }
  }
  return counts;
}

export type AccountMailTrace = { from: string; subject: string; at: string; folder: "inbox" | "spam" | "trash" | "other" };

/** Recent mail to one address from Workday or naming the employer, also in spam and trash. Without an address,
 * Workday's own mail to anyone, which shows mail that was forwarded under another address. For the log only:
 * sender domain, masked subject, time and folder. Opens headers, never a body. Null means the check failed.
 * Over the past year it can also show only Workday's verification mail, only mail naming the employer, or the newest mail of any kind. */
export async function traceAccountMail(address?: string, employer?: string, only?: "verification" | "employer" | "newest"): Promise<AccountMailTrace[] | null> {
  const recipient = address === undefined ? "" : email(address);
  const shared = await listActiveSharedGmailAccount();
  const account = shared && await getDecryptedGmailAccount(shared.id);
  if (recipient === null || (employer !== undefined && !/^[a-z0-9-]{2,63}$/i.test(employer)) || (only && !recipient) || (only === "employer" && !employer) || !account || account.status !== "active") return null;
  try {
    const token = await ensureFreshAccessToken(account);
    const wantedMail = only === "verification" ? "from:otp.workday.com newer_than:365d" : only === "employer" ? `"${employer}" newer_than:365d`
      : only === "newest" ? "newer_than:365d" : `{from:myworkday.com from:otp.workday.com${employer ? ` "${employer}"` : ""}} newer_than:2d`;
    const params = new URLSearchParams({ q: `${recipient && `{deliveredto:${recipient} to:${recipient}} `}${wantedMail}`,
      maxResults: only === "newest" ? "1" : "8", includeSpamTrash: "true", fields: "messages/id" });
    const list = await readGmailList(await gmailFetch(`/messages?${params}`, token, { signal: AbortSignal.timeout(8_000) }));
    const found: AccountMailTrace[] = [];
    for (const { id } of list.messages ?? []) {
      if (typeof id !== "string" || !messageIdPattern.test(id)) continue;
      const wanted = new URLSearchParams({ format: "metadata", metadataHeaders: "From" });
      wanted.append("metadataHeaders", "Subject");
      const message = await (await gmailFetch(`/messages/${id}?${wanted}`, token, { signal: AbortSignal.timeout(8_000) })).json() as MetadataMessage;
      const headers = (Array.isArray(message.payload?.headers) ? message.payload.headers : []) as { name?: string; value?: string }[];
      const header = (name: string) => headers.find(item => item.name?.toLowerCase() === name)?.value ?? "";
      const labels = Array.isArray(message.labelIds) ? message.labelIds : [];
      found.push({ from: /@([a-z0-9.-]{1,120})>?\s*$/i.exec(header("from"))?.[1]?.toLowerCase() ?? "", subject: describeEmailWording("", header("subject")).slice(0, 160),
        at: new Date(Number(message.internalDate) || 0).toISOString(),
        folder: labels.includes("SPAM") ? "spam" : labels.includes("TRASH") ? "trash" : labels.includes("INBOX") ? "inbox" : "other" });
    }
    return found;
  } catch (error) {
    console.warn(`[account-readiness] Mail trace failed (${error instanceof GmailHttpError ? error.status : "other"}).`);
    return null;
  }
}

type DbScope = { candidate_id: string; job_url: string; portal_origin: string; portal_key: string;
  login_email: string; event_type: string; occurred_at: string; identity_matched: boolean };

/**
 * Authentic account emails of one kind for one address and employer site from the last half hour, newest first,
 * held to the same sender, recipient and signature rules as the worker's lookup. Employers word their subjects
 * differently, so any subject that reads as that kind counts. Opens headers only.
 */
export async function findRecentEmployerAccountEmails(input: {
  ticketId: string; candidateId: string; recipient: string; portalDomain: string;
  kind: RecoveryEmailScope["kind"]; mailboxAccountId: string;
}): Promise<{ matches: RecoveryEmailEvidence[]; failed: string[] } | null> {
  const account = await getDecryptedGmailAccount(input.mailboxAccountId);
  if (!account || account.status !== "active" || account.candidate_id !== null) return null;
  const mailbox = email(account.email ?? "");
  if (!mailbox || email(input.recipient) !== input.recipient) return null;
  const requested = Date.now() - windowMs + 60_000;
  const scope: RecoveryEmailScope = { ...input, sourceObservationId: input.ticketId, requestedAt: new Date(requested).toISOString() };
  const token = await ensureFreshAccessToken(account);
  const senderFilter = `{${[input.portalDomain, ...recoverySenderDomains].map(domain => `from:${domain}`).join(" ")}}`;
  const q = `to:${input.recipient} ${senderFilter} after:${Math.floor((requested - 60_000) / 1000) - 1}`;
  const list = await readGmailList(await gmailFetch(`/messages?${new URLSearchParams({ q, maxResults: String(maxMessages), fields: "messages/id" })}`,
    token, { signal: AbortSignal.timeout(8_000) }));
  const failed = new Set<string>();
  const matches: RecoveryEmailEvidence[] = [];
  const category = input.kind === "password_reset" ? "password_reset" : "verification";
  const reads = (subject: string) => classifyAccountMail({ direction: "inbound", subject, bodyText: "" }) === category;
  // Gmail lists the newest first, so the first match is the one a repeated request just sent.
  for (const item of (list.messages ?? []).slice(0, maxMessages)) {
    if (typeof item.id !== "string" || !messageIdPattern.test(item.id)) continue;
    const params = new URLSearchParams({ format: "metadata", metadataHeaders: "From" });
    for (const name of ["To", "Subject", "Date", "Delivered-To", "Received", "Authentication-Results", "DKIM-Signature", "X-Forwarded-To", "Resent-To", "ARC-Authentication-Results", "ARC-Seal", "ARC-Message-Signature"]) params.append("metadataHeaders", name);
    const message = await (await gmailFetch(`/messages/${encodeURIComponent(item.id)}?${params}`, token,
      { signal: AbortSignal.timeout(8_000) })).json() as MetadataMessage;
    const checked = checkRecoveryEmail(scope, message, mailbox, reads);
    if ("evidence" in checked) matches.push(checked.evidence);
    else failed.add(checked.failed);
    if (matches.length === 3) break;
  }
  return { matches, failed: [...failed] };
}

/** Resolve the exact ticket and its candidate-attested account observation before touching Gmail. */
export async function locateEmployerAccountRecoveryEmail(target: RecoveryEmailTarget, trace?: RecoveryEmailTrace): Promise<RecoveryEmailResult> {
  if (![target.ticketId, target.sourceObservationId, target.mailboxAccountId].every(v => uuid.test(v))) return { status: "unverified" };
  const row = await queryOne<DbScope>(`SELECT a.candidate_id,q.job_url,e.portal_origin,e.portal_key,e.login_email,e.event_type,e.occurred_at,
    (lower(btrim(e.login_email)) IN (lower(btrim(coalesce(c.email,''))),lower(btrim(coalesce(c.account_email,''))))
      OR EXISTS (SELECT 1 FROM candidate_application_facts f WHERE f.candidate_id=a.candidate_id AND f.job_id IS NULL
        AND f.section='Employer account' AND f.question_key='employer portal login email alias'
        AND f.value_kind='text' AND f.disposition='known' AND f.source_kind='candidate_attested'
        AND f.review_state='approved' AND (f.expires_at IS NULL OR f.expires_at>now())
        AND lower(btrim(f.answer_value #>> '{}'))=lower(btrim(e.login_email))
        AND NOT EXISTS (SELECT 1 FROM candidate_application_facts newer
          WHERE newer.id=f.id AND newer.revision>f.revision))) AS identity_matched
    FROM applications a JOIN candidates c ON c.id=a.candidate_id
    JOIN LATERAL (SELECT job_url FROM browser_worker_queue_jobs WHERE application_id=a.id AND queue_lane='ai_apply'
      ORDER BY created_at DESC,id DESC LIMIT 1) q ON true
    JOIN candidate_employer_account_events e ON e.id=$2::uuid AND e.candidate_id=a.candidate_id
    WHERE a.id=$1::uuid`, [target.ticketId, target.sourceObservationId]);
  if (!row?.identity_matched || !["signup_submitted", "reset_submitted"].includes(row.event_type)) return { status: "unverified" };
  let url: URL;
  try { url = new URL(row.job_url); } catch { return { status: "unverified" }; }
  if (url.protocol !== "https:" || url.username || url.password || url.origin !== row.portal_origin ||
      portalKey(url) !== row.portal_key || row.portal_key.endsWith("/unmapped")) return { status: "unverified" };
  const recipient = email(row.login_email);
  if (!recipient || recipient !== row.login_email) return { status: "unverified" };
  const fakeMode = localFakeGmailRequested();
  const account = fakeMode
    ? (isLocalFakeSharedMailboxId(target.mailboxAccountId) ? localFakeSharedMailboxAccount() : null)
    : await getDecryptedGmailAccount(target.mailboxAccountId);
  const sharedAccount = fakeMode
    ? account?.candidate_id === null && account.id === target.mailboxAccountId
    : account?.candidate_id === null && (await listActiveSharedGmailAccount())?.id === account.id;
  if (!account || account.status !== "active" ||
      (account.candidate_id === row.candidate_id ? email(account.email ?? "") !== recipient : !sharedAccount)) return { status: "unverified" };
  const mailbox = email(account.email ?? "");
  if (!mailbox) return { status: "unverified" };
  const scope: RecoveryEmailScope = { ...target, candidateId: row.candidate_id, recipient,
    portalDomain: url.hostname.toLowerCase(), requestedAt: row.occurred_at,
    kind: row.event_type === "reset_submitted" ? "password_reset" : "email_verification" };
  try {
    const token = fakeMode ? localFakeGmailToken() : await ensureFreshAccessToken(account);
    const requested = Date.parse(scope.requestedAt);
    if (!Number.isFinite(requested)) return { status: "unverified" };
    const senderFilter = `{${[scope.portalDomain, ...recoverySenderDomains].map(domain => `from:${domain}`).join(" ")}}`;
    const q = `to:${recipient} ${senderFilter} after:${Math.floor((requested - 60_000) / 1000) - 1} before:${Math.ceil((requested + windowMs) / 1000) + 1}`;
    const recoveryFetch = fakeMode ? localFakeGmailFetch : (path: string, accessToken: string, init?: RequestInit) => gmailFetch(path,accessToken,init);
    const list = await readGmailList(await recoveryFetch(`/messages?${new URLSearchParams({ q, maxResults: String(maxMessages), fields: "messages/id,nextPageToken" })}`, token,
      { signal: AbortSignal.timeout(8_000) }) as Response);
    trace?.({ listed: Array.isArray(list.messages) ? list.messages.length : 0 });
    if (list.nextPageToken || !Array.isArray(list.messages) || list.messages.length > maxMessages) return { status: "unverified" };
    const matches: RecoveryEmailEvidence[] = [];
    for (const item of list.messages) {
      if (typeof item.id !== "string" || !messageIdPattern.test(item.id)) return { status: "unverified" };
      const params = new URLSearchParams({ format: "metadata", metadataHeaders: "From" });
      for (const name of ["To", "Subject", "Date", "Delivered-To", "Received", "Authentication-Results", "DKIM-Signature", "X-Forwarded-To", "Resent-To", "ARC-Authentication-Results", "ARC-Seal", "ARC-Message-Signature"]) params.append("metadataHeaders", name);
      const message = await (await recoveryFetch(`/messages/${encodeURIComponent(item.id)}?${params}`, token,
        { signal: AbortSignal.timeout(8_000) })).json() as MetadataMessage;
      if (message.id !== item.id) return { status: "unverified" };
      const checked = checkRecoveryEmail(scope, message, mailbox);
      if ("evidence" in checked) matches.push(checked.evidence);
      else trace?.(traceMismatch(message, checked.failed));
    }
    return matches.length === 1 ? { status: "verified", evidence: matches[0] } : { status: "unverified" };
  } catch {
    // gmailFetch errors can include provider text; never propagate or log it here.
    return { status: "unavailable" };
  }
}

/** Fetch the body only after the metadata-only matcher has uniquely verified it. The caller must discard it. */
export async function readVerifiedEmployerAccountRecoveryMessage(
  target: RecoveryEmailTarget,
  evidence: RecoveryEmailEvidence,
): Promise<RecoveryMessageContent> {
  if (evidence.gmailMessageId.length > 128 || evidence.mailboxAccountId !== target.mailboxAccountId ||
      evidence.ticketId !== target.ticketId || evidence.sourceObservationId !== target.sourceObservationId) return { status: "unverified" };
  const fakeMode = localFakeGmailRequested();
  const account = fakeMode
    ? (isLocalFakeSharedMailboxId(target.mailboxAccountId) ? localFakeSharedMailboxAccount() : null)
    : await getDecryptedGmailAccount(target.mailboxAccountId);
  const shared = fakeMode
    ? account?.candidate_id === null && account.id === target.mailboxAccountId
    : account?.candidate_id === null && (await listActiveSharedGmailAccount())?.id === account.id;
  if (!account || account.status !== "active" || !shared) return { status: "unverified" };
  try {
    const token = fakeMode ? localFakeGmailToken() : await ensureFreshAccessToken(account);
    const params = new URLSearchParams({ format: "full" });
    const recoveryFetch = fakeMode ? localFakeGmailFetch : (path: string, accessToken: string, init?: RequestInit) => gmailFetch(path,accessToken,init);
    const message = await (await recoveryFetch(`/messages/${encodeURIComponent(evidence.gmailMessageId)}?${params}`, token,
      { signal: AbortSignal.timeout(8_000) })).json() as { id?: unknown; payload?: unknown };
    if (message.id !== evidence.gmailMessageId || !message.payload || typeof message.payload !== "object") return { status: "unverified" };
    const chunks: { mimeType: string; data: string }[] = [];
    const parts: string[] = [];
    const visit = (part: unknown, depth: number): void => {
      if (depth > 12 || chunks.length >= 50 || !part || typeof part !== "object") return;
      const item = part as { mimeType?: unknown; body?: { data?: unknown; size?: unknown; attachmentId?: unknown }; parts?: unknown };
      if (typeof item.mimeType === "string" && parts.length < 12) parts.push(`${item.mimeType.toLowerCase().slice(0, 40)}:${Number(item.body?.size) || 0}` +
        (typeof item.body?.data === "string" ? "" : item.body?.attachmentId ? ":attached" : ":none"));
      if (typeof item.mimeType === "string" && typeof item.body?.data === "string" && item.body.data.length <= 2_000_000) {
        chunks.push({ mimeType: item.mimeType.toLowerCase(), data: item.body.data });
      }
      if (Array.isArray(item.parts)) for (const child of item.parts) visit(child, depth + 1);
    };
    visit(message.payload, 0);
    let text = "";
    let html = "";
    for (const chunk of chunks) {
      const decoded = Buffer.from(chunk.data, "base64url").toString("utf8");
      if (chunk.mimeType === "text/plain") text = `${text}\n${decoded}`.slice(0, 1_000_000);
      if (chunk.mimeType === "text/html") html = `${html}\n${decoded}`.slice(0, 1_000_000);
    }
    return text || html ? { status: "verified", text, html, parts } : { status: "unverified" };
  } catch {
    // Never propagate Gmail responses, URLs, or body text into logs/errors.
    return { status: "unavailable" };
  }
}
