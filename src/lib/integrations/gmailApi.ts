// src/lib/integrations/gmailApi.ts
// Thin Gmail REST API client for the sync worker.

const GMAIL_BASE = "https://gmail.googleapis.com/gmail/v1/users/me";

export class GmailHttpError extends Error {
  constructor(readonly status: number, responseText: string) {
    super("Gmail API failed (" + status + "): " + responseText.slice(0, 300));
  }
}

export async function watchGmailMailbox(accessToken: string, topicName: string): Promise<{ historyId: string; expiration: string }> {
  const res = await gmailFetch("/watch", accessToken, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ topicName, labelIds: ["INBOX", "SENT"] }),
  });
  const data = await res.json();
  return { historyId: data.historyId, expiration: new Date(Number(data.expiration)).toISOString() };
}

// Exported (in addition to being used locally in this file) so
// src/lib/integrations/_archived/gmailSendApi.ts can reuse it verbatim
// without duplicating this helper.
export async function gmailFetch(path: string, accessToken: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  headers.set("Authorization", "Bearer " + accessToken);
  const res = await fetch(GMAIL_BASE + path, { ...init, headers });
  if (!res.ok) throw new GmailHttpError(res.status, await res.text().catch(() => ""));
  return res;
}

export async function modifyMessage(accessToken: string, messageId: string, addLabelIds: string[], removeLabelIds: string[] = []) {
  await gmailFetch("/messages/" + encodeURIComponent(messageId) + "/modify", accessToken, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ addLabelIds, removeLabelIds }),
  });
}

export async function ensureUserLabel(accessToken: string, labelName: string): Promise<string> {
  const existing = await gmailFetch("/labels", accessToken).then((r) => r.json());
  const found = (existing.labels || []).find((label: any) => label.name === labelName);
  if (found?.id) return found.id;
  const created = await gmailFetch("/labels", accessToken, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: labelName, labelListVisibility: "labelShow", messageListVisibility: "show" }),
  }).then((r) => r.json());
  return created.id;
}

export interface GmailTokenRefreshResult {
  access_token: string;
  expires_in: number;
}

export async function refreshGmailAccessToken(refreshToken: string): Promise<GmailTokenRefreshResult> {
  const clientId = process.env.GMAIL_CLIENT_ID;
  const clientSecret = process.env.GMAIL_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("GMAIL_CLIENT_ID/SECRET not configured.");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    const code = data.error === "invalid_grant" ? "invalid_grant" : data.error || "refresh_failed";
    throw new Error(code);
  }
  return { access_token: data.access_token, expires_in: data.expires_in ?? 3600 };
}

interface GmailMessageListResponse {
  messages?: { id: string; threadId: string }[];
  nextPageToken?: string;
}

// Narrow to candidate-relevant mail only: sender/domain filter built by the
// caller from the candidate's known application companies, kept short (Gmail
// caps query length generously, but a huge OR list is still worth avoiding).
export async function listMessageIds(accessToken: string, query: string, pageToken?: string, maxResults = 500): Promise<GmailMessageListResponse> {
  const url = new URL(`${GMAIL_BASE}/messages`);
  url.searchParams.set("q", query);
  // Gmail permits up to 500 results per list call.  The sync worker still
  // bounds detail fetch concurrency, but using the full page size means a
  // historical mailbox is not artificially slowed by 50-message pages.
  url.searchParams.set("maxResults", String(Math.max(1, Math.min(500, maxResults))));
  if (pageToken) url.searchParams.set("pageToken", pageToken);

  const res = await fetch(url.toString(), { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Gmail messages.list failed (${res.status}): ${body.slice(0, 300)}`);
  }
  return res.json();
}

interface GmailHistoryResponse {
  history?: { id?: string; messagesAdded?: { message: { id: string; threadId: string } }[] }[];
  historyId: string;
  nextPageToken?: string;
}

export async function getProfile(accessToken: string): Promise<{ emailAddress: string; historyId: string }> {
  const res = await fetch(`${GMAIL_BASE}/profile`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Gmail profile failed (${res.status}): ${body.slice(0, 300)}`);
  }
  return res.json();
}

export async function listHistory(accessToken: string, startHistoryId: string, pageToken?: string): Promise<GmailHistoryResponse> {
  const url = new URL(`${GMAIL_BASE}/history`);
  url.searchParams.set("startHistoryId", startHistoryId);
  url.searchParams.set("historyTypes", "messageAdded");
  if (pageToken) url.searchParams.set("pageToken", pageToken);

  const res = await fetch(url.toString(), { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    // 404 means the stored historyId is too old (Gmail expires history after
    // ~1 week) — caller should fall back to a fresh messages.list backfill.
    throw new Error(`Gmail history.list failed (${res.status}): ${body.slice(0, 300)}`);
  }
  return res.json();
}

export interface GmailMessage {
  id: string;
  threadId: string;
  labelIds: string[];
  from: string | null;
  to: string[];
  subject: string | null;
  snippet: string;
  bodyText: string;
  // Raw text/html part, untouched (not stripped/converted), for the
  // sandboxed-iframe rendering added by the shared-inbox redesign. Null
  // when the message has no HTML part - callers fall back to bodyText.
  bodyHtml: string | null;
  sentAt: string;
  direction: "inbound" | "outbound";
  attachments: Array<{ filename: string; mimeType: string; size: number; attachmentId: string | null }>;
}

function decodeBase64Url(data: string): string {
  const base64 = data.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  try {
    return decodeURIComponent(
      atob(padded)
        .split("")
        .map((c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0"))
        .join("")
    );
  } catch {
    return atob(padded);
  }
}

const HTML_ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'",
  ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“",
};

function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+\d*);/gi, (match, code) => {
    if (code[0] === "#") {
      const codePoint = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (!Number.isNaN(codePoint)) {
        try { return String.fromCodePoint(codePoint); } catch { return match; }
      }
      return match;
    }
    return HTML_ENTITIES[code.toLowerCase()] ?? match;
  });
}

// Marketing/transactional HTML mail is riddled with <style>/<script> blocks
// whose text CONTENT (raw CSS/JS) survives a plain tag-stripping regex, since
// only the angle-bracket tags themselves get removed - confirmed live on a
// real Workday confirmation email whose rendered "body" was just its CSS
// reset rules. Block-level tags are converted to newlines first so the
// output keeps paragraph/line structure instead of becoming one run-on line.
function htmlToPlainText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(br|\/p|\/div|\/tr|\/li|\/h[1-6])\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, "")
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractBodyText(payload: any): string {
  if (!payload) return "";
  if (payload.mimeType === "text/plain" && payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  if (payload.mimeType === "text/html" && payload.body?.data) {
    return htmlToPlainText(decodeBase64Url(payload.body.data));
  }
  if (payload.parts) {
    const plain = payload.parts.find((p: any) => p.mimeType === "text/plain" && p.body?.data);
    if (plain) return decodeBase64Url(plain.body.data);
    const htmlPart = payload.parts.find((p: any) => p.mimeType === "text/html" && p.body?.data);
    if (htmlPart) return htmlToPlainText(decodeBase64Url(htmlPart.body.data));
    for (const part of payload.parts) {
      const nested = extractBodyText(part);
      if (nested) return nested;
    }
  }
  return "";
}

// Captures the raw text/html part untouched, alongside (not instead of)
// extractBodyText's stripped plain-text version - extractBodyText discards
// the original HTML the moment it strips it, so this is a separate walk of
// the same MIME tree rather than a refactor of that function.
function extractBodyHtml(payload: any): string | null {
  if (!payload) return null;
  if (payload.mimeType === "text/html" && payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  if (payload.parts) {
    const htmlPart = payload.parts.find((p: any) => p.mimeType === "text/html" && p.body?.data);
    if (htmlPart) return decodeBase64Url(htmlPart.body.data);
    for (const part of payload.parts) {
      const nested = extractBodyHtml(part);
      if (nested) return nested;
    }
  }
  return null;
}

// Fetches one attachment's raw base64url-encoded bytes via Gmail's
// messages.attachments.get. Used by the attachment-download proxy route
// (part of the shared-inbox redesign's "read attachments properly"
// requirement) with the same bearer-token auth pattern getMessage() uses.
export async function getAttachment(accessToken: string, messageId: string, attachmentId: string): Promise<{ data: string; size: number }> {
  const res = await gmailFetch(`/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`, accessToken);
  const data = await res.json();
  return { data: data.data, size: data.size };
}

// Calendar parts can be inline without a filename, or stored by attachment ID.
export async function getGmailCalendarParts(accessToken: string, messageId: string): Promise<string[]> {
  const response = await gmailFetch(`/messages/${encodeURIComponent(messageId)}?format=full`, accessToken);
  const message = await response.json();
  const calendars: string[] = [];
  const maxBytes = 256 * 1024;
  async function visit(part: any) {
    if (!part || calendars.length >= 4) return;
    if (/^(?:text\/calendar|application\/(?:ics|icalendar))(?:;|$)/i.test(part.mimeType ?? "") || /\.ics$/i.test(part.filename ?? "")) {
      if (Number(part.body?.size) > maxBytes) { calendars.push(""); return; }
      const data = part.body?.data ?? (part.body?.attachmentId
        ? (await getAttachment(accessToken, messageId, part.body.attachmentId)).data : null);
      calendars.push(typeof data === "string" && data.length <= Math.ceil(maxBytes * 4 / 3) + 4 ? decodeBase64Url(data) : "");
      return;
    }
    for (const child of part.parts ?? []) await visit(child);
  }
  await visit(message.payload);
  return calendars;
}

export function extractAttachments(payload: any, result: GmailMessage["attachments"] = []) {
  if (!payload) return result;
  if (payload.filename && payload.body && (payload.body.attachmentId || payload.body.size)) {
    result.push({ filename: payload.filename, mimeType: payload.mimeType || "application/octet-stream", size: Number(payload.body.size || 0), attachmentId: payload.body.attachmentId || null });
  }
  for (const part of payload.parts || []) extractAttachments(part, result);
  return result;
}

function headerValue(headers: { name: string; value: string }[], name: string): string | null {
  const h = headers.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : null;
}

export async function getMessage(accessToken: string, messageId: string, ownerEmail: string | null): Promise<GmailMessage | null> {
  const res = await fetch(`${GMAIL_BASE}/messages/${messageId}?format=full`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Gmail messages.get failed (${res.status}): ${body.slice(0, 300)}`);
  }
  const data = await res.json();
  const headers = data.payload?.headers ?? [];
  const from = headerValue(headers, "From");
  const to = (headerValue(headers, "To") || "").split(",").map((s: string) => s.trim()).filter(Boolean);
  const dateHeader = headerValue(headers, "Date");

  return {
    id: data.id,
    threadId: data.threadId,
    labelIds: Array.isArray(data.labelIds) ? data.labelIds : [],
    from,
    to,
    subject: headerValue(headers, "Subject"),
    snippet: data.snippet || "",
    bodyText: extractBodyText(data.payload).slice(0, 20000),
    bodyHtml: extractBodyHtml(data.payload)?.slice(0, 200000) ?? null,
    sentAt: dateHeader ? new Date(dateHeader).toISOString() : new Date(Number(data.internalDate)).toISOString(),
    // Gmail's SENT label is authoritative for messages sent by the connected
    // mailbox (including configured send-as aliases). Keep the From fallback
    // for older/special label responses.
    direction: (Array.isArray(data.labelIds) && data.labelIds.includes("SENT")) || (ownerEmail && from?.toLowerCase().includes(ownerEmail.toLowerCase())) ? "outbound" : "inbound",
    attachments: extractAttachments(data.payload),
  };
}

// GmailSendOptions/GmailSendResult/GmailDraftResult and
// buildRawEmail/sendGmailMessage/createGmailDraft were archived here to
// src/lib/integrations/_archived/gmailSendApi.ts when TalentOS moved to a
// single shared, forward-only Gmail inbox (a forwarded message cannot be
// replied to). See that file's header for the restore path.
