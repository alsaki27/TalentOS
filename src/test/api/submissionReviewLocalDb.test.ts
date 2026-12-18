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
import { approveSubmissionAnswer, listCandidateApplicationFacts, type SubmissionApproval } from "@/server/services/candidateApplicationFactsService";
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
const approved = (result: SubmissionApproval) => result === "approved";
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
  const facts = async (c: string, question: string) =>
    (await listCandidateApplicationFacts(c)).filter(f => f.question.toLowerCase() === question.toLowerCase());
  const revisions = async (c: string, question: string) =>
    Number((await db.pool!.query("SELECT count(*) FROM candidate_application_facts WHERE candidate_id=$1 AND question ILIKE $2", [c, question])).rows[0].count);

  it("links a second control with the same value to the existing answer once the reviewer decides", async () => {
    const a = await add("Location", "text", "Dhaka");
    const b = await add("Location", "select-one", '[{"value":"dac","text":"Dhaka"}]');
    expect(await approveSubmissionAnswer(other, a, reviewer)).toBe("unavailable");
    expect(await approveSubmissionAnswer(candidate, a, reviewer)).toBe("approved");
    expect(await approveSubmissionAnswer(candidate, a, reviewer)).toBe("unavailable");
    expect(await rejectSubmissionAnswer(candidate, a, reviewer)).toBeNull();
    // The library already holds this exact value: nothing is written until a choice is made.
    expect(await approveSubmissionAnswer(candidate, b, reviewer)).toMatchObject({
      result: "exists", identical: true, incoming: "Dhaka", existing: [{ value: "Dhaka", state: "approved" }] });
    expect((await listCandidateSubmissionRecords(candidate, "Location", 1, 25, "pending"))?.total).toBe(1);
    expect(await approveSubmissionAnswer(candidate, b, reviewer, "keep_previous")).toBe("approved");
    const records = await listCandidateSubmissionRecords(candidate, "Location", 1, 25, "verified");
    expect(records?.total).toBe(2);
    for (const record of records!.records) {
      expect(record).toMatchObject({ approved_by_user_id: reviewer, approved_by_name: "Test reviewer" });
      expect(record.approved_at).toBeTruthy();
    }
    const all = await listCandidateApplicationFacts(candidate, undefined, true);
    expect(all.filter(f => f.question === "Location")).toHaveLength(1);
    const fact = all.find(f => f.question === "Location")!;
    expect(fact).toMatchObject({ value: "Dhaka", reviewState: "approved", reviewedBy: reviewer, revision: 1 });
    expect(fact.submissionReviews?.map(r => r.fieldType).sort()).toEqual(["select-one", "text"]);
    expect((await listCandidateApplicationFacts(candidate)).find(f => f.question === "Location")?.submissionReviews).toBeUndefined();
  });

  it("overlap replaces the existing answer with a new revision and keeps the old one in history", async () => {
    await approveSubmissionAnswer(candidate, await add("Notice period", "text", "2 weeks"), reviewer);
    const next = await add("Notice period", "text", "1 month");
    expect(await approveSubmissionAnswer(candidate, next, reviewer)).toMatchObject({
      result: "exists", identical: false, incoming: "1 month", existing: [{ value: "2 weeks", state: "approved" }] });
    expect(await approveSubmissionAnswer(candidate, next, reviewer, "overlap")).toBe("approved");
    const [fact] = await facts(candidate, "Notice period");
    expect(fact).toMatchObject({ value: "1 month", revision: 2, reviewState: "approved", reviewedBy: reviewer, sourceRef: `submission-record:${next}` });
    expect(await revisions(candidate, "Notice period")).toBe(2);
    expect(resolveApplicationFacts(await listCandidateApplicationFacts(candidate), candidate, "", {}, ["Notice period"]).answers)
      .toEqual({ "Notice period": "1 month" });
  });

  it("keep both saves a second answer; the resolver then blocks automatic use as ambiguous", async () => {
    await approveSubmissionAnswer(candidate, await add("City", "text", "London, UK"), reviewer);
    const select = await add("City", "select-one", '[{"value":"ldn","text":"London"}]');
    expect((await approveSubmissionAnswer(candidate, select, reviewer) as { result: string }).result).toBe("exists");
    expect(await approveSubmissionAnswer(candidate, select, reviewer, "keep_both")).toBe("approved");
    const all = await facts(candidate, "City");
    expect(all.map(f => f.value).sort()).toEqual(["London", "London, UK"]);
    expect(resolveApplicationFacts(await listCandidateApplicationFacts(candidate), candidate, "", {}).blocked)
      .toContainEqual({ question: "City", reason: "conflict" });
  });

  it("keep previous leaves the library alone and removes the entry without deleting it", async () => {
    await approveSubmissionAnswer(candidate, await add("Visa status", "text", "Citizen"), reviewer);
    const other1 = await add("Visa status", "text", "Student");
    expect(await approveSubmissionAnswer(candidate, other1, reviewer, "keep_previous")).toBe("kept");
    expect((await facts(candidate, "Visa status")).map(f => [f.value, f.revision])).toEqual([["Citizen", 1]]);
    expect((await listCandidateSubmissionRecords(candidate, "Visa status", 1, 25, "pending"))?.total).toBe(0);
    const row = (await db.pool!.query("SELECT dismissed_by FROM candidate_submission_records WHERE id=$1", [other1])).rows[0];
    expect(row.dismissed_by).toBe(reviewer);
  });

  it("overlap with several existing answers keeps one current answer and revokes the rest", async () => {
    const first = await add("Languages", "text", "Bengali");
    await approveSubmissionAnswer(candidate, first, reviewer);
    await approveSubmissionAnswer(candidate, await add("Languages", "select-one", '[{"value":"en","text":"English"}]'), reviewer, "keep_both");
    expect(await facts(candidate, "Languages")).toHaveLength(2);
    const winner = await add("Languages", "text", "Bengali and English");
    expect(await approveSubmissionAnswer(candidate, winner, reviewer, "overlap")).toBe("approved");
    const states = (await listCandidateApplicationFacts(candidate)).filter(f => f.question === "Languages").map(f => [f.value, f.reviewState]);
    expect(states.filter(([, state]) => state !== "revoked")).toEqual([["Bengali and English", "approved"]]);
    expect(states).toHaveLength(2);
  });

  it("a stale decision never writes: no answer to keep, or the record changed", async () => {
    const id = await add("Relocation", "text", "Yes");
    expect(await approveSubmissionAnswer(candidate, id, reviewer, "keep_previous")).toBe("conflict");
    expect((await facts(candidate, "Relocation"))).toHaveLength(0);
    expect(await approveSubmissionAnswer(candidate, id, reviewer, "overlap")).toBe("approved");
    expect(await approveSubmissionAnswer(candidate, id, reviewer, "overlap")).toBe("unavailable");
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
    expect((await listCandidateSubmissionRecords(candidate, "Country", 1, 25, "all"))?.total).toBe(0);
    expect((await listCandidateApplicationFacts(candidate)).some(f => f.question === "Country")).toBe(false);
  });

  it("rolls back the answer if writing the approval fails", async () => {
    const id = await add("Availability", "text", "Monday");
    await db.pool!.query(`ALTER TABLE candidate_submission_records ADD CONSTRAINT simulate_failure
      CHECK (question <> 'Availability' OR approved_at IS NULL)`);
    await expect(approveSubmissionAnswer(candidate, id, reviewer)).rejects.toMatchObject({ code: "23514" });
    expect((await listCandidateSubmissionRecords(candidate, "Availability", 1, 25, "pending"))?.total).toBe(1);
    expect((await listCandidateApplicationFacts(candidate)).some(f => f.question === "Availability")).toBe(false);
    await db.pool!.query("ALTER TABLE candidate_submission_records DROP CONSTRAINT simulate_failure");
  });

  it("cannot leave an orphan answer when a removal races approval", async () => {
    const id = await add("Hobbies", "text", "Chess");
    const [approval, removal] = await Promise.all([
      approveSubmissionAnswer(candidate, id, reviewer), rejectSubmissionAnswer(candidate, id, reviewer),
    ]);
    expect(approved(approval)).toBe(!removal);
    expect((await listCandidateApplicationFacts(candidate)).some(f => f.question === "Hobbies")).toBe(!removal);
  });

  it("lets only one of two simultaneous first answers through", async () => {
    const [x, y] = [await add("Shift", "text", "Day"), await add("Shift", "select-one", '[{"value":"n","text":"Night"}]')];
    const results = await Promise.all([approveSubmissionAnswer(candidate, x, reviewer), approveSubmissionAnswer(candidate, y, reviewer)]);
    expect(results.filter(approved)).toHaveLength(1);
    expect(await facts(candidate, "Shift")).toHaveLength(1);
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
    const shown = async (q: string, status: "all" | "pending" | "verified" = "all") =>
      (await listCandidateSubmissionRecords(tidy, q, 1, 100, status))!;
    const stored = async (q: string) => Number((await db.pool!.query(
      "SELECT count(*) FROM candidate_submission_records WHERE candidate_id=$1 AND question ILIKE $2", [tidy, `%${q}%`])).rows[0].count);

    it("keeps only the final value of repeated edits to one field and loses nothing", async () => {
      for (const [i, value] of ["J", "Jo", "John"].entries()) await event({ question: "Typing name", answer: value, minute: i, kind: "input" });
      expect((await shown("Typing name")).records.map(r => r.answer)).toEqual(["John"]);
      expect(await stored("Typing name")).toBe(3);
    });

    it("collapses the same answer across applications but never merges different answers", async () => {
      const otherInstance = "00000000-0000-4000-8000-000000000002";
      await event({ question: "First  Name", answer: "John", minute: 100, page: "https://a.example/apply", title: "A" });
      await event({ question: "first name", answer: "John", minute: 200, page: "https://b.example/apply", title: "B", instance: otherInstance });
      await event({ question: "First Name", answer: "Johnny", minute: 300, page: "https://c.example/apply", title: "C" });
      expect((await shown("irst")).records.map(r => r.answer).sort()).toEqual(["John", "Johnny"]);
      expect(await stored("irst")).toBe(3);
    });

    it("treats edits hours apart as separate sittings", async () => {
      await event({ question: "Salary", answer: "50k", minute: 1000, kind: "submit" });
      await event({ question: "Salary", answer: "60k", minute: 1000 + 7 * 60, kind: "submit" });
      expect((await shown("Salary")).total).toBe(2);
    });

    it("hides unusable events but keeps real answers such as an unchecked checkbox", async () => {
      await event({ question: "Blank", answer: "  ", minute: 2000 });
      await event({ question: "Placeholder", answer: '[{"value":"","text":"Select..."}]', type: "select-one", minute: 2001 });
      await event({ question: "Radio group — Maybe", answer: '{"checked":false,"value":"m"}', type: "radio", minute: 2002 });
      await event({ question: "Real select", answer: '[{"value":"dac","text":"Dhaka"}]', type: "select-one", minute: 2003 });
      await event({ question: "Agree to terms", answer: '{"checked":false,"value":"on"}', type: "checkbox", minute: 2004 });
      expect((await shown("Blank")).total + (await shown("Placeholder")).total + (await shown("Radio group")).total).toBe(0);
      expect((await shown("Real select")).total).toBe(1);
      expect((await shown("Agree to terms")).total).toBe(1);
    });

    it("never hides a verified entry and hides pending duplicates of it", async () => {
      const first = await event({ question: "Sponsorship", answer: "No", minute: 3000, page: "https://a.example/v", title: "V1" });
      await event({ question: "Sponsorship", answer: "No", minute: 3100, page: "https://b.example/v", title: "V2" });
      expect(await approveSubmissionAnswer(tidy, first, reviewer)).toBe("approved");
      await event({ question: "Sponsorship", answer: "No", minute: 3200, page: "https://c.example/v", title: "V3" });
      expect((await shown("Sponsorship")).records.map(r => r.approved_at !== null)).toEqual([true]);
      expect((await shown("Sponsorship", "pending")).total).toBe(0);
      expect((await shown("Sponsorship", "verified")).total).toBe(1);
      expect(await stored("Sponsorship")).toBe(3);
    });

    it("removes a duplicate group together, keeps every row and keeps earlier edits hidden", async () => {
      await event({ question: "Gender", answer: "F", minute: 4000, kind: "input", page: "https://a.example/g", title: "G1" });
      const a = await event({ question: "Gender", answer: "Female", minute: 4001, page: "https://a.example/g", title: "G1" });
      await event({ question: "Gender", answer: "Female", minute: 4100, page: "https://b.example/g", title: "G2" });
      expect(await rejectSubmissionAnswer(tidy, a, reviewer)).toEqual({ id: a });
      expect((await shown("Gender")).total).toBe(0);
      expect(await stored("Gender")).toBe(3);
    });

    it("lists pending entries first and verified ones last, newest first within each", async () => {
      const done = await event({ question: "Order A", answer: "1", minute: 5000 });
      await event({ question: "Order B", answer: "2", minute: 5001 });
      await event({ question: "Order C", answer: "3", minute: 5002 });
      expect(await approveSubmissionAnswer(tidy, done, reviewer)).toBe("approved");
      const rows = (await shown("Order ")).records;
      expect(rows.map(r => [r.question, r.approved_at !== null])).toEqual([["Order C", false], ["Order B", false], ["Order A", true]]);
    });
  });

  // Last on purpose: it drops the migration 185 columns to simulate the deploy-before-migration window.
  describe("before migration 185 is applied", () => {
    it("keeps reviewing and filtering, and refuses removal without touching data", async () => {
      const id = await add("Pre-migration question", "text", "Kept");
      await db.pool!.query("ALTER TABLE candidate_submission_records DROP COLUMN dismissed_at, DROP COLUMN dismissed_by");
      resetDismissalCheckForTests();
      const listed = await listCandidateSubmissionRecords(candidate, "Pre-migration", 1, 25, "all");
      expect(listed?.records.map(r => r.answer)).toEqual(["Kept"]);
      await expect(rejectSubmissionAnswer(candidate, id, reviewer)).rejects.toBeInstanceOf(DismissalMigrationMissing);
      expect(await approveSubmissionAnswer(candidate, id, reviewer)).toBe("approved");
      const next = await add("Pre-migration question", "text", "Changed");
      await expect(approveSubmissionAnswer(candidate, next, reviewer, "keep_previous")).rejects.toBeInstanceOf(DismissalMigrationMissing);
      expect(await approveSubmissionAnswer(candidate, next, reviewer, "overlap")).toBe("approved");
      expect((await facts(candidate, "Pre-migration question")).map(f => f.value)).toEqual(["Changed"]);
      expect((await db.pool!.query("SELECT 1 FROM candidate_submission_records WHERE candidate_id=$1 AND question='Pre-migration question'", [candidate])).rowCount).toBe(2);
    });
  });
});
