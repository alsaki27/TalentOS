import { createHash } from "node:crypto";
import { middleware } from "@/middleware";
import { POST as reset } from "@/app/api/portal/auth/reset-password/route";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as logIn } from "@/app/api/portal/auth/login/route";
import { GET as lookup } from "@/app/api/portal/invite/[token]/route";
import { POST as complete } from "@/app/api/portal/invite/[token]/complete/route";
import { CANDIDATE_TOKEN_COOKIE } from "@/server/auth/candidateAuth";
import { verifyJWT } from "@/server/auth/jwt";

type TestDb = {
  exec(sql: string): Promise<unknown>;
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; affectedRows?: number }>;
  close(): Promise<void>;
};

const fixture = vi.hoisted(() => ({ db: null as TestDb | null }));
vi.mock("@/server/db/neon", () => ({
  queryOne: async (sql: string, params: unknown[]) => (await fixture.db!.query(sql, params)).rows[0] ?? null,
  execute: async (sql: string, params: unknown[]) => ({ rowCount: (await fixture.db!.query(sql, params)).affectedRows ?? 0 }),
}));

const base = "http://localhost:3001";
const password = "candidate-test-password";
const pglitePath = process.env.CANDIDATE_AUTH_PGLITE_PATH;

function post(path: string, body: unknown) {
  return new NextRequest(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function createInvite() {
  const id = crypto.randomUUID();
  const token = crypto.randomUUID();
  const email = `${id}@example.com`;
  await fixture.db!.query(
    "INSERT INTO candidates (id, name, email, portal_token) VALUES ($1, 'Portal QA', $2, $3)",
    [id, email, token]
  );
  return { id, token, email };
}

function submit(token: string, email: string, confirmation = password) {
  return complete(post(`/api/portal/invite/${token}/complete`, {
    email, password, confirmPassword: confirmation,
  }), { params: { token } });
}

function inspect(token: string) {
  return lookup(new Request(`${base}/api/portal/invite/${token}`), { params: { token } });
}

it("allows signed-out reset links while protecting the portal profile", async () => {
  const link = new NextRequest(base + "/portal/reset-password?token=placeholder");
  expect((await middleware(link)).headers.get("x-middleware-next")).toBe("1");
  expect((await middleware(new NextRequest(base + "/portal"))).status).toBe(307);
  expect((await middleware(new NextRequest(base + "/api/portal/me"))).status).toBe(401);
});

describe.skipIf(!pglitePath)("candidate password signup with PostgreSQL", () => {
  beforeAll(async () => {
    const { PGlite } = createRequire(import.meta.url)(pglitePath!);
    fixture.db = new PGlite();
    await fixture.db!.exec(`
      CREATE TABLE candidates (
        id uuid PRIMARY KEY, name text NOT NULL, email text, portal_token uuid UNIQUE,
        portal_token_expires_at timestamptz, portal_token_revoked_at timestamptz
      );
      CREATE TABLE candidate_mfa_settings (candidate_id uuid PRIMARY KEY, enabled_at timestamptz);
    `);
    await fixture.db!.exec(await readFile("sql/neon_fixes/045_candidate_portal_accounts.sql", "utf8"));
    await fixture.db!.exec(await readFile("sql/neon_fixes/070_candidate_password_resets.sql", "utf8"));
  }, 90_000);

  beforeEach(() => {
    vi.stubEnv("JWT_SECRET", "disposable-candidate-invite-test-secret");
  });
  afterEach(() => vi.unstubAllEnvs());
  afterAll(async () => { await fixture.db?.close(); });

  it("lets only one reset succeed, then accepts only the new password", async () => {
    const invite = await createInvite();
    expect((await submit(invite.token, invite.email)).status).toBe(200);
    const token = crypto.randomUUID();
    await fixture.db!.query(
      "INSERT INTO candidate_password_resets(candidate_id,token_hash,expires_at) VALUES ($1,$2,NOW()+interval '30 minutes')",
      [invite.id, createHash("sha256").update(token).digest("hex")],
    );
    const change = (password: string) => reset(post("/api/portal/auth/reset-password", { token, password }));
    const results = await Promise.all([change("first-new-password"), change("second-new-password")]);
    expect(results.map(r => r.status).sort()).toEqual([200, 400]);
    const changed = results[0].ok ? "first-new-password" : "second-new-password";
    expect((await change("another-password")).status).toBe(400);
    const login = (password: string) => logIn(post("/api/portal/auth/login", { email: invite.email, password }));
    expect((await login(password)).status).toBe(401);
    expect((await login(changed)).cookies.get(CANDIDATE_TOKEN_COOKIE)).toBeDefined();
  });

  it("creates an account immediately, issues a candidate session, and signs in again with the password", async () => {
    const invite = await createInvite();
    const email = `login-${invite.email}`;
    expect(await (await inspect(invite.token)).json()).toMatchObject({ email: invite.email, alreadyClaimed: false });

    const response = await submit(invite.token, email.toUpperCase());
    expect(response.status).toBe(200);
    const session = response.cookies.get(CANDIDATE_TOKEN_COOKIE);
    expect(session).toMatchObject({ httpOnly: true, path: "/" });
    expect(await verifyJWT(session!.value)).toMatchObject({ user_id: invite.id, email, type: "candidate" });
    expect(await (await inspect(invite.token)).json()).toMatchObject({ alreadyClaimed: true });
    expect((await logIn(post("/api/portal/auth/login", { email, password }))).status).toBe(200);
    expect((await logIn(post("/api/portal/auth/login", { email, password: "wrong-password" }))).status).toBe(401);
  });

  it("rejects a mismatched confirmation and leaves the invite usable", async () => {
    const invite = await createInvite();
    const response = await submit(invite.token, invite.email, "different-password");
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "Passwords do not match." });
    expect((await submit(invite.token, invite.email)).status).toBe(200);
  });

  it("returns useful errors for invalid and expired invites", async () => {
    expect((await inspect("invalid-token")).status).toBe(404);
    const invite = await createInvite();
    await fixture.db!.query("UPDATE candidates SET portal_token_expires_at = NOW() - INTERVAL '1 day' WHERE id = $1", [invite.id]);
    expect((await inspect(invite.token)).status).toBe(410);
    expect((await submit(invite.token, invite.email)).status).toBe(410);
  });

  it("handles a case-insensitive email conflict without claiming the invite", async () => {
    const owner = await createInvite();
    await fixture.db!.query("UPDATE candidates SET account_email = $1 WHERE id = $2", [owner.email.toUpperCase(), owner.id]);
    const invite = await createInvite();
    const response = await submit(invite.token, owner.email);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("already uses this email") });
    expect(await (await inspect(invite.token)).json()).toMatchObject({ alreadyClaimed: false });
  });

  it("accepts only one of two concurrent submissions for the same invite", async () => {
    const invite = await createInvite();
    const results = await Promise.all([submit(invite.token, invite.email), submit(invite.token, invite.email)]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
  });
});
