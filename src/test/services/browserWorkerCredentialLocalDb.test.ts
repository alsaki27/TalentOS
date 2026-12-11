import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const url = process.env.AI_APPLY_TICKET_TEST_DB;
const suite = url && ["127.0.0.1","localhost"].includes(new URL(url).hostname) ? describe : describe.skip;

suite("employer credential migration on disposable local Postgres", () => {
  const schema = `employer_credential_${randomUUID().replaceAll("-", "")}`;
  let db: Client;
  const candidate = randomUUID(), worker = randomUUID(), request = randomUUID();
  let connected = false;

  beforeAll(async () => {
    db = new Client({ connectionString: url });
    await db.connect();
    connected = true;
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET search_path=${schema};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY);
      CREATE TABLE extension_api_keys(id uuid PRIMARY KEY);
      CREATE TABLE candidates(id uuid PRIMARY KEY);
      CREATE TABLE browser_worker_queue_workers(id uuid PRIMARY KEY);
      CREATE TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY);
    `);
    await db.query(await readFile("sql/neon_fixes/163_candidate_employer_account_ledger.sql", "utf8"));
    await db.query(await readFile("sql/neon_fixes/168_candidate_employer_credentials.sql", "utf8"));
    await db.query("INSERT INTO candidates VALUES($1)",[candidate]);
    await db.query("INSERT INTO browser_worker_queue_workers VALUES($1)",[worker]);
    await db.query("INSERT INTO browser_worker_queue_jobs VALUES($1)",[request]);
  });

  afterAll(async () => {
    if (!connected) return;
    await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await db.end();
    vi.unstubAllEnvs();
  });

  it("stores pending ciphertext without a confirmed account, then records explicit signup confirmation", async () => {
    await db.query(`INSERT INTO candidate_employer_credentials
      (candidate_id,portal_origin,login_email,encrypted_password,state,created_by_worker_id)
      VALUES($1,'https://jobs.example.test','candidate@example.test','enc:synthetic-ciphertext','pending',$2)`,[candidate,worker]);
    let stored = (await db.query("SELECT encrypted_password,state,confirmed_at FROM candidate_employer_credentials WHERE candidate_id=$1",[candidate])).rows[0];
    expect(stored).toEqual({ encrypted_password: "enc:synthetic-ciphertext", state: "pending", confirmed_at: null });
    await expect(db.query(`INSERT INTO candidate_employer_credentials
      (candidate_id,portal_origin,login_email,encrypted_password,state,created_by_worker_id)
      VALUES($1,'https://other.example.test','candidate@example.test','synthetic-password','pending',$2)`,[candidate,worker]))
      .rejects.toThrow();
    await db.query(`UPDATE candidate_employer_credentials SET state='confirmed',confirmed_at=now()
      WHERE candidate_id=$1 AND portal_origin='https://jobs.example.test'`,[candidate]);
    stored = (await db.query("SELECT encrypted_password,state,confirmed_at FROM candidate_employer_credentials WHERE candidate_id=$1",[candidate])).rows[0];
    expect(stored.encrypted_password).toBe("enc:synthetic-ciphertext");
    expect(stored.state).toBe("confirmed");
    expect(stored.confirmed_at).toBeTruthy();
  });
});
