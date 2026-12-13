import { randomUUID } from "node:crypto";
import { Client, Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ pool:null as Pool | null }));
vi.mock("@/server/db/neon", () => ({ query:async (statement:string, values:unknown[]) =>
  (await db.pool!.query(statement, values)).rows,
  queryOne:async (statement:string, values:unknown[]) => (await db.pool!.query(statement, values)).rows[0] ?? null }));
import { auditSubmissionRecordObservations } from "@/server/services/submissionRecordAuditService";

const url = process.env.SUBMISSION_AUDIT_TEST_DB;
describe.skipIf(!url)("recorder audit on disposable loopback PostgreSQL", () => {
  const schema = `submission_audit_${randomUUID().replaceAll("-", "")}`;
  const candidate = randomUUID(), instance = randomUUID(), job = randomUUID();
  let admin: Client;
  beforeAll(async () => {
    if (!url || new URL(url).hostname !== "127.0.0.1") throw new Error("Use a disposable loopback PostgreSQL database.");
    admin = new Client({ connectionString:url }); await admin.connect();
    await admin.query(`CREATE SCHEMA ${schema}`);
    db.pool = new Pool({ connectionString:url, options:`-c search_path=${schema}` });
    await db.pool.query(`CREATE TABLE candidates (id uuid PRIMARY KEY,status text,pipeline_stage text,email text,account_email text);
      CREATE TABLE jobs (id uuid PRIMARY KEY,is_active boolean,apply_url text,source_url text);
      CREATE TABLE candidate_application_facts (id uuid,candidate_id uuid,question_key text,review_state text,revision int);
      CREATE TABLE candidate_submission_records (id uuid,candidate_id uuid,instance_id uuid,question text,answer text,
        page_url text,field_key text,field_type text,event_type text,recorded_at timestamptz,dismissed_at timestamptz);`);
    await db.pool.query("INSERT INTO candidates VALUES($1,'active','applying','right@example.com',NULL)",[candidate]);
    await db.pool.query("INSERT INTO jobs VALUES($1,true,'https://jobs.example.com/posting/1',NULL)",[job]);
    await db.pool.query(`INSERT INTO candidate_submission_records VALUES
      ($1,$2,$3,'Are you able to work weekends?','Yes','https://jobs.example.com/posting/1','weekends','text','input','2026-01-01T00:00:00Z'),
      ($4,$2,$3,'Are you able to work weekends?','No','https://jobs.example.com/posting/1','weekends','text','change','2026-01-01T00:00:01Z'),
      ($5,$2,$3,'Are you able to work weekends?','Yes','https://not-a-job.example.com/apply','other','text','change','2026-01-01T00:00:02Z')`,
    [randomUUID(),candidate,instance,randomUUID(),randomUUID()]);
  });
  afterAll(async () => {
    await db.pool?.end();
    if (admin) { await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); }
  });
  it("uses active jobs as an origin gate and collapses repeat edits", async () => {
    const result = await auditSubmissionRecordObservations(candidate);
    expect(result).toMatchObject({ complete:true, scanned:3, latestFields:2 });
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]).toMatchObject({ status:"review_single_site", proposedAnswer:"No", observations:1 });
    expect(result.skipped.unverified_application_origin).toBe(1);
  });
});
