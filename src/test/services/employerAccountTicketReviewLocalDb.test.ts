import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.AI_APPLY_TICKET_TEST_DB;
const suite = url ? describe : describe.skip;

suite("account review migration on disposable local Postgres", () => {
  const schema = `account_review_${randomUUID().replaceAll("-", "")}`;
  let db: Client;
  const candidate = randomUUID(), application = randomUUID(), actor = randomUUID();
  const observation = randomUUID(), proof = randomUUID();
  let connected = false;

  beforeAll(async () => {
    db = new Client({connectionString:url});
    await db.connect();
    connected = true;
    await db.query(`CREATE SCHEMA ${schema}; SET search_path=${schema};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY,is_active boolean);
      CREATE TABLE candidates(id uuid PRIMARY KEY);
      CREATE TABLE applications(id uuid PRIMARY KEY,candidate_id uuid);
      CREATE TABLE extension_api_keys(id uuid PRIMARY KEY);
      CREATE TABLE application_proofs(id uuid PRIMARY KEY,application_id uuid REFERENCES applications(id),
        file_type text,uploaded_at timestamptz DEFAULT now());`);
    for (const name of ["163_candidate_employer_account_ledger", "166_candidate_employer_account_ticket_reviews"]) {
      await db.query(await readFile(`sql/neon_fixes/${name}.sql`,"utf8"));
    }
    await db.query("INSERT INTO profiles VALUES($1,true)",[actor]);
    await db.query("INSERT INTO candidates VALUES($1)",[candidate]);
    await db.query("INSERT INTO applications VALUES($1,$2)",[application,candidate]);
    await db.query("INSERT INTO application_proofs(id,application_id,file_type) VALUES($1,$2,'image/png')",
      [proof,application]);
    await db.query(`INSERT INTO candidate_employer_account_events
      (id,event_id,candidate_id,instance_id,recorded_by,portal_key,portal_origin,page_url,
       event_type,password_field_seen,occurred_at,content_hash)
      VALUES($1,$2,$3,$4,$5,'https://job-boards.greenhouse.io/acme',
             'https://job-boards.greenhouse.io','https://job-boards.greenhouse.io/acme',
             'signin_submitted',true,now(),repeat('a',64))`,
      [observation,randomUUID(),candidate,randomUUID(),actor]);
  });

  afterAll(async () => {
    if (!connected) return;
    await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await db.end();
  });

  it("keeps observed pages separate from verified, proof-backed reviews", async () => {
    expect((await db.query("SELECT count(*)::int AS count FROM candidate_employer_account_ticket_reviews")).rows[0].count).toBe(0);
    await expect(db.query(`INSERT INTO candidate_employer_account_ticket_reviews
      (application_id,candidate_id,portal_key,portal_origin,review_state,source_observation_id,
       reviewed_by,idempotency_key) VALUES($1,$2,'https://job-boards.greenhouse.io/acme',
       'https://job-boards.greenhouse.io','access_verified',$3,$4,$5)`,
      [application,candidate,observation,actor,randomUUID()])).rejects.toThrow();
    await db.query(`INSERT INTO candidate_employer_account_ticket_reviews
      (application_id,candidate_id,portal_key,portal_origin,review_state,source_observation_id,
       proof_id,reviewed_by,idempotency_key) VALUES($1,$2,'https://job-boards.greenhouse.io/acme',
       'https://job-boards.greenhouse.io','access_verified',$3,$4,$5,$6)`,
      [application,candidate,observation,proof,actor,randomUUID()]);
    expect((await db.query("SELECT review_state FROM candidate_employer_account_ticket_reviews")).rows[0].review_state)
      .toBe("access_verified");
  });
});
