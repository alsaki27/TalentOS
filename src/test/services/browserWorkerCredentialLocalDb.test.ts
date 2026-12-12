import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { pruneEmployerCredentialHistorySql } from "@/server/services/employerCredentialHistory";

const url = process.env.AI_APPLY_TICKET_TEST_DB;
const suite = url && ["127.0.0.1","localhost"].includes(new URL(url).hostname) ? describe : describe.skip;

suite("employer credential migration on disposable local Postgres", () => {
  const schema = `employer_credential_${randomUUID().replaceAll("-", "")}`;
  let db: Client;
  const candidate = randomUUID(), worker = randomUUID(), request = randomUUID(), application = randomUUID(), actor = randomUUID();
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
      CREATE TABLE applications(id uuid PRIMARY KEY);
      CREATE TABLE browser_worker_queue_workers(id uuid PRIMARY KEY);
      CREATE TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY);
    `);
    await db.query(await readFile("sql/neon_fixes/163_candidate_employer_account_ledger.sql", "utf8"));
    await db.query(await readFile("sql/neon_fixes/168_candidate_employer_credentials.sql", "utf8"));
    const migration171=await readFile("sql/neon_fixes/171_ae_employer_credential_versions.sql", "utf8");
    await db.query(migration171);
    await db.query(migration171);
    await db.query("INSERT INTO candidates VALUES($1)",[candidate]);
    await db.query("INSERT INTO applications VALUES($1)",[application]);
    await db.query("INSERT INTO profiles VALUES($1)",[actor]);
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

  it("preserves confirmed credentials and caps encrypted history at three", async()=>{
    await db.query("INSERT INTO candidate_employer_credential_versions(candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,created_by_user_id,idempotency_key,confirmed_at) VALUES($1,$2,'https://jobs.example.test','candidate@example.test','enc:known-good','worker_signup','confirmed',$3,$4,now())",[candidate,application,actor,randomUUID()]);
    for(let i=0;i<4;i++) await db.query("INSERT INTO candidate_employer_credential_versions(candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,created_by_user_id,idempotency_key,created_at) VALUES($1,$2,'https://jobs.example.test','candidate@example.test',$3,'ae_reset','pending',$4,$5,now()+($6::int*interval '1 second'))",[candidate,application,"enc:pending-"+i,actor,randomUUID(),i+1]);
    const good=(await db.query("SELECT encrypted_password,state FROM candidate_employer_credential_versions WHERE candidate_id=$1 AND source='worker_signup'",[candidate])).rows[0];
    expect(good).toEqual({encrypted_password:"enc:known-good",state:"confirmed"});
    await db.query(pruneEmployerCredentialHistorySql,[candidate,"https://jobs.example.test"]);
    const count=await db.query("SELECT count(*)::int AS n FROM candidate_employer_credential_versions WHERE candidate_id=$1 AND portal_origin='https://jobs.example.test'",[candidate]);
    expect(count.rows[0].n).toBe(3);
    const survivor=(await db.query("SELECT encrypted_password,state FROM candidate_employer_credential_versions WHERE candidate_id=$1 AND source='worker_signup'",[candidate])).rows[0];
    expect(survivor).toEqual({encrypted_password:"enc:known-good",state:"confirmed"});
    const pending=(await db.query("SELECT encrypted_password FROM candidate_employer_credential_versions WHERE candidate_id=$1 AND state='pending' ORDER BY created_at",[candidate])).rows.map(row=>row.encrypted_password);
    expect(pending).toEqual(["enc:pending-2","enc:pending-3"]);
    const plaintext=await db.query("SELECT count(*)::int AS n FROM candidate_employer_credential_versions WHERE encrypted_password NOT LIKE 'enc:%'");
    expect(plaintext.rows[0].n).toBe(0);
  });
});
