import { gmailFetch } from "@/lib/integrations/gmailApi";
import { portalKey } from "@/lib/employerAccountObservation";
import { queryOne } from "@/server/db/neon";
import { getDecryptedGmailAccount, listActiveSharedGmailAccount } from "@/server/repositories/gmailIntegrationRepository";
import { ensureFreshAccessToken } from "@/server/services/gmailSyncService";

type Header = { name: string; value: string };
export type RecoveryEmailTarget = { ticketId: string; sourceObservationId: string; mailboxAccountId: string };
export type RecoveryEmailEvidence = {
  gmailMessageId: string; mailboxAccountId: string; ticketId: string; sourceObservationId: string;
  portalDomain: string; recipient: string; sender: string;
  subject: "email_verification" | "password_reset"; receivedAt: string;
};
export type RecoveryEmailResult = { status: "verified"; evidence: RecoveryEmailEvidence }
  | { status: "unverified" | "unavailable" };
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

function subjectKind(raw: string): RecoveryEmailScope["kind"] | null {
  const value = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (/^(?:verify your email(?: address)?|confirm your email(?: address)?|email verification|confirm your account)$/.test(value)) return "email_verification";
  if (/^(?:reset your password|password reset|password reset request|reset password instructions)$/.test(value)) return "password_reset";
  return null;
}

function authenticated(headers: Header[], senderDomain: string): boolean {
  const auth = headers.findIndex(h => h.name.toLowerCase() === "authentication-results");
  if (auth < 0 || values(headers, "authentication-results").length !== 1) return false;
  const hops = headers.slice(0, auth).filter(h => h.name.toLowerCase() === "received");
  if (hops.length !== 1 || !/\bby\s+mx\.google\.com\s+with\s+E?SMTPS?\b/i.test(hops[0].value)) return false;
  const results = headers[auth].value.replace(/\r?\n[ \t]+/g, " ").split(";").map(v => v.trim());
  if (results.shift()?.toLowerCase() !== "mx.google.com") return false;
  if (!results.some(v => /^dmarc=pass\b/i.test(v) && new RegExp(`(?:^|\\s)header\\.from=${senderDomain.replace(/\./g, "\\.")}(?:\\s|$)`, "i").test(v))) return false;
  const signatures = values(headers, "dkim-signature");
  if (signatures.length !== 1) return false;
  const tags = new Map(signatures[0].split(";").map(v => /^([a-z]+)\s*=\s*(.*)$/i.exec(v.trim())).filter(v => v !== null).map(v => [v[1].toLowerCase(), v[2].trim()]));
  if (tags.get("d")?.toLowerCase() !== senderDomain || !tags.get("s") || tags.has("l")) return false;
  const signed = new Set((tags.get("h") ?? "").toLowerCase().split(":").map(v => v.trim()));
  if (!["from", "to", "subject", "date"].every(v => signed.has(v))) return false;
  const prefix = tags.get("b")?.replace(/\s/g, "").slice(0, 8);
  if (!prefix || prefix.length < 6) return false;
  return results.some(v => /^dkim=pass\b/i.test(v) &&
    new RegExp(`(?:^|\\s)header\\.i=[^\\s]*@${senderDomain.replace(/\./g, "\\.")}(?:\\s|$)`, "i").test(v) &&
    v.includes(`header.s=${tags.get("s")}`) && v.includes(`header.b=${prefix}`));
}

/** Pure metadata check. It never reads snippet, MIME parts, or message body. */
export function matchRecoveryEmail(scope: RecoveryEmailScope, message: MetadataMessage, mailboxEmail: string): RecoveryEmailEvidence | null {
  const requested = Date.parse(scope.requestedAt);
  const received = Number(message.internalDate);
  if (!uuid.test(scope.ticketId) || !uuid.test(scope.sourceObservationId) || !uuid.test(scope.mailboxAccountId) ||
      !uuid.test(scope.candidateId) || !email(scope.recipient) || email(scope.recipient) !== scope.recipient ||
      !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(scope.portalDomain) ||
      !Number.isFinite(requested) || !Number.isSafeInteger(received) ||
      received < requested - 60_000 || received > requested + windowMs ||
      typeof message.id !== "string" || !messageIdPattern.test(message.id) ||
      !Array.isArray(message.labelIds) || message.labelIds.some(v => ["SENT", "DRAFT", "TRASH", "SPAM"].includes(v))) return null;
  const headers = message.payload?.headers;
  if (!Array.isArray(headers) || headers.length > 128 || headers.some(h => typeof h?.name !== "string" || typeof h.value !== "string" || h.value.length > 4096)) return null;
  const sender = email(one(headers, "from") ?? "");
  const recipient = email(one(headers, "to") ?? "");
  const delivered = email(one(headers, "delivered-to") ?? "");
  const rawSubject = one(headers, "subject");
  const signedDate = one(headers, "date");
  if (!sender || !recipient || recipient !== scope.recipient || delivered !== mailboxEmail ||
      // A forwarded message cannot establish the original request's recipient or delivery.
      recipient !== mailboxEmail || values(headers, "x-forwarded-to").length || values(headers, "resent-to").length ||
      !domainMatches(sender.split("@")[1], scope.portalDomain) || !rawSubject ||
      subjectKind(rawSubject) !== scope.kind || !signedDate || values(headers, "date").length !== 1 ||
      !authenticated(headers, sender.split("@")[1])) return null;
  const sent = Date.parse(signedDate);
  if (!Number.isFinite(sent) || sent < requested - 60_000 || sent > requested + windowMs || sent > received + 60_000 || received - sent > windowMs) return null;
  return { gmailMessageId: message.id, mailboxAccountId: scope.mailboxAccountId,
    ticketId: scope.ticketId, sourceObservationId: scope.sourceObservationId,
    portalDomain: scope.portalDomain, recipient, sender, subject: scope.kind,
    receivedAt: new Date(received).toISOString() };
}

type DbScope = { candidate_id: string; job_url: string; portal_origin: string; portal_key: string;
  login_email: string; event_type: string; occurred_at: string; identity_matched: boolean };

/** Resolve the exact ticket and its candidate-attested account observation before touching Gmail. */
export async function locateEmployerAccountRecoveryEmail(target: RecoveryEmailTarget): Promise<RecoveryEmailResult> {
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
  const account = await getDecryptedGmailAccount(target.mailboxAccountId);
  if (!account || account.status !== "active" || email(account.email ?? "") !== recipient ||
      (account.candidate_id !== row.candidate_id &&
        !(account.candidate_id === null && (await listActiveSharedGmailAccount())?.id === account.id))) return { status: "unverified" };
  const scope: RecoveryEmailScope = { ...target, candidateId: row.candidate_id, recipient,
    portalDomain: url.hostname.toLowerCase(), requestedAt: row.occurred_at,
    kind: row.event_type === "reset_submitted" ? "password_reset" : "email_verification" };
  try {
    const token = await ensureFreshAccessToken(account);
    const requested = Date.parse(scope.requestedAt);
    if (!Number.isFinite(requested)) return { status: "unverified" };
    const q = `to:${recipient} from:${scope.portalDomain} after:${Math.floor((requested - 60_000) / 1000) - 1} before:${Math.ceil((requested + windowMs) / 1000) + 1}`;
    const list = await (await gmailFetch(`/messages?${new URLSearchParams({ q, maxResults: String(maxMessages), fields: "messages/id,nextPageToken" })}`, token,
      { signal: AbortSignal.timeout(8_000) })).json() as { messages?: { id?: unknown }[]; nextPageToken?: unknown };
    if (list.nextPageToken || !Array.isArray(list.messages) || list.messages.length > maxMessages) return { status: "unverified" };
    const matches: RecoveryEmailEvidence[] = [];
    for (const item of list.messages) {
      if (typeof item.id !== "string" || !messageIdPattern.test(item.id)) return { status: "unverified" };
      const params = new URLSearchParams({ format: "metadata", metadataHeaders: "From" });
      for (const name of ["To", "Subject", "Date", "Delivered-To", "Received", "Authentication-Results", "DKIM-Signature", "X-Forwarded-To", "Resent-To"]) params.append("metadataHeaders", name);
      const message = await (await gmailFetch(`/messages/${encodeURIComponent(item.id)}?${params}`, token,
        { signal: AbortSignal.timeout(8_000) })).json() as MetadataMessage;
      if (message.id !== item.id) return { status: "unverified" };
      const evidence = matchRecoveryEmail(scope, message, recipient);
      if (evidence) matches.push(evidence);
    }
    return matches.length === 1 ? { status: "verified", evidence: matches[0] } : { status: "unverified" };
  } catch {
    // gmailFetch errors can include provider text; never propagate or log it here.
    return { status: "unavailable" };
  }
}
