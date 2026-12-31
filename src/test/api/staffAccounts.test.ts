// Runs the real sign-in, invite, reset and code handlers against a throwaway
// PostgreSQL schema. Skipped where no test database is provided.
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import pg from "pg";

const state = vi.hoisted(() => ({ cookies: new Map<string, string>(), mail: [] as { to: string; html: string }[], mailFails: false }));
vi.mock("next/headers", () => ({
  cookies: () => ({ get: (name: string) => (state.cookies.has(name) ? { name, value: state.cookies.get(name)! } : undefined) }),
}));
vi.mock("@/lib/msGraphMail", () => ({
  isGraphMailConfigured: () => true,
  sendGraphMail: async (mail: { to: string; html: string }) => {
    if (state.mailFails) return { success: false, error: "down" };
    state.mail.push(mail);
    return { success: true };
  },
}));

const database = process.env.STAFF_ACCOUNTS_TEST_DB ?? process.env.AI_APPLY_TICKET_TEST_DB;
const schema = `staff_accounts_${Date.now()}`;

type Handler = (req: NextRequest, context?: any) => Promise<any>;

async function call(handler: Handler, body?: object, params?: Record<string, string>, method = "POST") {
  const cookie = [...state.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  const response = await handler(new NextRequest("https://example.test/api", {
    method, headers: { cookie }, body: body ? JSON.stringify(body) : undefined,
  }), params ? { params } : undefined);
  for (const set of response.cookies.getAll()) {
    if (set.value) state.cookies.set(set.name, set.value);
    else state.cookies.delete(set.name);
  }
  return { status: response.status as number, data: await response.json() };
}

const lastCode = () => state.mail.at(-1)!.html.match(/>(\d{6})</)![1];
const lastToken = () => state.mail.at(-1)!.html.match(/#token=([a-f0-9]{64})/)![1];

describe.skipIf(!database)("staff accounts", () => {
  let client: pg.Client;
  let routes: Record<string, any>;
  let currentUser: () => Promise<any>;
  const admin = { id: "00000000-0000-0000-0000-00000000000a", email: "admin@example.test", password: "admin-password" };

  beforeAll(async () => {
    client = new pg.Client({ connectionString: database!.replace(/\?.*$/, "") });
    await client.connect();
    await client.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema}`);
    await client.query(`
      CREATE TABLE profiles (user_id uuid PRIMARY KEY, email text, display_name text NOT NULL DEFAULT '',
        role text NOT NULL, role_variant text, is_active boolean NOT NULL DEFAULT true,
        created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(),
        password_hash text, email_verified boolean DEFAULT false);
      CREATE TABLE audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_user_id uuid, actor_email text,
        action text, entity_type text, entity_id uuid, metadata jsonb, created_at timestamptz DEFAULT now());
      CREATE TABLE email_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), candidate_id uuid, template_id uuid,
        sequence_id uuid, step_number int, subject text, body text, status text, sent_by uuid, sent_at timestamptz, error_message text);
      CREATE TABLE login_throttle (key text PRIMARY KEY, attempts int NOT NULL, window_started_at timestamptz NOT NULL);
    `);
    const migration = readFileSync("sql/neon_fixes/233_staff_accounts.sql", "utf8");
    await client.query(migration);
    await client.query(migration); // safe to rerun

    process.env.DATABASE_URL = `${database!.replace(/\?.*$/, "")}?sslmode=disable&options=${encodeURIComponent(`-c search_path=${schema}`)}`;
    process.env.JWT_SECRET = "test-jwt-secret";
    process.env.AI_KEYS_ENCRYPTION_SECRET = "test-encryption-secret";
    process.env.TALENTOS_BASE_URL = "https://example.test";

    routes = {
      login: await import("@/app/api/auth/login/route"),
      code: await import("@/app/api/auth/code/route"),
      forgot: await import("@/app/api/auth/forgot/route"),
      reset: await import("@/app/api/auth/reset/route"),
      invite: await import("@/app/api/auth/invite/route"),
      invites: await import("@/app/api/users/invites/route"),
      help: await import("@/app/api/users/[id]/sign-in/route"),
      email: await import("@/app/api/account/email/route"),
      account: await import("@/app/api/account/route"),
    };
    currentUser = (await import("@/lib/auth")).getCurrentUserContext;
    const { hashPassword } = await import("@/server/auth/crypto");
    await client.query("INSERT INTO profiles (user_id, email, display_name, role, password_hash) VALUES ($1,$2,'Admin','admin',$3)",
      [admin.id, admin.email, await hashPassword(admin.password)]);
  }, 60_000);

  afterAll(async () => {
    await client?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await client?.end();
  });

  beforeEach(async () => {
    state.cookies.clear();
    state.mail.length = 0;
    state.mailFails = false;
    process.env.STAFF_ACCOUNTS_ENABLED = "true";
    process.env.STAFF_SIGN_IN_CODES = "off";
    await client.query("DELETE FROM staff_account_tokens; DELETE FROM login_throttle");
    await client.query("UPDATE profiles SET email_confirmed_at = NULL, code_exempt = false");
  });

  const signIn = (password = admin.password, email = admin.email) => call(routes.login.POST, { email, password });
  const confirmAdmin = () => client.query("UPDATE profiles SET email_confirmed_at = now() WHERE user_id = $1", [admin.id]);

  it("changes nothing while switched off", async () => {
    process.env.STAFF_ACCOUNTS_ENABLED = "false";
    process.env.STAFF_SIGN_IN_CODES = "confirmed";
    await confirmAdmin();
    expect((await signIn()).data.profile.email).toBe(admin.email);
    expect((await currentUser())?.profile.user_id).toBe(admin.id);
    for (const handler of [routes.forgot.POST, routes.reset.POST, routes.invite.POST, routes.code.POST, routes.invites.POST]) {
      expect((await call(handler, {})).status).toBe(404);
    }
    expect(state.mail).toHaveLength(0);
  });

  it("never asks an unconfirmed or automation account for a code", async () => {
    process.env.STAFF_SIGN_IN_CODES = "confirmed";
    expect((await signIn()).data.profile).toBeDefined();
    await confirmAdmin();
    await client.query("UPDATE profiles SET code_exempt = true WHERE user_id = $1", [admin.id]);
    expect((await signIn()).data.profile).toBeDefined();
  });

  it("requires the emailed code, then remembers the device", async () => {
    process.env.STAFF_SIGN_IN_CODES = "admins";
    await confirmAdmin();
    const first = await signIn();
    expect(first.data).toEqual({ codeRequired: true, emailSent: true });
    expect(state.cookies.has("skarion_access_token")).toBe(false);
    const code = lastCode();
    expect((await call(routes.code.POST, { code: code === "000000" ? "111111" : "000000" })).status).toBe(401);
    expect((await call(routes.code.POST, { code, remember: true })).status).toBe(200);
    expect(state.cookies.has("skarion_access_token")).toBe(true);
    state.cookies.delete("skarion_access_token");
    expect((await signIn()).data.profile).toBeDefined();
  });

  it("stops guessing after five tries", async () => {
    process.env.STAFF_SIGN_IN_CODES = "confirmed";
    await confirmAdmin();
    await signIn();
    const code = lastCode();
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i += 1) await call(routes.code.POST, { code: wrong });
    expect((await call(routes.code.POST, { code })).status).toBe(401);
    expect(state.cookies.has("skarion_access_token")).toBe(false);
  });

  it("accepts an admin's one-time code when mail is down", async () => {
    await signIn();
    const issued = await call(routes.help.POST, { action: "one_time_code" }, { id: admin.id });
    state.cookies.clear();
    process.env.STAFF_SIGN_IN_CODES = "confirmed";
    await confirmAdmin();
    state.mailFails = true;
    expect((await signIn()).data).toEqual({ codeRequired: true, emailSent: false });
    expect((await call(routes.code.POST, { code: issued.data.code })).status).toBe(200);
  });

  it("resets a password once and ends older sessions", async () => {
    await signIn();
    expect(await currentUser()).not.toBeNull();
    await call(routes.forgot.POST, { email: admin.email });
    const token = lastToken();
    expect((await call(routes.reset.POST, { token, password: "a-new-password" })).status).toBe(200);
    expect(await currentUser()).toBeNull();
    expect((await call(routes.reset.POST, { token, password: "another-password" })).status).toBe(400);
    expect((await signIn(admin.password)).status).toBe(401);
    expect((await signIn("a-new-password")).status).toBe(200);
    expect(await currentUser()).not.toBeNull();
    const { hashPassword } = await import("@/server/auth/crypto");
    await client.query("UPDATE profiles SET password_hash = $1 WHERE user_id = $2", [await hashPassword(admin.password), admin.id]);
  });

  it("kills an outstanding reset link when the email changes", async () => {
    await signIn();
    await call(routes.forgot.POST, { email: admin.email });
    const token = lastToken();
    await call(routes.email.POST, { email: "moved@example.test", password: admin.password });
    await call(routes.email.PUT, { code: lastCode() }, undefined, "PUT");
    expect((await call(routes.reset.POST, { token, password: "a-new-password" })).status).toBe(400);
    await client.query("UPDATE profiles SET email = $1 WHERE user_id = $2", [admin.email, admin.id]);
  });

  it("answers forgot password the same for an unknown address", async () => {
    const unknown = await call(routes.forgot.POST, { email: "nobody@example.test" });
    const known = await call(routes.forgot.POST, { email: admin.email });
    expect(unknown).toEqual(known);
    expect(state.mail).toHaveLength(1);
  });

  it("invites someone who then sets a password, once", async () => {
    await signIn();
    const sent = await call(routes.invites.POST, { email: "New@Example.test", display_name: "New Person", role: "co_manager" });
    expect(sent.status).toBe(201);
    const token = lastToken();
    expect((await call(routes.invite.POST, { token })).data).toEqual({ email: "new@example.test", display_name: "New Person" });
    expect((await call(routes.invite.POST, { token, password: "their-password" })).status).toBe(200);
    expect((await call(routes.invite.POST, { token, password: "their-password" })).status).toBe(400);
    const row = await client.query("SELECT role, role_variant, email_confirmed_at FROM profiles WHERE email = 'new@example.test'");
    expect(row.rows[0]).toMatchObject({ role: "manager", role_variant: "co_manager" });
    expect(row.rows[0].email_confirmed_at).not.toBeNull();
    state.cookies.clear();
    expect((await signIn("their-password", "new@example.test")).status).toBe(200);
    // Not an admin, so cannot invite.
    expect((await call(routes.invites.POST, { email: "x@example.test", display_name: "X", role: "admin" })).status).toBe(403);
  });

  it("confirms an email and changes it only with the password and the new code", async () => {
    await signIn();
    await call(routes.email.POST, {});
    expect((await call(routes.email.PUT, { code: lastCode() }, undefined, "PUT")).status).toBe(200);
    expect((await call(routes.email.POST, { email: "moved@example.test", password: "wrong" })).status).toBe(401);
    expect((await call(routes.email.POST, { email: "moved@example.test", password: admin.password })).status).toBe(200);
    expect(state.mail.at(-1)!.to).toBe("moved@example.test");
    await call(routes.email.PUT, { code: lastCode() }, undefined, "PUT");
    const row = await client.query("SELECT email FROM profiles WHERE user_id = $1", [admin.id]);
    expect(row.rows[0].email).toBe("moved@example.test");
    await client.query("UPDATE profiles SET email = $1 WHERE user_id = $2", [admin.email, admin.id]);
  });
});
