import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readEmployerAccountTicketReviewContext, recordEmployerAccountTicketReview } from "@/server/services/employerAccountTicketReviewService";

const url = process.env.AI_APPLY_TICKET_TEST_DB;
const suite = url && ["127.0.0.1","localhost"].includes(new URL(url).hostname) ? describe : describe.skip;

suite("account review migration on disposable local Postgres", () => {
  const schema = `account_review_${randomUUID().replaceAll("-", "")}`;
  let db: Client;
  const candidate = randomUUID(), application = randomUUID(), actor = randomUUID();
  const observation = randomUUID(), proof = randomUUID(), job = randomUUID();
  const aliasEmail = "portal-alias@example.test";
  let connected = false;

  beforeAll(async () => {
    db = new Client({connectionString:url});
    await db.connect();
    connected = true;
    const serviceUrl = new URL(url!);
    serviceUrl.searchParams.set("options",`-c search_path=${schema}`);
    vi.stubEnv("DATABASE_URL",serviceUrl.toString());
    await db.query(`CREATE SCHEMA ${schema}; SET search_path=${schema};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY,is_active boolean);
      CREATE TABLE candidates(id uuid PRIMARY KEY,email text,account_email text);
      CREATE TABLE jobs(id uuid PRIMARY KEY);
      CREATE TABLE applications(id uuid PRIMARY KEY,candidate_id uuid);
      CREATE TABLE extension_api_keys(id uuid PRIMARY KEY);
      CREATE TABLE browser_worker_queue_workers(id uuid PRIMARY KEY);
      CREATE TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY,application_id uuid,job_url text,
        queue_lane text,created_at timestamptz DEFAULT now());
      CREATE TABLE application_proofs(id uuid PRIMARY KEY,application_id uuid REFERENCES applications(id),
        file_type text,uploaded_at timestamptz DEFAULT now());`);
    for (const name of ["136_candidate_application_facts", "163_candidate_employer_account_ledger",
      "168_candidate_employer_credentials", "171_ae_employer_credential_versions",
      "166_candidate_employer_account_ticket_reviews"]) {
      await db.query(await readFile(`sql/neon_fixes/${name}.sql`,"utf8"));
    }
    await db.query("INSERT INTO profiles VALUES($1,true)",[actor]);
    await db.query("INSERT INTO candidates VALUES($1,'candidate@example.test',NULL)",[candidate]);
    await db.query("INSERT INTO jobs VALUES($1)",[job]);
    await db.query("INSERT INTO applications VALUES($1,$2)",[application,candidate]);
    await db.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,job_url,queue_lane)
      VALUES($1,$2,'https://job-boards.greenhouse.io/acme/jobs/42','ai_apply')`,[randomUUID(),application]);
    await db.query("INSERT INTO application_proofs(id,application_id,file_type) VALUES($1,$2,'image/png')",
      [proof,application]);
    await db.query(`INSERT INTO candidate_employer_account_events
      (id,event_id,candidate_id,instance_id,recorded_by,portal_key,portal_origin,page_url,
       event_type,login_email,password_field_seen,occurred_at,content_hash)
      VALUES($1,$2,$3,$4,$5,'https://job-boards.greenhouse.io/acme',
             'https://job-boards.greenhouse.io','https://job-boards.greenhouse.io/acme',
             'signin_submitted',$6,true,now(),repeat('a',64))`,
      [observation,randomUUID(),candidate,randomUUID(),actor,aliasEmail]);
  });

  afterAll(async () => {
    if (!connected) return;
    await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await db.end();
    vi.unstubAllEnvs();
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

  it("requires an approved candidate-attested alias and same-ticket recent image proof", async () => {
    const input = {state:"access_verified" as const,sourceObservationId:observation,
      proofId:proof,idempotencyKey:randomUUID()};
    await expect(recordEmployerAccountTicketReview(application,actor,input)).rejects.toThrow(/login email/);
    const aliasFact = randomUUID();
    await db.query(`INSERT INTO candidate_application_facts
      (id,candidate_id,section,question,question_key,value_kind,disposition,answer_value,
       source_kind,source_ref,review_state,created_by_user_id,reviewed_by_user_id,reviewed_at)
      VALUES($1,$2,'Employer account','Employer portal login email alias',
        'employer portal login email alias','text','known',to_jsonb($3::text),
        'candidate_attested','candidate-confirmed-alias','approved',$4,$4,now())`,
      [aliasFact,candidate,aliasEmail,actor]);
    const otherApplication = randomUUID(), wrongProof = randomUUID(), staleProof = randomUUID();
    await db.query("INSERT INTO applications VALUES($1,$2)",[otherApplication,candidate]);
    await db.query("INSERT INTO application_proofs VALUES($1,$2,'image/png',now())",[wrongProof,otherApplication]);
    await db.query("INSERT INTO application_proofs VALUES($1,$2,'image/png',now()-interval '2 days')",[staleProof,application]);
    await expect(recordEmployerAccountTicketReview(application,actor,{...input,proofId:wrongProof})).rejects.toThrow(/proof/);
    await expect(recordEmployerAccountTicketReview(application,actor,{...input,proofId:staleProof})).rejects.toThrow(/proof/);
    const recorded = await recordEmployerAccountTicketReview(application,actor,input);
    expect(recorded.review_state).toBe("access_verified");
    expect((await recordEmployerAccountTicketReview(application,actor,input)).id).toBe(recorded.id);
    await expect(recordEmployerAccountTicketReview(application,actor,{...input,state:"challenge_cleared"}))
      .rejects.toThrow(/changed/);
    const context = await readEmployerAccountTicketReviewContext(application);
    expect(context.observations[0].identity_matched).toBe(true);
    expect(context.reviews[0].id).toBe(recorded.id);
    await db.query(`INSERT INTO candidate_application_facts
      (id,revision,candidate_id,section,question,question_key,value_kind,disposition,answer_value,
       source_kind,source_ref,review_state,created_by_user_id)
      SELECT id,2,candidate_id,section,question,question_key,value_kind,disposition,answer_value,
             source_kind,source_ref,'draft',created_by_user_id
        FROM candidate_application_facts WHERE id=$1 AND revision=1`,[aliasFact]);
    await expect(recordEmployerAccountTicketReview(application,actor,{...input,idempotencyKey:randomUUID()}))
      .rejects.toThrow(/login email/);
    expect((await readEmployerAccountTicketReviewContext(application)).observations[0].identity_matched).toBe(false);
    await db.query("UPDATE candidates SET account_email=$1 WHERE id=$2",[aliasEmail,candidate]);
    expect((await readEmployerAccountTicketReviewContext(application)).observations[0].identity_matched).toBe(true);
  });
});
