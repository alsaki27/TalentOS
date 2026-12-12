import { createHash } from "node:crypto";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EVENT_TYPES = new Set([
  "signup_page", "signup_submitted", "signin_page", "signin_submitted",
  "reset_page", "reset_submitted", "verification_page", "challenge_page",
]);

export interface EmployerAccountObservation {
  id: string;
  candidateId: string;
  instanceId: string;
  pageUrl: string;
  portalOrigin: string;
  portalKey: string;
  loginEmail: string;
  eventType: string;
  passwordFieldSeen: boolean;
  occurredAt: string;
  contentHash: string;
}

export function portalKey(url: URL): string {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (url.hostname === "paycomonline.net" || url.hostname.endsWith(".paycomonline.net")) {
    const tenant = path.match(/\/portal\/([a-f0-9]{16,})/i)?.[1];
    if (tenant) return `${url.origin}/portal/${tenant.toLowerCase()}`;
  }
  if (["jobs.ashbyhq.com", "job-boards.greenhouse.io", "boards.greenhouse.io",
    "boards.eu.greenhouse.io", "jobs.lever.co", "jobs.eu.lever.co"].includes(url.hostname)) {
    const company = path.split("/").filter(Boolean)[0];
    if (company) return `${url.origin}/${company.toLowerCase()}`;
  }
  if (/\.myworkdayjobs\.com$|\.icims\.com$|\.ultipro\.com$/.test(url.hostname)) return url.origin;
  // Unknown shared ATS hosts remain unresolved; arbitrary paths can contain
  // reset tokens, so never persist them as a portal key.
  return `${url.origin}/unmapped`;
}

export function parseEmployerAccountObservation(raw: unknown): EmployerAccountObservation {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Provide one account observation.");
  const value = raw as Record<string, unknown>;
  const allowed = new Set(["id", "candidate_id", "instance_id", "page_url", "login_email", "event_type", "password_field_seen", "occurred_at"]);
  if (Object.keys(value).some(key => !allowed.has(key))) throw new Error("Unexpected account observation field.");
  if (![value.id, value.candidate_id, value.instance_id].every(v => typeof v === "string" && UUID.test(v))) throw new Error("Invalid account event identity.");
  if (typeof value.page_url !== "string" || value.page_url.length > 2048) throw new Error("Invalid account page URL.");
  const url = new URL(value.page_url);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("Use a public HTTPS account page without URL secrets.");
  if (typeof value.event_type !== "string" || !EVENT_TYPES.has(value.event_type)) throw new Error("Invalid account event type.");
  if (typeof value.password_field_seen !== "boolean") throw new Error("Invalid password-field flag.");
  const loginEmail = typeof value.login_email === "string" ? value.login_email.trim().toLowerCase() : "";
  if (loginEmail.length > 320 || (loginEmail && !EMAIL.test(loginEmail))) throw new Error("Invalid account email.");
  if (typeof value.occurred_at !== "string" || !Number.isFinite(Date.parse(value.occurred_at)) ||
      Date.parse(value.occurred_at) > Date.now() + 86_400_000) throw new Error("Invalid account event time.");
  const normalized = {
    id: (value.id as string).toLowerCase(),
    candidateId: (value.candidate_id as string).toLowerCase(),
    instanceId: (value.instance_id as string).toLowerCase(),
    pageUrl: portalKey(url),
    portalOrigin: url.origin,
    portalKey: portalKey(url),
    loginEmail,
    eventType: value.event_type,
    passwordFieldSeen: value.password_field_seen,
    occurredAt: new Date(value.occurred_at).toISOString(),
  };
  if (normalized.portalKey.length > 512) throw new Error("Account portal key is too long.");
  return {
    ...normalized,
    contentHash: createHash("sha256").update(JSON.stringify(normalized)).digest("hex"),
  };
}
