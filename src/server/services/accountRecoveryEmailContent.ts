import { randomUUID } from "node:crypto";
import { isExcludedRecoveryPortal } from "@/lib/ai/ai-apply-agents/recoveryLinkSelector";

export interface RecoveryLinkCandidate {
  candidateKey: string;
  url: string;
  anchorText: string;
  receivedAt: string;
  expiresAt: string;
  approvedHostBinding: true;
}

const knownAtsRoots = ["greenhouse.io", "lever.co", "ashbyhq.com", "myworkdayjobs.com",
  "paycomonline.net", "ultipro.com", "icims.com"];
const nonActionPath = /(?:unsubscribe|privacy|terms|help|support|faq|contact|preferences|manage[-_/]?email)/i;
// A verification email must never hand back a password-reset link (different flow, different outcome).
const resetOnlyPath = /(?:forgot|reset)[-_/]?(?:password|pass|pwd)/i;

export type RecoveryLinkSubjectKind = "password_reset" | "email_verification";

function normalizeHost(value: string): string | null {
  const host = value.trim().toLowerCase().replace(/\.$/, "");
  return /^[a-z0-9.-]{1,253}$/.test(host) && !host.includes("..") ? host : null;
}

export function recoveryPortalRoot(portalOrigin: string): string | null {
  let host: string;
  try {
    const url = new URL(portalOrigin);
    if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash || url.username || url.password) return null;
    host = normalizeHost(url.hostname) ?? "";
  } catch { return null; }
  return (knownAtsRoots.find(root => host === root || host.endsWith(`.${root}`)) ?? host) || null;
}

function decodeHtml(value: string): string {
  const point = (raw: string, radix: number) => {
    const code = Number.parseInt(raw, radix);
    return Number.isInteger(code) && code >= 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code) : "";
  };
  return value.replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&#(\d{1,7});/g, (_, code: string) => point(code, 10))
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, code: string) => point(code, 16));
}

function safeText(value: string): string {
  return decodeHtml(value.replace(/<[^>]{0,1024}>/g, " ").replace(/\s+/g, " ").trim()).slice(0, 240);
}

function candidateUrl(raw: string, root: string, subjectKind: RecoveryLinkSubjectKind): string | null {
  const value = decodeHtml(raw.trim()).replace(/[),.;]+$/, "");
  try {
    const url = new URL(value);
    const host = normalizeHost(url.hostname);
    if (url.protocol !== "https:" || url.username || url.password || !host ||
        !(host === root || host.endsWith(`.${root}`)) || nonActionPath.test(url.pathname) ||
        (subjectKind === "email_verification" && resetOnlyPath.test(url.pathname))) return null;
    return url.href;
  } catch { return null; }
}

/** Which https links a message held, as host and path shape only. Tokens and other values become "*". */
export function describeEmailLinks(html: string, text: string): string[] {
  const raw = [...html.slice(0, 1_000_000).matchAll(/\bhref\s*=\s*(?:"([^"]{1,4096})"|'([^']{1,4096})'|([^\s>]{1,4096}))/gi)].map(match => match[1] ?? match[2] ?? match[3]);
  for (const match of text.slice(0, 1_000_000).matchAll(/https?:\/\/[^\s<>"']{1,4096}/gi)) raw.push(match[0]);
  const shapes = raw.map(value => {
    try {
      const url = new URL(decodeHtml(value.trim()));
      const path = url.pathname.split("/").map(part => /^[a-z_-]{0,24}$/i.test(part) ? part : "*").join("/");
      return `${url.protocol}//${url.hostname}${path}${url.search ? "?*" : ""}`.slice(0, 200);
    } catch { return "unreadable"; }
  });
  return [...new Set(shapes)].slice(0, 12);
}

/** Deterministic extraction. Raw links remain in-process until encrypted by the caller. */
export function extractRecoveryLinkCandidates(input: {
  portalOrigin: string; html: string; text: string; receivedAt: string; now?: number;
  /** Defaults to password_reset so existing callers are unchanged. */
  subjectKind?: RecoveryLinkSubjectKind;
}): RecoveryLinkCandidate[] {
  const root = recoveryPortalRoot(input.portalOrigin);
  const received = Date.parse(input.receivedAt);
  if (!root || isExcludedRecoveryPortal(input.portalOrigin) || !Number.isFinite(received) || input.html.length > 1_000_000 || input.text.length > 1_000_000) return [];
  const now = input.now ?? Date.now();
  const expiry = Math.min(received + 10 * 60_000, now + 10 * 60_000);
  if (expiry <= now) return [];
  const raw: Array<{ url: string; label: string }> = [];
  const anchorPattern = /<a\b([^>]{0,4096})>([\s\S]{0,8192}?)<\/a\s*>/gi;
  for (const match of input.html.matchAll(anchorPattern)) {
    const href = /\bhref\s*=\s*(?:"([^"]{1,4096})"|'([^']{1,4096})'|([^\s>]{1,4096}))/i.exec(match[1]);
    const value = href?.[1] ?? href?.[2] ?? href?.[3];
    if (value) raw.push({ url: value, label: safeText(match[2]) });
  }
  for (const match of input.text.matchAll(/https:\/\/[^\s<>"']{1,4096}/gi)) raw.push({ url: match[0], label: "" });
  const unique = new Map<string, string>();
  for (const item of raw) {
    const href = candidateUrl(item.url, root, input.subjectKind ?? "password_reset");
    if (href && !unique.has(href) && unique.size < 20) unique.set(href, item.label);
  }
  return [...unique.entries()].map(([url, anchorText]) => ({ candidateKey: randomUUID(), url, anchorText,
    receivedAt: new Date(received).toISOString(), expiresAt: new Date(expiry).toISOString(), approvedHostBinding: true }));
}

/** Deterministic email-code extraction only; never returns phone/MFA/authenticator codes. */
export function extractEmailVerificationCodeCandidates(text: string, html: string): string[] {
  const content = `${text}\n${safeText(html.replace(/<[^>]+>/g, " "))}`.slice(0, 1_000_000);
  const candidates = new Set<string>();
  const labeled = /(?:verification|confirmation|email|security)\s+(?:verification\s+)?code(?:\s*(?:is|:|-))?\s*[^\d]{0,20}(\d{4,8})/gi;
  for (const match of content.matchAll(labeled)) candidates.add(match[1]);
  return [...candidates].slice(0, 20);
}
