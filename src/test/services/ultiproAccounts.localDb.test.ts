/** The "saved for another employer" check on loopback PostgreSQL, with synthetic rows. */
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ultiproSignInFitsTicket } from "@/server/services/ultiproAccounts";

const db = vi.hoisted(() => ({ client: null as any }));
vi.mock("@/server/db/neon", () => ({
  queryOne: async (text: string, params: unknown[] = []) => (await db.client.query(text, params)).rows[0] ?? null,
}));

const url = process.env.AI_APPLY_TICKET_TEST_DB;
const suite = url && ["127.0.0.1", "localhost"].includes(new URL(url).hostname) ? describe : describe.skip;
const origin = "https://recruiting2.ultipro.com";
const posting = (employer: string) =>
  `${origin}/${employer}/JobBoard/11111111-2222-3333-4444-555555555555/OpportunityDetail?opportunityId=66666666-7777-8888-9999-aaaaaaaaaaaa`;

suite("UltiPro saved sign-in on disposable local Postgres (synthetic)", () => {
  const schema = `ultipro_account_${randomUUID().replaceAll("-", "")}`;
  let connected = false;
  const allowed = (candidateId: string, employer: string) => ultiproSignInFitsTicket(candidateId, posting(employer));

  beforeAll(async () => {
    db.client = new Client({ connectionString: url });
    await db.client.connect();
    connected = true;
    await db.client.query(`CREATE SCHEMA ${schema}`);
    await db.client.query(`SET search_path=${schema};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY);
      CREATE TABLE extension_api_keys(id uuid PRIMARY KEY);
      CREATE TABLE candidates(id uuid PRIMARY KEY,status text NOT NULL);
      CREATE TABLE applications(id uuid PRIMARY KEY,candidate_id uuid NOT NULL,job_id uuid);
      CREATE TABLE browser_worker_queue_workers(id uuid PRIMARY KEY);
      CREATE TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY,application_id uuid NOT NULL,job_url text NOT NULL);`);
    for (const file of ["163_candidate_employer_account_ledger", "168_candidate_employer_credentials", "171_ae_employer_credential_versions"]) {
      await db.client.query(await readFile(`sql/neon_fixes/${file}.sql`, "utf8"));
    }
  });
  afterAll(async () => {
    if (!connected) return;
    await db.client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await db.client.end();
  });

  it("allows a new candidate and the same employer, and refuses a second employer", async () => {
    const [candidate, application, worker, request] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await db.client.query("INSERT INTO candidates VALUES($1,'active')", [candidate]);
    await db.client.query("INSERT INTO applications(id,candidate_id) VALUES($1,$2)", [application, candidate]);
    await db.client.query("INSERT INTO browser_worker_queue_workers VALUES($1)", [worker]);
    await db.client.query("INSERT INTO browser_worker_queue_jobs VALUES($1,$2,$3)", [request, application, posting("ABC1000ABCDE")]);
    await expect(allowed(candidate, "ABC1000ABCDE")).resolves.toBe(true);
    await db.client.query(`INSERT INTO candidate_employer_credential_versions
        (candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,created_by_worker_id,worker_request_id,idempotency_key)
      VALUES($1,$2,$3,'person@candidate.example.test',$7,'worker_signup','pending',$4,$5,$6)`,
      [candidate, application, origin, worker, request, randomUUID(), `enc:${"x".repeat(64)}`]);
    await expect(allowed(candidate, "ABC1000ABCDE")).resolves.toBe(true);
    await expect(allowed(candidate, "XYZ2000XYZAB")).resolves.toBe(false);
  });
});
