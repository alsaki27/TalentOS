import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const managerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const auth = vi.hoisted(() => ({ role: "manager" as string | null }));
vi.mock("@/lib/auth", () => ({
  MASTER_DATA_MANAGER_ROLES: ["admin", "manager"],
  requireCurrentUser: async (roles?: string[]) => {
    if (!auth.role) return { context: null, response: Response.json({ error: "Authentication required" }, { status: 401 }) };
    if (roles?.length && !roles.includes(auth.role)) return { context: null, response: Response.json({ error: "Permission denied" }, { status: 403 }) };
    return { context: { user: { id: managerId, email: "manager@example.test" }, profile: { role: auth.role } }, response: null };
  },
}));

const connectionString = process.env.AI_APPLY_TICKET_TEST_DB;
const enabled = Boolean(connectionString);
const loopback = connectionString ? new Set(["localhost", "127.0.0.1", "::1"]).has(new URL(connectionString).hostname) : true;
const basePool = enabled && loopback ? new Pool({ connectionString }) : null;
let schema = "";
let candidateId = "";
let route: typeof import("@/app/api/candidates/[id]/employer-terms-authorization/route");

const ctx = (id = candidateId) => ({ params: { id } });
const put = (body: unknown, headers: Record<string, string> = {}) => route.PUT(new Request("http://localhost/api/candidates/x/employer-terms-authorization",
  { method: "PUT", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }), ctx());
const del = (headers: Record<string, string> = {}) => route.DELETE(new Request("http://localhost/api/candidates/x/employer-terms-authorization", { method: "DELETE", headers }), ctx());
const get = () => route.GET(new Request("http://localhost/api/candidates/x/employer-terms-authorization"), ctx());
const q = (text: string, values: unknown[] = []) => basePool!.query(text.replaceAll("@@", schema + "."), values);

describe.skipIf(!enabled || !loopback)("employer terms authorization (loopback PostgreSQL)", () => {
  beforeAll(async () => {
    schema = `employer_terms_${randomUUID().replace(/-/g, "")}`;
    const client = await basePool!.connect();
    try {
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET search_path TO ${schema},public`);
      await client.query(`CREATE TABLE profiles(user_id uuid PRIMARY KEY, display_name text);
        CREATE TABLE candidates(id uuid PRIMARY KEY);
        CREATE TABLE audit_logs(id bigserial PRIMARY KEY, actor_user_id uuid, actor_email text, action text NOT NULL, entity_type text, entity_id text,
          metadata jsonb, created_at timestamptz DEFAULT now())`);
      const migration = await fs.readFile(path.join(process.cwd(), "sql/neon_fixes/195_candidate_employer_terms_authorization.sql"), "utf8");
      await client.query(migration);
      await client.query(migration); // idempotent
      await client.query(`INSERT INTO profiles(user_id, display_name) VALUES ($1, 'Maya Manager')`, [managerId]);
      candidateId = randomUUID();
      await client.query(`INSERT INTO candidates(id) VALUES ($1)`, [candidateId]);
      const url = new URL(connectionString!);
      url.searchParams.set("options", `-csearch_path=${schema},public`);
      vi.stubEnv("DATABASE_URL", url.toString());
      route = await import("@/app/api/candidates/[id]/employer-terms-authorization/route");
    } finally { client.release(); }
  }, 30000);
  afterAll(async () => {
    if (schema && basePool) await basePool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    vi.unstubAllEnvs();
    await basePool?.end();
  });
  beforeEach(() => { auth.role = "manager"; });

  it("migration 195 applies twice, references profiles(user_id), and keeps the 500 character note limit", async () => {
    const fks = await q(`SELECT confrelid::regclass::text AS target FROM pg_constraint WHERE contype='f'
      AND conrelid IN ('@@candidate_employer_terms_authorizations'::regclass,'@@candidate_employer_terms_authorization_events'::regclass)`);
    expect(fks.rows.map(row => row.target.replace(`${schema}.`, "")).sort()).toEqual(["candidates", "candidates", "profiles", "profiles"]);
    await expect(q(`INSERT INTO @@candidate_employer_terms_authorizations(candidate_id,authorized,authorization_version,note) VALUES ($1,true,'v',$2)`,
      [randomUUID(), "x".repeat(501)])).rejects.toThrow();
  });

  it("reports Not authorized before anything is saved", async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ authorized: false, authorizationVersion: null, botAcceptanceEnabled: false });
  });

  it("authorizes, records an event and an audit entry, and shows who and when", async () => {
    const response = await put({ authorized: true, authorizationVersion: "employer-terms-v1", note: "Agreed on the onboarding call" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ authorized: true, authorizationVersion: "employer-terms-v1",
      authorizedBy: { id: managerId, name: "Maya Manager" }, revokedAt: null, note: "Agreed on the onboarding call" });
    const events = await q(`SELECT action, actor, version FROM @@candidate_employer_terms_authorization_events WHERE candidate_id=$1 ORDER BY at, id`, [candidateId]);
    expect(events.rows).toEqual([{ action: "authorized", actor: managerId, version: "employer-terms-v1" }]);
    const audit = await q(`SELECT action, entity_type, entity_id, actor_user_id, metadata FROM @@audit_logs ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]).toMatchObject({ action: "candidate.employer_terms_authorized", entity_type: "candidate", entity_id: candidateId, actor_user_id: managerId });
    expect(JSON.stringify(audit.rows[0].metadata)).not.toContain("onboarding call");
    expect(await (await get()).json()).toMatchObject({ authorized: true });
  });

  it("revokes with DELETE, records a second event, and keeps the history", async () => {
    const response = await del();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ authorized: false, authorizationVersion: "employer-terms-v1" });
    const row = await q(`SELECT authorized, revoked_at FROM @@candidate_employer_terms_authorizations WHERE candidate_id=$1`, [candidateId]);
    expect(row.rows[0].authorized).toBe(false);
    expect(row.rows[0].revoked_at).not.toBeNull();
    const events = await q(`SELECT action FROM @@candidate_employer_terms_authorization_events WHERE candidate_id=$1 ORDER BY at, id`, [candidateId]);
    expect(events.rows.map(r => r.action)).toEqual(["authorized", "revoked"]);
    expect((await q(`SELECT action FROM @@audit_logs ORDER BY id DESC LIMIT 1`)).rows[0].action).toBe("candidate.employer_terms_revoked");
    // Revoking again has nothing to revoke and writes no further event.
    expect((await del()).status).toBe(404);
    expect((await q(`SELECT count(*)::int AS n FROM @@candidate_employer_terms_authorization_events WHERE candidate_id=$1`, [candidateId])).rows[0].n).toBe(2);
  });

  it("re-authorizing clears the revocation; PUT authorized:false revokes", async () => {
    expect((await put({ authorized: true, authorizationVersion: "employer-terms-v2" })).status).toBe(200);
    const row = await q(`SELECT authorized, revoked_at, authorization_version FROM @@candidate_employer_terms_authorizations WHERE candidate_id=$1`, [candidateId]);
    expect(row.rows[0]).toMatchObject({ authorized: true, revoked_at: null, authorization_version: "employer-terms-v2" });
    expect((await put({ authorized: false, authorizationVersion: "employer-terms-v2" })).status).toBe(200);
    expect((await q(`SELECT authorized FROM @@candidate_employer_terms_authorizations WHERE candidate_id=$1`, [candidateId])).rows[0].authorized).toBe(false);
    expect((await q(`SELECT action FROM @@candidate_employer_terms_authorization_events WHERE candidate_id=$1 ORDER BY at, id`, [candidateId])).rows.map(r => r.action))
      .toEqual(["authorized", "revoked", "authorized", "revoked"]);
  });

  it.each(["application_engineer", "recruiter", "ae", "candidate"])("returns 403 for a %s on GET, PUT and DELETE and changes nothing", async role => {
    auth.role = role;
    const before = (await q(`SELECT count(*)::int AS n FROM @@candidate_employer_terms_authorization_events`)).rows[0].n;
    expect((await get()).status).toBe(403);
    expect((await put({ authorized: true, authorizationVersion: "employer-terms-v1" })).status).toBe(403);
    expect((await del()).status).toBe(403);
    expect((await q(`SELECT count(*)::int AS n FROM @@candidate_employer_terms_authorization_events`)).rows[0].n).toBe(before);
  });

  it("returns 401 when signed out and allows an admin", async () => {
    auth.role = null;
    expect((await get()).status).toBe(401);
    auth.role = "admin";
    expect((await get()).status).toBe(200);
  });

  it("validates input, the candidate id, the candidate and a cross-origin request", async () => {
    expect((await put({ authorized: "yes", authorizationVersion: "v1" })).status).toBe(400);
    expect((await put({ authorized: true })).status).toBe(400);
    expect((await put({ authorized: true, authorizationVersion: "bad version!" })).status).toBe(400);
    expect((await put({ authorized: true, authorizationVersion: "v1", note: "x".repeat(501) })).status).toBe(400);
    expect((await put({ authorized: true, authorizationVersion: "v1", extra: 1 })).status).toBe(400);
    expect((await put({ authorized: true, authorizationVersion: "v1" }, { Origin: "https://evil.example" })).status).toBe(403);
    expect((await del({ Origin: "https://evil.example" })).status).toBe(403);
    expect((await route.GET(new Request("http://localhost/x"), ctx("not-a-uuid"))).status).toBe(400);
    expect((await route.GET(new Request("http://localhost/x"), ctx(randomUUID()))).status).toBe(404);
  });
});
