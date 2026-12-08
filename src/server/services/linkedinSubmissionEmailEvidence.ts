import { gmailFetch } from "@/lib/integrations/gmailApi";
import { getDecryptedGmailAccount, listActiveSharedGmailAccount } from "@/server/repositories/gmailIntegrationRepository";
import { ensureFreshAccessToken } from "@/server/services/gmailSyncService";

export interface LinkedInSubmissionEmailTarget {
  candidateEmail: string;
  jobUrl: string;
  jobTitle: string;
  company: string;
  authorizedAt: string;
  expiresAt: string;
}

export interface LinkedInSubmissionEmailEvidence {
  gmailMessageId: string;
  mailboxAccountId: string;
  jobId: string;
  receivedAt: string;
  confirmedAt: string;
  timeSource: "signed_email_date" | "gmail_received_at";
}

interface Header { name: string; value: string }
interface Part {
  mimeType?: string;
  filename?: string;
  headers?: Header[];
  body?: { data?: string };
  parts?: Part[];
}
interface ProviderMessage { id: string; labelIds?: string[]; internalDate?: string; payload?: Part }
const sender = "jobs-noreply@linkedin.com";
const maxDeliveryDelay = 24 * 60 * 60 * 1000;
const maxMessages = 8;
const emailPattern = /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/;

function mailbox(value: string): string | null {
  const address = value.trim().match(/^(?:[^<>,;]*<([^<>,;]+)>|([^<>,;]+))$/);
  const email = (address?.[1] ?? address?.[2] ?? "").trim().toLowerCase();
  return emailPattern.test(email) ? email : null;
}

function postingId(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !["www.linkedin.com", "linkedin.com"].includes(url.hostname) || url.port || url.username || url.password) return null;
    return url.pathname.match(/^\/(?:comm\/)?jobs\/view\/(?:[^/]+-)?(\d+)\/?$/i)?.[1] ?? null;
  } catch { return null; }
}

function normalized(value: string): string {
  return value.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
}

function headerValues(headers: Header[], name: string): string[] {
  return headers.filter(h => h.name.toLowerCase() === name).map(h => h.value.replace(/\r?\n[\t ]+/g, " ").trim());
}

function singleHeader(headers: Header[], name: string): string {
  const values = headerValues(headers, name);
  return values.length === 1 ? values[0] : "";
}

// Use the receiving Google MX's result. An Authentication-Results line supplied
// by a sender, quoted in a body, or retained from an earlier hop cannot qualify.
function signedReceiptHeaders(headers: Header[], sharedEmail: string): Set<string> | null {
  if (mailbox(headerValues(headers, "delivered-to")[0] ?? "") !== sharedEmail) return null;
  const authIndex = headers.findIndex(h => h.name.toLowerCase() === "authentication-results");
  if (authIndex < 0) return null;
  const precedingHops = headers.slice(0, authIndex).filter(h => h.name.toLowerCase() === "received");
  const inboundGoogleHop = /\bby\s+mx\.google\.com\s+with\s+E?SMTPS?\b/i;
  if (!precedingHops.length || !inboundGoogleHop.test(precedingHops[precedingHops.length - 1].value)
    || precedingHops.slice(0, -1).some(h => !/^\s*by\s+[^\s]+\s+with\s+SMTP\b/i.test(h.value))) return null;
  const results = headerValues(headers, "authentication-results")[0].split(";").map(s => s.trim());
  if (results.shift()?.toLowerCase() !== "mx.google.com") return null;
  const property = (value: string, key: string) => value.split(/\s+/).find(v => v.toLowerCase().startsWith(key + "="))?.slice(key.length + 1);
  if (!results.some(v => /^dmarc=pass\b/i.test(v) && property(v, "header.from")?.toLowerCase() === "linkedin.com")) return null;
  for (const result of results.filter(v => /^dkim=pass\b/i.test(v))) {
    const signatureId = property(result, "header.b");
    const selector = property(result, "header.s");
    if (!signatureId || signatureId.length < 6 || !selector || !/@linkedin\.com$/i.test(property(result, "header.i") ?? "")) continue;
    const matching = headerValues(headers, "dkim-signature").map(signature =>
      new Map(signature.split(";").map(v => v.trim().match(/^([a-z]+)\s*=\s*(.*)$/i)).filter(v => v !== null).map(v => [v[1].toLowerCase(), v[2].trim()])),
    ).filter(tags => tags.get("d")?.toLowerCase() === "linkedin.com" && tags.get("s") === selector && tags.get("b")?.replace(/\s/g, "").startsWith(signatureId));
    if (matching.length !== 1) continue;
    // A partial-body DKIM signature could leave the job CTA outside its signature.
    if (matching[0].has("l")) continue;
    const signed = new Set(matching[0].get("h")?.toLowerCase().split(":").map(v => v.trim()));
    if (["from", "to", "subject"].every(k => signed.has(k))) return signed;
  }
  return null;
}

// LinkedIn supplies the receipt as multipart/alternative. Only inspect its own
// text part. Never accept a forwarded .eml or an attachment as the original.
function plainBodies(part: Part, depth = 0): string[] {
  if (depth > 5 || part.filename) return [];
  if (part.mimeType === "text/plain" && part.body?.data && part.body.data.length <= 192_000) {
    return [Buffer.from(part.body.data, "base64url").toString("utf8")];
  }
  return part.mimeType?.startsWith("multipart/") && (part.parts?.length ?? 0) <= 20
    ? (part.parts ?? []).flatMap(p => plainBodies(p, depth + 1)) : [];
}

function confirmedJob(body: string, target: LinkedInSubmissionEmailTarget, id: string): boolean {
  const text = body.slice(0, 4096).normalize("NFC").replace(/\s+/g, " ").trim();
  const headline = "your application was sent to " + normalized(target.company);
  const action = /\bview job:\s*(https:\/\/[^\s<>]+)/i.exec(text);
  if (!action || postingId(action[1]) !== id) return false;
  const summary = normalized(text.slice(0, action.index));
  const index = summary.indexOf(headline);
  if (index < 0 || index > 250) return false;
  const section = summary.slice(index + headline.length).trimStart();
  const role = normalized(target.jobTitle) + " " + normalized(target.company);
  // Only the compact primary job card immediately following the headline qualifies.
  // A link in the recommendations beneath it refers to a different application.
  return (section === role || section.startsWith(role + " ")) && section.length <= role.length + 180;
}

export function matchLinkedInSubmissionEmail(target: LinkedInSubmissionEmailTarget, message: ProviderMessage, mailboxAccountId: string, sharedEmail: string): LinkedInSubmissionEmailEvidence | null {
  const id = postingId(target.jobUrl);
  const to = mailbox(target.candidateEmail);
  const start = Date.parse(target.authorizedAt), end = Date.parse(target.expiresAt), received = Number(message.internalDate);
  if (!id || !to || !target.jobTitle.trim() || !target.company.trim() || !Number.isFinite(start) || !Number.isFinite(end) || start > end || !Number.isSafeInteger(received) || received < start || received > end + maxDeliveryDelay) return null;
  if (!/^[a-z\d_-]{1,128}$/i.test(message.id) || !message.payload || !Array.isArray(message.payload.headers) || !Array.isArray(message.labelIds) || message.labelIds.some(label => ["SENT", "DRAFT", "TRASH", "SPAM"].includes(label))) return null;
  const headers = message.payload.headers;
  if (headers.length > 256 || headers.some(h => typeof h?.name !== "string" || typeof h.value !== "string")) return null;
  if (mailbox(singleHeader(headers, "from")) !== sender || mailbox(singleHeader(headers, "to")) !== to) return null;
  const subject = normalized(singleHeader(headers, "subject"));
  const headline = "your application was sent to " + normalized(target.company);
  if (subject !== headline && !(subject.endsWith(", " + headline) && /^[^,:]{1,100}, /.test(subject))) return null;
  const signed = signedReceiptHeaders(headers, sharedEmail.toLowerCase());
  if (!signed) return null;
  const bodies = plainBodies(message.payload);
  if (bodies.length !== 1 || !confirmedJob(bodies[0], target, id)) return null;
  if (headerValues(headers, "date").length > 1) return null;
  const dateHeader = singleHeader(headers, "date");
  const dated = signed.has("date") && !!dateHeader;
  // Forwarding can deliver an old genuine receipt during a new attempt. Its
  // arrival at the shared mailbox does not establish when LinkedIn confirmed it.
  if (!dated && (to !== sharedEmail.toLowerCase() || headerValues(headers, "delivered-to").length !== 1 || headerValues(headers, "x-forwarded-to").length)) return null;
  const date = Date.parse(dateHeader);
  if (!dated && dateHeader && (!Number.isFinite(date) || date < Math.floor(start / 1000) * 1000 || date > end)) return null;
  const confirmed = dated ? date : received;
  // Provider Date is only precise to seconds. Round the lower bound down by
  // that precision; never stretch the worker's authorization to match a message.
  if (!Number.isFinite(confirmed) || confirmed < Math.floor(start / 1000) * 1000 || confirmed > end || confirmed > received + 60_000 || received - confirmed > maxDeliveryDelay) return null;
  return { gmailMessageId: message.id, mailboxAccountId, jobId: id, receivedAt: new Date(received).toISOString(), confirmedAt: new Date(confirmed).toISOString(), timeSource: dated ? "signed_email_date" : "gmail_received_at" };
}

export async function createLinkedInSubmissionEmailFinder(): Promise<(target: LinkedInSubmissionEmailTarget) => Promise<LinkedInSubmissionEmailEvidence | null>> {
  const shared = await listActiveSharedGmailAccount();
  if (!shared?.email) return async () => null;
  const account = await getDecryptedGmailAccount(shared.id);
  if (!account?.email || account.email !== shared.email || account.candidate_id !== null || account.status !== "active") return async () => null;
  const token = await ensureFreshAccessToken(account);
  const sharedEmail = account.email;
  return async target => {
    const email = mailbox(target.candidateEmail);
    const start = Date.parse(target.authorizedAt), end = Date.parse(target.expiresAt);
    if (!email || !postingId(target.jobUrl) || !Number.isFinite(start) || !Number.isFinite(end) || start > end) return null;
    const companyWords = target.company.replace(/[^\p{L}\p{N} '’-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 160);
    const q = `from:${sender} to:${email} subject:"your application was sent to" ${companyWords ? `subject:"${companyWords}" ` : ""}after:${Math.floor(start / 1000) - 1} before:${Math.ceil((end + maxDeliveryDelay) / 1000) + 1}`;
    const query = new URLSearchParams({ q, maxResults: String(maxMessages), fields: "messages/id,nextPageToken" });
    const page = await (await gmailFetch(`/messages?${query}`, token, { signal: AbortSignal.timeout(8_000) })).json() as { messages?: { id: string }[]; nextPageToken?: string };
    if (page.nextPageToken || !page.messages?.length || page.messages.length > maxMessages) return null;
    const evidence = await Promise.all(page.messages.map(async item => {
      if (!/^[a-z\d_-]{1,128}$/i.test(item.id)) return null;
      const message = await (await gmailFetch(`/messages/${encodeURIComponent(item.id)}?format=full`, token, { signal: AbortSignal.timeout(8_000) })).json() as ProviderMessage;
      return message.id === item.id ? matchLinkedInSubmissionEmail(target, message, account.id, sharedEmail) : null;
    }));
    const unique = evidence.filter(v => v !== null);
    return unique.length === 1 ? unique[0] : null;
  };
}
