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
import { DismissalMigrationMissing, resetDismissalCheckForTests } from "@/server/services/submissionSchema";

const candidate = crypto.randomUUID(), tidy = crypto.randomUUID(), reviewer = crypto.randomUUID(), other = crypto.randomUUID();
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
    await db.pool.query("INSERT INTO candidates VALUES ($1),($2),($3)", [candidate, other, tidy]);
    await db.pool.query("INSERT INTO profiles VALUES ($1,'Test reviewer',true)", [reviewer]);
    for (const file of ["136_candidate_application_facts", "148_candidate_submission_records",
      "184_submission_answer_reviews", "184_submission_answer_reviews", "185_submission_record_dismissal", "185_submission_record_dismissal"]) {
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
    expect(await rejectSubmissionAnswer(candidate, a, reviewer)).toBeNull();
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
  it("hides only the requested pending record, keeps its row and never approves an empty selection", async () => {
    const id = await add("Country", "select-one", "[]");
    expect(await approveSubmissionAnswer(candidate, id, reviewer)).toBe("invalid");
    expect(await rejectSubmissionAnswer(other, id, reviewer)).toBeNull();
    expect(await rejectSubmissionAnswer(candidate, id, reviewer)).toEqual({ id });
    expect(await rejectSubmissionAnswer(candidate, id, reviewer)).toBeNull();
    const row = (await db.pool!.query("SELECT dismissed_at, dismissed_by FROM candidate_submission_records WHERE id=$1", [id])).rows[0];
    expect(row.dismissed_at).toBeTruthy();
    expect(row.dismissed_by).toBe(reviewer);
    expect(await approveSubmissionAnswer(candidate, id, reviewer)).toBe("unavailable");
    expect((await listCandidateSubmissionRecords(candidate, "Country", 1, 25, "all", "clean"))?.total).toBe(0);
    const raw = await listCandidateSubmissionRecords(candidate, "Country", 1, 25, "all", "all");
    expect(raw?.records.map(r => r.hidden_reason)).toEqual(["dismissed"]);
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
      approveSubmissionAnswer(candidate, id, reviewer), rejectSubmissionAnswer(candidate, id, reviewer),
    ]);
    expect(approval === "approved").toBe(!removal);
    expect((await listCandidateApplicationFacts(candidate)).some(f => f.question === "Languages")).toBe(!removal);
  });
  describe("duplicate and unused entry filtering", () => {
    const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + minutes * 60000).toISOString();
    async function event(o: { question: string; answer: string; type?: string; instance?: string; page?: string; title?: string;
      key?: string; minute: number; kind?: string }) {
      const result = await db.pool!.query(`INSERT INTO candidate_submission_records
        (candidate_id,event_id,instance_id,instance_name,question,answer,field_key,field_type,event_type,recorded_at,
         page_url,page_title,content_hash) VALUES ($1,gen_random_uuid(),$2,'Test',$3,$4,$5,$6,$7,$8,$9,$10,'test') RETURNING id`,
      [tidy, o.instance ?? "00000000-0000-4000-8000-000000000001", o.question, o.answer, o.key ?? o.question, o.type ?? "text",
        o.kind ?? "change", at(o.minute), o.page ?? "https://jobs.example/apply", o.title ?? "Apply"]);
      return result.rows[0].id as string;
    }
    const clean = async (q: string, status: "all" | "pending" | "verified" = "all") =>
      (await listCandidateSubmissionRecords(tidy, q, 1, 100, status, "clean"))!;
    const raw = async (q: string) => (await listCandidateSubmissionRecords(tidy, q, 1, 100, "all", "all"))!;

    it("keeps only the final value of repeated edits to one field and loses nothing", async () => {
      for (const [i, value] of ["J", "Jo", "John"].entries()) await event({ question: "Typing name", answer: value, minute: i, kind: "input" });
      const shown = await clean("Typing name");
      expect(shown.records.map(r => r.answer)).toEqual(["John"]);
      const all = await raw("Typing name");
      expect(all.total).toBe(3);
      expect(all.records.map(r => r.hidden_reason).sort()).toEqual([null, "superseded", "superseded"]);
    });

    it("collapses the same answer across applications but never merges different answers", async () => {
      const otherInstance = "00000000-0000-4000-8000-000000000002";
      await event({ question: "First  Name", answer: "John", minute: 100, page: "https://a.example/apply", title: "A" });
      await event({ question: "first name", answer: "John", minute: 200, page: "https://b.example/apply", title: "B", instance: otherInstance });
      await event({ question: "First Name", answer: "Johnny", minute: 300, page: "https://c.example/apply", title: "C" });
      expect((await clean("irst")).records.map(r => r.answer).sort()).toEqual(["John", "Johnny"]);
      const all = await raw("irst");
      expect(all.total).toBe(3);
      expect(all.records.filter(r => r.hidden_reason === "duplicate")).toHaveLength(1);
    });

    it("treats edits hours apart as separate sittings", async () => {
      await event({ question: "Notice period", answer: "2 weeks", minute: 1000, kind: "submit" });
      await event({ question: "Notice period", answer: "1 month", minute: 1000 + 7 * 60, kind: "submit" });
      expect((await clean("Notice period")).total).toBe(2);
    });

    it("hides unusable events but keeps real answers such as an unchecked checkbox", async () => {
      await event({ question: "Blank", answer: "  ", minute: 2000 });
      await event({ question: "Placeholder", answer: '[{"value":"","text":"Select..."}]', type: "select-one", minute: 2001 });
      await event({ question: "Radio group — Maybe", answer: '{"checked":false,"value":"m"}', type: "radio", minute: 2002 });
      await event({ question: "Real select", answer: '[{"value":"dac","text":"Dhaka"}]', type: "select-one", minute: 2003 });
      await event({ question: "Agree to terms", answer: '{"checked":false,"value":"on"}', type: "checkbox", minute: 2004 });
      expect((await clean("Blank")).total + (await clean("Placeholder")).total + (await clean("Radio group")).total).toBe(0);
      expect((await clean("Real select")).total).toBe(1);
      expect((await clean("Agree to terms")).total).toBe(1);
      expect((await raw("Placeholder")).records[0].hidden_reason).toBe("unused");
    });

    it("never hides a verified entry and hides pending duplicates of it", async () => {
      const first = await event({ question: "Visa status", answer: "Citizen", minute: 3000, page: "https://a.example/v", title: "V1" });
      await event({ question: "Visa status", answer: "Citizen", minute: 3100, page: "https://b.example/v", title: "V2" });
      expect(await approveSubmissionAnswer(tidy, first, reviewer)).toBe("approved");
      await event({ question: "Visa status", answer: "Citizen", minute: 3200, page: "https://c.example/v", title: "V3" });
      expect((await clean("Visa status")).records.map(r => r.approved_at !== null)).toEqual([true]);
      expect((await clean("Visa status", "pending")).total).toBe(0);
      expect((await clean("Visa status", "verified")).total).toBe(1);
      expect((await raw("Visa status")).total).toBe(3);
    });

    it("removes a duplicate group together, keeps every row and keeps earlier edits hidden", async () => {
      await event({ question: "Gender", answer: "F", minute: 4000, kind: "input", page: "https://a.example/g", title: "G1" });
      const a = await event({ question: "Gender", answer: "Female", minute: 4001, page: "https://a.example/g", title: "G1" });
      await event({ question: "Gender", answer: "Female", minute: 4100, page: "https://b.example/g", title: "G2" });
      expect(await rejectSubmissionAnswer(tidy, a, reviewer)).toEqual({ id: a });
      expect((await clean("Gender")).total).toBe(0);
      const all = await raw("Gender");
      expect(all.total).toBe(3);
      expect(all.records.map(r => r.hidden_reason).sort()).toEqual(["dismissed", "dismissed", "superseded"]);
    });

    it("never changes the stored events, whatever the view", async () => {
      const count = Number((await db.pool!.query("SELECT count(*) FROM candidate_submission_records WHERE candidate_id=$1", [tidy])).rows[0].count);
      expect((await raw("")).total).toBe(count);
      expect((await clean("")).total).toBeLessThan(count);
    });
  });
  describe("before migration 185 is applied", () => {
    it("keeps reviewing and filtering, and refuses removal without touching data", async () => {
      const id = await add("Pre-migration question", "text", "Kept");
      await db.pool!.query("ALTER TABLE candidate_submission_records DROP COLUMN dismissed_at, DROP COLUMN dismissed_by");
      resetDismissalCheckForTests();
      const listed = await listCandidateSubmissionRecords(candidate, "Pre-migration", 1, 25, "all", "clean");
      expect(listed?.records.map(r => [r.answer, r.dismissed_at, r.hidden_reason])).toEqual([["Kept", null, null]]);
      await expect(rejectSubmissionAnswer(candidate, id, reviewer)).rejects.toBeInstanceOf(DismissalMigrationMissing);
      expect(await approveSubmissionAnswer(candidate, id, reviewer)).toBe("approved");
      expect((await db.pool!.query("SELECT 1 FROM candidate_submission_records WHERE id=$1", [id])).rowCount).toBe(1);
    });
  });
});
