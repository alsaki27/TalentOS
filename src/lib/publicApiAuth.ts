import { NextRequest, NextResponse } from "next/server";
import { queryOne, execute } from "@/server/db/neon";

export const PUBLIC_API_SCOPES = [
  "candidates:read",
  "candidates:write",
  "candidates:delete",
  "jobs:read",
  "jobs:write",
  "jobs:delete",
  "jobs:import",
  "jobs:shortlist",
  "applications:read",
  "applications:write",
  "applications:delete",
  "applications:assign",
  "applications:status",
  "applications:comment",
  "companies:read",
  "companies:write",
  "companies:delete",
  "company_people:read",
  "company_people:write",
  "company_people:delete",
  "events:read",
  "events:write",
  "events:acknowledge",
  "reminders:read",
  "reminders:write",
  "analytics:read",
  "integrations:gmail:read",
  "integrations:gmail:write",
  "integrations:teams:write",
  "api_keys:manage",
] as const;

export type PublicApiScope = typeof PUBLIC_API_SCOPES[number];

// Explicitly reviewed non-destructive scopes for keys created by regular
// staff. New public scopes stay unavailable to non-admin key creation until
// they are deliberately added here.
const NON_ADMIN_PUBLIC_API_SCOPES = [
  "candidates:read",
  "candidates:write",
  "jobs:read",
  "jobs:write",
  "jobs:import",
  "jobs:shortlist",
  "applications:read",
  "applications:write",
  "applications:assign",
  "applications:status",
  "applications:comment",
  "companies:read",
  "companies:write",
  "company_people:read",
  "company_people:write",
  "events:read",
  "events:write",
  "events:acknowledge",
  "reminders:read",
  "reminders:write",
  "analytics:read",
  "integrations:gmail:read",
  "integrations:gmail:write",
  "integrations:teams:write",
] satisfies readonly PublicApiScope[];

export interface PublicApiContext {
  id: string;
  name: string;
  scopes: string[];
  key_prefix: string;
}

export async function generatePublicApiKey(): Promise<string> {
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  const secret = btoa(String.fromCharCode(...array))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `sk_live_${secret}`;
}

export async function hashPublicApiKey(key: string): Promise<string> {
  const encoder = new TextEncoder();
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(key));
  const hex = Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return hex;
}

export function publicApiKeyPrefix(key: string) {
  return key.slice(0, 16);
}

export function isValidScope(scope: string): scope is PublicApiScope {
  return (PUBLIC_API_SCOPES as readonly string[]).includes(scope);
}

/** Management permissions do not alter runtime authentication of issued keys. */
export function publicApiScopesForRole(role: string): PublicApiScope[] {
  if (role === "admin") return [...PUBLIC_API_SCOPES];
  const allowedScopes = new Set<string>(NON_ADMIN_PUBLIC_API_SCOPES);
  return PUBLIC_API_SCOPES.filter((scope) => allowedScopes.has(scope));
}

function keyFromRequest(req: NextRequest) {
  const authorization = req.headers.get("authorization") ?? "";
  if (authorization.toLowerCase().startsWith("bearer ")) return authorization.slice(7).trim();
  return req.headers.get("x-api-key")?.trim() ?? "";
}

export async function requirePublicApiScope(req: NextRequest, required: PublicApiScope | PublicApiScope[]) {
  const requiredScopes = Array.isArray(required) ? required : [required];
  const key = keyFromRequest(req);
  if (!key) {
    return {
      context: null,
      response: NextResponse.json({ error: "API key required. Use Authorization: Bearer <key>." }, { status: 401 }),
    };
  }

  const data = await queryOne<{ id: string; name: string; key_prefix: string; scopes: string[]; expires_at: string | null; revoked_at: string | null }>(
    "SELECT id, name, key_prefix, scopes, expires_at, revoked_at FROM public_api_keys WHERE key_hash = $1 AND (public_api_keys.created_by_user_id IS NULL OR EXISTS (SELECT 1 FROM profiles p WHERE p.user_id = public_api_keys.created_by_user_id AND p.is_active))",
    [await hashPublicApiKey(key)]
  );

  if (!data || data.revoked_at || (data.expires_at && new Date(data.expires_at).getTime() < Date.now())) {
    return { context: null, response: NextResponse.json({ error: "Invalid or expired API key." }, { status: 401 }) };
  }

  const scopes = Array.isArray(data.scopes) ? data.scopes : [];
  const hasScope = requiredScopes.every((scope) => scopes.includes(scope));
  if (!hasScope) {
    return {
      context: null,
      response: NextResponse.json({ error: `Missing required scope: ${requiredScopes.join(", ")}` }, { status: 403 }),
    };
  }

  await execute(
    "UPDATE public_api_keys SET last_used_at = $1 WHERE id = $2",
    [new Date().toISOString(), data.id]
  );

  return {
    context: data as PublicApiContext,
    response: null,
  };
}

export function pageParams(req: NextRequest, defaults = { page: 1, pageSize: 50, maxPageSize: 200 }) {
  const url = new URL(req.url);
  const page = Math.max(1, parseInt(url.searchParams.get("page") || String(defaults.page), 10) || defaults.page);
  const pageSize = Math.min(
    defaults.maxPageSize,
    Math.max(1, parseInt(url.searchParams.get("pageSize") || String(defaults.pageSize), 10) || defaults.pageSize),
  );
  return { url, page, pageSize, from: (page - 1) * pageSize, to: page * pageSize - 1 };
}

export function pickFields(body: Record<string, unknown>, fields: string[]) {
  const picked: Record<string, unknown> = {};
  for (const field of fields) {
    if (field in body) picked[field] = body[field];
  }
  return picked;
}
