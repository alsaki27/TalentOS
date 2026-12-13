// Explicitly local. All SQL runs against a disposable schema containing synthetic data.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";

const db = vi.hoisted(() => ({ pool: null as Pool | null }));
type Statement = { text: string; values: unknown[] };
vi.mock("@/server/db/neon", () => ({
  query: async (text: string, params: unknown[]) => (await db.pool!.query(text, params)).rows,
  queryOne: async (text: string, params: unknown[]) => (await db.pool!.query(text, params)).rows[0] ?? null,
  sql: () => ({
    transaction: async (build: (tx: { query: (text: string, values: unknown[]) => Statement }) => Statement[]) => {
      const client = await db.pool!.connect();
      try {
        await client.query("BEGIN");
        const results = [];
        for (const statement of build({ query: (text, values) => ({ text, values }) })) {
          results.push((await client.query(statement)).rows);
        }
        await client.query("COMMIT");
        return results;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    },
  }),
}));
vi.mock("@/server/services/aiApplyStaffNotifications", () => ({ deliverAiApplyStaffNotices: vi.fn() }));
vi.mock("@/server/services/aiApplyStaffRecovery", () => ({ afterAiAnswerApproval: vi.fn() }));
import { approveSubmissionAnswer, listCandidateApplicationFacts } from "@/server/services/candidateApplicationFactsService";
import { listCandidateSubmissionRecords, rejectSubmissionAnswer } from "@/server/services/submissionRecordService";
import { resolveApplicationFacts } from "@/lib/candidateApplicationFacts";

const candidate = crypto.randomUUID(), reviewer = crypto.randomUUID(), other = crypto.randomUUID();
const schema = "review_" + crypto.randomUUID().replaceAll("-", "");
async function add(question: string, field: string, answer: string) {
  const result = await db.pool!.query(`INSERT INTO candidate_submission_records
    (candidate_id,event_id,instance_id,instance_name,question,answer,field_key,field_type,
    event_type,recorded_at,page_url,page_title,content_hash)
    VALUES ($1,gen_random_uuid(),gen_random_uuid(),'Test',$2,$3,'field',$4,
    'submit',now(),'https://example.test','Form','test') RETURNING id`, [candidate, question, answer, field]);
  return result.rows[0].id;
}
describe.skipIf(process.env.RECORDER_LOCAL_DB_TEST !== "1")("staff review on PostgreSQL", () => {
  beforeAll(async () => {
    db.pool = new Pool({ host: "127.0.0.1", port: 55439, user: process.env.USER, database: "postgres",
      options: `-c search_path=${schema}` });
    await db.pool.query(`CREATE SCHEMA ${schema};
      CREATE TABLE candidates(id uuid PRIMARY KEY);
      CREATE TABLE jobs(id uuid PRIMARY KEY);
      CREATE TABLE profiles(user_id uuid PRIMARY KEY,display_name text,is_active boolean);
      CREATE TABLE extension_api_keys(id uuid PRIMARY KEY);`);
    await db.pool.query("INSERT INTO candidates VALUES ($1),($2)", [candidate, other]);
    await db.pool.query("INSERT INTO profiles VALUES ($1,'Test reviewer',true)", [reviewer]);
    for (const file of ["136_candidate_application_facts", "148_candidate_submission_records",
      "184_submission_answer_reviews", "184_submission_answer_reviews"]) {
      await db.pool.query(await readFile(`sql/neon_fixes/${file}.sql`, "utf8"));
    }
  });
  afterAll(async () => {
    if (db.pool) {
      await db.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await db.pool.end();
    }
  });
  it("keeps both controls and the authenticated approver without duplicating the answer", async () => {
    const a = await add("Location", "text", "Dhaka");
    const b = await add("Location", "select-one", '[{"value":"dac","text":"Dhaka"}]');
    expect(await approveSubmissionAnswer(other, a, reviewer)).toBe("unavailable");
    expect(await Promise.all([a,b].map(id => approveSubmissionAnswer(candidate, id, reviewer)))).toEqual(["approved","approved"]);
    expect(await approveSubmissionAnswer(candidate, a, reviewer)).toBe("unavailable");
    expect(await rejectSubmissionAnswer(candidate, a)).toBeNull();
    const records = await listCandidateSubmissionRecords(candidate, "Location", 1, 25, "verified");
    expect(records?.total).toBe(2);
    for (const record of records!.records) {
      expect(record).toMatchObject({ approved_by_user_id: reviewer, approved_by_name: "Test reviewer" });
      expect(record.approved_at).toBeTruthy();
    }
    const facts = await listCandidateApplicationFacts(candidate, undefined, true);
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({ value: "Dhaka", reviewState: "approved", reviewedBy: reviewer });
    expect(facts[0].submissionReviews?.map(r => r.fieldType).sort()).toEqual(["select-one", "text"]);
    expect((await listCandidateApplicationFacts(candidate))[0].submissionReviews).toBeUndefined();
  });
  it("preserves distinct controls with differing values, blocks ambiguous reuse and protects a prior answer", async () => {
    for (const [field, value] of [["text","London, UK"],["select-one",'[{"value":"ldn","text":"London"}]']]) {
      expect(await approveSubmissionAnswer(candidate, await add("City", field, value), reviewer)).toBe("approved");
    }
    const facts = await listCandidateApplicationFacts(candidate);
    expect(resolveApplicationFacts(facts, candidate, "", {}).blocked).toContainEqual({ question:"City", reason:"conflict" });
    const duplicate = await add("City", "text", "Another city");
    expect(await approveSubmissionAnswer(candidate, duplicate, reviewer)).toBe("conflict");
    expect((await listCandidateSubmissionRecords(candidate, "City", 1, 25, "pending"))?.total).toBe(1);
  });
  it("hard-deletes only the requested pending record and never approves an empty selection", async () => {
    const id = await add("Country", "select-one", "[]");
    expect(await approveSubmissionAnswer(candidate, id, reviewer)).toBe("invalid");
    expect(await rejectSubmissionAnswer(other, id)).toBeNull();
    expect(await rejectSubmissionAnswer(candidate, id)).toEqual({ id });
    expect((await db.pool!.query("SELECT * FROM candidate_submission_records WHERE id=$1", [id])).rowCount).toBe(0);
    expect((await listCandidateApplicationFacts(candidate)).some(f => f.question === "Country")).toBe(false);
  });
  it("rolls back the answer if writing the approval fails", async () => {
    const id = await add("Availability", "text", "Monday");
    await db.pool!.query(`ALTER TABLE candidate_submission_records ADD CONSTRAINT simulate_failure
      CHECK (question <> 'Availability' OR approved_at IS NULL)`);
    await expect(approveSubmissionAnswer(candidate, id, reviewer)).rejects.toMatchObject({ code: "23514" });
    expect((await listCandidateSubmissionRecords(candidate, "Availability", 1, 25, "pending"))?.total).toBe(1);
    expect((await listCandidateApplicationFacts(candidate)).some(f => f.question === "Availability")).toBe(false);
  });
  it("cannot leave an orphan answer when a rejection races approval", async () => {
    const id = await add("Languages", "text", "Bengali");
    const [approval, removal] = await Promise.all([
      approveSubmissionAnswer(candidate, id, reviewer), rejectSubmissionAnswer(candidate, id),
    ]);
    expect(approval === "approved").toBe(!removal);
    expect((await listCandidateApplicationFacts(candidate)).some(f => f.question === "Languages")).toBe(!removal);
  });
});
