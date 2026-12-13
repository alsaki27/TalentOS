import type { GmailAccountRow } from "@/server/repositories/gmailIntegrationRepository";

const FAKE_MAILBOX_ID = "00000000-0000-4000-8000-00000000f17e";
const FAKE_MAILBOX_EMAIL = "talentos-local-fixture@skarion.invalid";
const FAKE_TOKEN = "local-fixture-token";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]"]);
const MAX_RESPONSE_BYTES = 2_500_000;

export function localFakeGmailRequested(): boolean {
  return process.env.AI_APPLY_EMAIL_MOCK === "true";
}

export function localFakeGmailEnabled(): boolean {
  if (!localFakeGmailRequested()) return false;
  localFakeGmailConfig();
  return true;
}

function localFakeGmailConfig(): URL {
  if (process.env.NODE_ENV === "production" || process.env.TALENTOS_LOCAL_LAB_MODE !== "true" ||
      process.env.AI_PROVIDER !== "mock" || process.env.AI_APPLY_EMAIL_MOCK !== "true" ||
      !process.env.TALENTOS_FAKE_GMAIL_FIXTURE_DIR?.trim()) {
    throw new Error("Fake Gmail requires explicit non-production local-lab mode, AI mock mode, and a fixture directory.");
  }
  let base: URL;
  try { base = new URL(process.env.TALENTOS_FAKE_GMAIL_BASE_URL ?? ""); }
  catch { throw new Error("Fake Gmail requires a loopback-only base URL."); }
  if (base.protocol !== "http:" || !LOOPBACK_HOSTS.has(base.hostname) || base.username || base.password ||
      base.pathname !== "/" || base.search || base.hash) {
    throw new Error("Fake Gmail base URL must be plain HTTP on literal loopback.");
  }
  return base;
}

export function localFakeSharedMailboxAccount(): GmailAccountRow {
  localFakeGmailConfig();
  return { id: FAKE_MAILBOX_ID, candidate_id: null,
    email: (process.env.TALENTOS_FAKE_GMAIL_EMAIL || FAKE_MAILBOX_EMAIL).trim().toLowerCase(),
    scopes: ["gmail.readonly"], access_token: FAKE_TOKEN, refresh_token: null,
    token_expires_at: null, status: "active", gmail_history_id: null,
    gmail_backfill_page_token: null, gmail_backfill_complete: true };
}

export function isLocalFakeSharedMailboxId(value: string): boolean {
  return value === FAKE_MAILBOX_ID;
}

export function localFakeGmailToken(): string {
  localFakeGmailConfig();
  return FAKE_TOKEN;
}

/** Strict loopback-only Gmail API shim. It rejects redirects and oversized bodies. */
export async function localFakeGmailFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const base = localFakeGmailConfig();
  if (!path.startsWith("/messages") || path.startsWith("//") || path.includes("\\")) {
    throw new Error("Fake Gmail accepts only message-list and message-read paths.");
  }
  const target = new URL(path, base);
  if (target.origin !== base.origin || target.hostname !== base.hostname) throw new Error("Fake Gmail path escaped its local origin.");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${FAKE_TOKEN}`);
  headers.set("Accept", "application/json");
  const response = await fetch(target, { ...init, headers, redirect: "error" });
  if (!response.ok || response.status >= 300 && response.status < 400 || response.url && new URL(response.url).origin !== base.origin) {
    throw new Error("Fake Gmail fixture server returned an unexpected response.");
  }
  const size = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(size) && size > MAX_RESPONSE_BYTES) throw new Error("Fake Gmail fixture response is too large.");
  const text = await response.text();
  if (Buffer.byteLength(text, "utf8") > MAX_RESPONSE_BYTES) throw new Error("Fake Gmail fixture response is too large.");
  return new Response(text, { status: response.status, headers: response.headers });
}
