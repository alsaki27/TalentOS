import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  answerMuseQuestion, askMuseQuestion, autoSendToMuse, claimMuseTicket, listMuseQueue, moveMuseStage, releaseMuseTicket,
} from "@/server/services/museQueueService";
import { updateApplication } from "@/server/repositories/applicationsRepository";

type Statement = { text: string; values: unknown[] };
const db = vi.hoisted(() => ({ client: null as Client | null }));
vi.mock("@/server/db/neon", () => ({
  query: async (s: string, v: unknown[]) => (await db.client!.query(s, v)).rows,
  queryOne: async (s: string, v: unknown[]) => (await db.client!.query(s, v)).rows[0] ?? null,
  execute: async (s: string, v: unknown[]) => db.client!.query(s, v),
  sql: () => ({
    query: (text: string, values: unknown[]) => ({ text, values }),
    transaction: async (statements: Statement[]) => {
      const out = [];
      for (const s of statements) out.push((await db.client!.query(s.text, s.values)).rows);
      return out;
    },
  }),
}));

const url = process.env.AI_APPLY_TICKET_TEST_DB;
describe.skipIf(!url)("Muse and Grunter queues in PostgreSQL", () => {
  const schema = "muse_" + randomUUID().replaceAll("-", "");
  const staff = { userId: randomUUID(), name: "Akash" };
  const muse = { userId: randomUUID(), name: "Muse 2" };
  const q = async (text: string, values: unknown[] = []) => (await db.client!.query(text, values)).rows;
  const stageOf = async (id: string) => (await q("SELECT application_stage, ae_stage FROM applications WHERE id=$1", [id]))[0];

  async function ticket(candidate: string, options: { easy?: boolean; pdf?: boolean; stage?: string } = {}) {
    const id = randomUUID(), job = randomUUID(), resume = randomUUID(), workflow = randomUUID(), exportId = randomUUID();
    const link = `https://www.linkedin.com/jobs/view/${Math.floor(Math.random() * 1e9) + 1e9}/`;
    const stage = options.stage ?? "ready_for_application";
    await q("INSERT INTO jobs(id,company,title,apply_url,is_active) VALUES($1,'Acme','Engineer',$2,true)", [job, link]);
    await q(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,tailored_resume_version_id,ai_workflow_id)
      VALUES($1,$2,$3,$4,$4,'in_progress',$5,$6)`, [id, candidate, job, stage, resume, workflow]);
    await q(`INSERT INTO application_resume_versions(id,candidate_id,application_id,job_id,workflow_id,status,release_receipt)
      VALUES($1,$2,$3,$4,$5,'approved',$6)`,
    [resume, candidate, id, job, workflow, options.pdf === false ? {} : { exportId, pdfHash: "c".repeat(64) }]);
    await q(`INSERT INTO application_resume_exports(id,application_id,resume_version_id,status,export_type,content_sha256,file_size_bytes,storage_provider,file_path)
      VALUES($1,$2,$3,'created','pdf',repeat('c',64),60,'approved_pdf_staging','a.pdf')`, [exportId, id, resume]);
    if (options.easy) {
      await q(`INSERT INTO job_easy_apply_checks(job_id,posting_key,mode) SELECT id, job_easy_apply_posting_key(apply_url), 'native' FROM jobs WHERE id=$1`, [job]);
    }
    return id;
  }
  const candidate = async (name: string) => {
    const id = randomUUID();
    await q("INSERT INTO candidates(id,name,status) VALUES($1,$2,'active')", [id, name]);
    return id;
  };

  beforeAll(async () => {
    if (!url || new URL(url).hostname !== "127.0.0.1") throw new Error("Use a disposable loopback PostgreSQL database");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("EASY_APPLY_TAGS_ENABLED", "true");
    db.client = new Client({ connectionString: url }); await db.client.connect();
    await db.client.query(`CREATE SCHEMA ${schema}; SET search_path=${schema},public;
      CREATE TABLE profiles(user_id uuid PRIMARY KEY,display_name text,role text,role_variant text,is_active boolean DEFAULT true);
      CREATE TABLE candidates(id uuid PRIMARY KEY,status text,pipeline_stage text,name text,candidate_number bigint);
      CREATE TABLE jobs(id uuid PRIMARY KEY,company text,title text,description_text text,apply_url text,source_url text,is_active boolean,posted_at date,job_number bigint,updated_at timestamptz DEFAULT now());
      CREATE TABLE applications(id uuid PRIMARY KEY,candidate_id uuid,job_id uuid,application_stage text,ae_stage text,status text,
        applied_at timestamptz,completed_at timestamptz,ae_applied_at timestamptz,ae_applied_by_user_id uuid,ae_applied_by_name text,
        application_stage_changed_at timestamptz,application_stage_changed_by_user_id uuid,application_stage_changed_by_name text,
        ae_stage_updated_at timestamptz,ae_stage_updated_by_user_id uuid,ae_stage_updated_by_name text,
        review_status text,source_type text,app_number bigint,ai_workflow_id uuid,tailored_resume_version_id uuid,proof_url text,
        created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
      CREATE TABLE application_stage_history(application_id uuid,from_stage text,to_stage text,changed_by_user_id uuid,changed_by_name text,
        reason text,source text,changed_at timestamptz DEFAULT clock_timestamp());
      CREATE TABLE application_ai_workflows(id uuid PRIMARY KEY,config_snapshot jsonb);
      CREATE TABLE application_resume_versions(id uuid PRIMARY KEY,candidate_id uuid,application_id uuid,job_id uuid,workflow_id uuid,status text,
        release_receipt jsonb,content jsonb,formatting jsonb,generated_text text);
      CREATE TABLE application_resume_exports(id uuid PRIMARY KEY,application_id uuid,resume_version_id uuid,status text,export_type text,
        content_sha256 text,file_size_bytes int,storage_provider text,storage_url text,file_path text,pdf_archive_state text);
      CREATE TABLE browser_worker_submission_attempts(application_id uuid,status text,expires_at timestamptz);
      CREATE TABLE browser_worker_queue_handoffs(application_id uuid PRIMARY KEY,requested_by uuid,reason text,created_at timestamptz DEFAULT now());
      CREATE TABLE browser_worker_queue_jobs(application_id uuid,queue_lane text,status text,lease_expires_at timestamptz,id uuid DEFAULT gen_random_uuid(),
        completed_at timestamptz,result jsonb,result_hash text);`);
    for (const file of ["159_job_easy_apply_checks", "160_easy_apply_original_posting_age"]) {
      await db.client.query((await readFile(`sql/neon_fixes/${file}.sql`, "utf8")).replaceAll("public.job_easy_apply_checks", `${schema}.job_easy_apply_checks`));
    }
    for (const file of ["224_muse_apply_queue", "225_muse_claims"]) {
      const migration = await readFile(`sql/neon_fixes/${file}.sql`, "utf8");
      await db.client.query(migration);
      await db.client.query(migration); // safe to rerun
    }
  });
  afterAll(async () => {
    await db.client?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await db.client?.end(); vi.unstubAllEnvs();
  });

  it("runs the whole flow: review finishes, claim, ask, answer, get stuck, retry, apply", async () => {
    const person = await candidate("Flow");
    const id = await ticket(person);
    let recorded = 0;
    expect(await autoSendToMuse(id, staff, async () => { recorded++; })).toBe(true);
    expect(recorded).toBe(1);
    expect(await stageOf(id)).toEqual({ application_stage: "ready_for_muse", ae_stage: "ready_for_muse" });

    await expect(askMuseQuestion(id, "Too early", muse)).rejects.toThrow("Claim this ticket first");
    await claimMuseTicket(id, 2, muse);
    await claimMuseTicket(id, 2, muse); // claiming your own ticket again is fine
    await expect(claimMuseTicket(id, 1, staff)).rejects.toThrow("Muse 2 already claimed");
    await expect(moveMuseStage(id, "grunter_apply", { ...staff }, "mine")).rejects.toThrow("Muse 2 has claimed");
    await expect(askMuseQuestion(id, "Other worker", { ...muse, name: "MUSE1" })).rejects.toThrow("Muse 2 has claimed");

    await askMuseQuestion(id, "How many years of AutoCAD?", muse);
    let [row] = (await listMuseQueue("ready_for_muse", "Akash")).tickets;
    expect(row).toMatchObject({ claimedBy: 2, candidateName: "Flow", hasProof: false });
    expect(row.resumeExportId).toBeTruthy();
    await expect(answerMuseQuestion(row.questions[0].id, "guess", muse)).rejects.toThrow("staff member");
    await answerMuseQuestion(row.questions[0].id, "Four", staff);
    [row] = (await listMuseQueue("ready_for_muse", "Muse 2")).tickets;
    expect(row.questions[0]).toMatchObject({ answer: "Four", answeredBy: "Akash" });

    await expect(moveMuseStage(id, "grunter_apply", muse)).rejects.toThrow("why Muse is stuck");
    await moveMuseStage(id, "grunter_apply", muse, "CAPTCHA");
    expect((await listMuseQueue("grunter_apply", "Akash")).tickets).toMatchObject([{ id, stuckReason: "CAPTCHA", claimedBy: null }]);
    await moveMuseStage(id, "ready_for_muse", staff);
    await moveMuseStage(id, "grunter_apply", staff); // the Application Queue dropdown sends no reason
    expect((await listMuseQueue("grunter_apply", "Akash")).tickets).toMatchObject([{ id, stuckReason: "Moved by Akash." }]);
    await moveMuseStage(id, "ready_for_muse", staff);
    // Sent twice, counted once, and shown where it is now.
    await q("INSERT INTO application_stage_history(application_id,from_stage,to_stage) VALUES($1,'ready_for_muse','grunter_apply'),($1,'ready_for_muse','grunter_apply')", [id]);
    const sent = (await listMuseQueue("grunter_apply", "Akash", new Date(Date.now() - 3600_000))).fromMuse!;
    expect(sent.filter(row => row.now === "back_with_muse")).toMatchObject([{ today: true }]);
    await claimMuseTicket(id, 3, staff);
    await releaseMuseTicket(id);
    await claimMuseTicket(id, 1, staff);

    // A stopped AI run must not stop Muse's finished application from being recorded.
    await q("INSERT INTO browser_worker_queue_jobs(application_id,queue_lane,status,lease_expires_at) VALUES($1,'ai_apply','parked',null)", [id]);
    await updateApplication(id, { ae_stage: "applied", application_stage: "applied", status: "applied", applied_at: new Date().toISOString() },
      { stage: "ready_for_muse", reviewStatus: null });
    expect(await stageOf(id)).toEqual({ application_stage: "applied", ae_stage: "applied" });
    expect((await listMuseQueue("ready_for_muse", "Akash")).tickets).toEqual([]);
    const museToday = await listMuseQueue("ready_for_muse", "Akash", new Date(Date.now() - 3600_000));
    expect(museToday.appliedToday.length + museToday.sentToGrunterToday.length).toBeGreaterThan(0);
  });

  it("gives a ticket to only one of two workers claiming at once", async () => {
    const id = await ticket(await candidate("Race"), { stage: "ready_for_application" });
    await moveMuseStage(id, "ready_for_muse", staff);
    const results = await Promise.allSettled([claimMuseTicket(id, 1, staff), claimMuseTicket(id, 3, staff)]);
    expect(results.map(result => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    await moveMuseStage(id, "ready_for_application", { ...staff, name: "Muse " + (await q("SELECT muse_number FROM muse_claims WHERE application_id=$1", [id]))[0].muse_number });
  });

  it("keeps Easy Apply, very large companies and duplicates out of Muse", async () => {
    const person = await candidate("Easy");
    const easy = await ticket(person, { easy: true });
    expect(await autoSendToMuse(easy, staff, async () => {})).toBe(false);
    await expect(moveMuseStage(easy, "ready_for_muse", staff)).rejects.toThrow("Easy Apply");
    const aeQueue = (await listMuseQueue("grunter_apply", "Akash")).tickets;
    // Every reviewed ticket that is not with Muse is in the AE queue, with why it is there.
    expect(aeQueue.find(row => row.id === easy)).toMatchObject({ easyApply: true, stage: "ready_for_application" });

    const big = await ticket(person);
    await q("UPDATE jobs SET company='Amazon' WHERE id=(SELECT job_id FROM applications WHERE id=$1)", [big]);
    expect(await autoSendToMuse(big, staff, async () => {})).toBe(false);

    const twin = await candidate("Twin");
    const first = await ticket(twin);
    expect(await autoSendToMuse(first, staff, async () => {})).toBe(true);
    expect(await autoSendToMuse(await ticket(twin), staff, async () => {})).toBe(false);
    // Same title and company, but the two postings read differently: another opening.
    const other = await ticket(twin);
    const describe = (id: string, text: string) =>
      q("UPDATE jobs SET description_text=$2 WHERE id=(SELECT job_id FROM applications WHERE id=$1)", [id, text]);
    await describe(first, "Build pumps in Ohio");
    await describe(other, "Build pumps in Texas");
    expect(await autoSendToMuse(other, staff, async () => {})).toBe(true);
    const copy = await ticket(twin);
    await describe(copy, "build pumps\n in  ohio");
    expect(await autoSendToMuse(copy, staff, async () => {})).toBe(false);
  });

  it("never takes a paused or dropped candidate's ticket", async () => {
    const person = await candidate("Paused");
    const queued = await ticket(person);
    await moveMuseStage(queued, "ready_for_muse", staff);
    for (const stage of ["paused", "dropped"]) {
      await q("UPDATE candidates SET pipeline_stage=$2 WHERE id=$1", [person, stage]);
      expect(await autoSendToMuse(await ticket(person), staff, async () => {})).toBe(false);
      await expect(claimMuseTicket(queued, 1, staff)).rejects.toThrow("cannot be claimed");
      expect((await listMuseQueue("ready_for_muse", "Akash")).tickets.map(row => row.id)).not.toContain(queued);
    }
  });

  it("refuses tickets that are unapproved, not ready, or held by a worker", async () => {
    const person = await candidate("Guard");
    await expect(moveMuseStage(await ticket(person, { pdf: false }), "ready_for_muse", staff)).rejects.toThrow("no approved");
    await expect(moveMuseStage(await ticket(person, { stage: "ready_for_review" }), "ready_for_muse", staff)).rejects.toThrow("Ready for AE Application first");
    const held = await ticket(person);
    await q("INSERT INTO browser_worker_queue_jobs(application_id,queue_lane,status,lease_expires_at) VALUES($1,'ai_apply','leased',now()+interval '5 minutes')", [held]);
    await expect(moveMuseStage(held, "ready_for_muse", staff)).rejects.toThrow("AI Apply is working");
    const unconfirmed = await ticket(person);
    await q("INSERT INTO browser_worker_submission_attempts VALUES($1,'submission_unknown')", [unconfirmed]);
    await expect(moveMuseStage(unconfirmed, "ready_for_muse", staff)).rejects.toThrow("not confirmed");
    expect((await q("SELECT count(*)::int AS n FROM application_stage_history WHERE application_id=ANY($1::uuid[])", [[held, unconfirmed]]))[0].n).toBe(0);
  });
});
