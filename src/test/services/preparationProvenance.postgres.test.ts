import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from "vitest";
import { sameJobRevisionsSql } from "@/server/services/browserWorkerQueueService";

const localPostgres = process.env.AI_APPLY_PGLITE_PATH;
const [candidate, application, job, request, prior, fact, staff] = Array.from({ length: 7 }, () => randomUUID());
const question = "How did you learn about this position?";
let db: {
  exec(sql: string): Promise<unknown>;
  query(sql: string, params: unknown[]): Promise<{ rows: unknown[] }>;
  close(): Promise<void>;
};

describe.skipIf(!localPostgres)("application-bound approval provenance", () => {
  const read = async () => (await db.query(
    `SELECT ${sameJobRevisionsSql} AS revisions FROM browser_worker_queue_jobs q WHERE q.id=$1`, [request])).rows;
  beforeAll(async () => {
    const { PGlite } = createRequire(import.meta.url)(localPostgres!);
    db = new PGlite();
    await db.exec(`
      CREATE TABLE candidates (id uuid PRIMARY KEY);
      INSERT INTO candidates VALUES ('${candidate}');
      CREATE TABLE jobs (id uuid PRIMARY KEY);
      CREATE TABLE browser_worker_queue_jobs (
        id uuid PRIMARY KEY, application_id uuid, candidate_id uuid, job_id uuid, job_url text,
        job_version text, queue_lane text, browser_policy jsonb, status text, result jsonb, completed_at timestamptz
      );
      INSERT INTO browser_worker_queue_jobs VALUES
        ('${request}', '${application}', '${candidate}', '${job}', 'https://jobs.example.org/123', 'v1',
          'ai_apply','{"kind":"ats_preparation"}','leased', NULL, NULL),
        ('${prior}', '${application}', '${candidate}', '${job}', 'https://jobs.example.org/123', 'v1',
          'ai_apply','{"kind":"ats_preparation"}','needs_human',
          '{"reason":"missing_required_answers","missingQuestions":["${question}"]}', now() - interval '1 day');
    `);
    await db.exec(readFileSync("sql/neon_fixes/136_candidate_application_facts.sql", "utf8"));
    await db.exec(`INSERT INTO candidate_application_facts
      (id, revision, candidate_id, section, question, question_key, value_kind, disposition, answer_value,
       source_kind, source_ref, created_by_user_id, review_state, reviewed_by_user_id, reviewed_at)
      VALUES ('${fact}', 1, '${candidate}', 'Screening', '${question}', lower('${question}'), 'text', 'known',
        '"Job board"', 'document', 'staff-entry:${staff}:worker-request:${prior}', '${staff}', 'approved', '${staff}', now())`);
  }, 30000);
  afterAll(async () => { await db?.close(); });
  beforeEach(async () => { await db.exec("BEGIN"); });
  afterEach(async () => { await db.exec("ROLLBACK"); });

  it("keeps the lease even when no qualifying prior approval exists", async () => {
    expect(await read()).toEqual([{ revisions: { [fact]: 1 } }]);
    await db.query("DELETE FROM browser_worker_queue_jobs WHERE id=$1", [prior]);
    expect(await read()).toEqual([{ revisions: null }]);
  });

  it.each(["application_id=gen_random_uuid()", "candidate_id=gen_random_uuid()", "job_id=gen_random_uuid()",
    "job_version='v2'", "job_url='https://jobs.example.org/124'", "queue_lane='manual'", "status='failed'",
    "result='{}'::jsonb", "completed_at=now()+interval '1 day'", "browser_policy=NULL"])(
    "withholds a flag when the reported run differs on %s", async assignment => {
      await db.query(`UPDATE browser_worker_queue_jobs SET ${assignment} WHERE id=$1`, [prior]);
      expect(await read()).toEqual([{ revisions: null }]);
    });

  it.each(["source_ref='staff-entry:other'", "question='Another question'",
    "review_state='revoked', revoked_by_user_id=created_by_user_id, revoked_at=now()",
    "expires_at=now()-interval '1 day'", "reviewed_by_user_id=gen_random_uuid()"])(
    "withholds a flag for a changed approval on %s", async assignment => {
      await db.query(`UPDATE candidate_application_facts SET ${assignment} WHERE id=$1`, [fact]);
      expect(await read()).toEqual([{ revisions: null }]);
    });

  it("does not grant a later revision the proof of an older approval", async () => {
    await db.exec(`INSERT INTO candidate_application_facts
      (id, revision, candidate_id, section, question, question_key, value_kind, disposition, answer_value,
       source_kind, source_ref, created_by_user_id, review_state)
      SELECT id, 2, candidate_id, section, question, question_key, value_kind, disposition, answer_value,
             source_kind, source_ref, created_by_user_id, 'draft' FROM candidate_application_facts`);
    expect(await read()).toEqual([{ revisions: null }]);
  });
});
