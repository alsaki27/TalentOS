import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// No server database import or network connection. Use a fresh in-memory
// PostgreSQL instance per case, including the optional legacy schema.
const localPostgres = process.env.AI_APPLY_PGLITE_PATH;
const migration = readFileSync("sql/neon_fixes/198_candidate_portal_questions.sql", "utf8");
interface Db {
  exec(sql: string): Promise<unknown>;
  query<T>(sql: string, params?: unknown[]): Promise<{rows: T[]}>;
  close(): Promise<void>;
}
interface Observation {
  id: string; candidate_id: string; application_id: string; job_id: string;
  job_title: string | null; request_id: string; question: string;
  detected_at: Date; ordinal: number; source: string;
  choice_report: {question: string; choices: string[]; ambiguousChoices?: string[]} | null;
  is_answered: boolean;
}
const schema = [
  "CREATE TABLE candidates(id uuid PRIMARY KEY)",
  "CREATE TABLE jobs(id uuid PRIMARY KEY,title text)",
  "CREATE TABLE applications(id uuid PRIMARY KEY, candidate_id uuid REFERENCES candidates(id) ON DELETE CASCADE, job_id uuid REFERENCES jobs(id) ON DELETE CASCADE)",
  "CREATE TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY,candidate_id uuid REFERENCES candidates(id) ON DELETE CASCADE," +
    "application_id uuid REFERENCES applications(id) ON DELETE CASCADE,job_id uuid REFERENCES jobs(id) ON DELETE CASCADE," +
    "status text, result jsonb,completed_at timestamptz)",
].join(";\n");
const legacy = [
  "CREATE TABLE browser_worker_prepare_enrollments(id uuid PRIMARY KEY,candidate_id uuid REFERENCES candidates(id) ON DELETE CASCADE," +
    "application_id uuid REFERENCES applications(id) ON DELETE CASCADE,job_id uuid REFERENCES jobs(id) ON DELETE CASCADE)",
  "CREATE TABLE browser_worker_prepare_runs(id uuid PRIMARY KEY,enrollment_id uuid REFERENCES browser_worker_prepare_enrollments(id) ON DELETE CASCADE,status text,result jsonb,completed_at timestamptz)",
].join(";\n");
const detected = "2026-12-17T12:30:01.000Z";
const missing = (questions: unknown, choices?: unknown) => ({
  status: "needs_human",reason: "missing_required_answers",missingQuestions: questions,missingQuestionChoices: choices,
});
const review = (fields: unknown) => ({
  status: "prepared",reason: "final_review_ready",manualReview: true,reviewSnapshot: fields,
});

describe.skipIf(!localPostgres)("candidate-owned portal question archive (migration 198)", () => {
  let db: Db;
  const fixture = async (title = "Test designer") => {
    const candidate = randomUUID(), application = randomUUID(), job = randomUUID();
    await db.query("INSERT INTO candidates VALUES ($1)",[candidate]);
    await db.query("INSERT INTO jobs VALUES ($1,$2)",[job,title]);
    await db.query("INSERT INTO applications VALUES ($1,$2,$3)",[application,candidate,job]);
    return {candidate,application,job};
  };
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  let person: Fixture;
  const archive = async (who = person) => (await db.query<Observation>(
    "SELECT * FROM candidate_portal_questions WHERE candidate_id=$1 ORDER BY source,request_id,ordinal",[who.candidate])).rows;
  const report = async (body: Record<string, unknown>, who = person, state = body.status) => {
    const id = randomUUID();
    await db.query("INSERT INTO browser_worker_queue_jobs VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7)",
      [id,who.candidate,who.application,who.job,state,JSON.stringify(body),detected]);
    return id;
  };
  beforeEach(async () => {
    const { PGlite } = createRequire(import.meta.url)(localPostgres!);
    db = new PGlite();
    await db.exec(schema);
    person = await fixture();
  }, 30_000);
  afterEach(async () => {await db?.close();});

  it("backfills missing prompts and manual Review labels once without copying answers or extra keys", async () => {
    const question = "Can you work in the US?";
    const choices = {question,choices:["Yes","No"],ambiguousChoices:["No"]};
    const first = await report(missing(["  Postal  code ", question],[{...choices,displayedValue:"private-1"}]));
    const next = await report(review([
      {label:"Current city",displayedValue:"private-2"},{label:"Email",displayedValue:"  \n "},
      {label:"Current company",displayedValue:"No"},{label:"Other",displayedValue:null},
    ]));
    await db.exec(migration);
    const rows = await archive();
    expect(rows).toHaveLength(6);
    expect(rows[0]).toMatchObject({candidate_id:person.candidate,application_id:person.application,job_id:person.job,
      job_title:"Test designer",request_id:first,source:"queue_missing",question:"Postal code",ordinal:1,choice_report:null,is_answered:false});
    expect(new Date(rows[0].detected_at).toISOString()).toBe(detected);
    expect(rows[1]).toMatchObject({request_id:first,question,ordinal:2,choice_report:choices,is_answered:false});
    expect(rows.slice(2).map(r=>[r.request_id,r.source,r.question,r.is_answered])).toEqual([
      [next,"queue_review","Current city",true],[next,"queue_review","Email",false],
      [next,"queue_review","Current company",true],[next,"queue_review","Other",false],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/private-|displayedValue/);
    await db.exec(migration);
    await db.exec("UPDATE browser_worker_queue_jobs SET result=result");
    expect(await archive()).toEqual(rows);
  });

  it("retains both attempts through resets, replacement, job changes and deletion, then follows candidate deletion", async () => {
    await db.exec(migration);
    const first = await report(missing(["Shift?"]));
    const next = randomUUID();
    await db.query("INSERT INTO browser_worker_queue_jobs VALUES ($1,$2,$3,$4,'leased',NULL,NULL)",
      [next,person.candidate,person.application,person.job]);
    expect(await archive()).toHaveLength(1);
    await db.query("UPDATE browser_worker_queue_jobs SET status='prepared',result=$2::jsonb,completed_at=now() WHERE id=$1",
      [next,JSON.stringify(review([{label:"Shift?",displayedValue:"private choice"}]))]);
    const before = await archive();
    expect(before.map(r=>r.request_id)).toEqual([first,next]);
    await db.exec("UPDATE jobs SET title='Changed title'; DELETE FROM applications; DELETE FROM jobs;");
    expect(await archive()).toEqual(before);
    expect((await db.query("SELECT id FROM browser_worker_queue_jobs")).rows).toEqual([]);
    await db.exec(migration);
    expect(await archive()).toEqual(before);
    await db.exec("DELETE FROM candidates");
    expect(await archive()).toEqual([]);
  });

  it("isolates identical labels, duplicate ordinals and deleted runs by candidate", async () => {
    await db.exec(migration);
    const other = await fixture("Other employer");
    await report(missing(["Shift?","Shift?"]));
    const id = await report(missing(["Shift?"]),other);
    await db.exec("DELETE FROM browser_worker_queue_jobs");
    expect((await archive()).map(r=>r.ordinal)).toEqual([1,2]);
    const rows = await archive(other);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({request_id:id,candidate_id:other.candidate,job_title:"Other employer",ordinal:1});
    await db.query("DELETE FROM candidates WHERE id=$1",[person.candidate]);
    expect(await archive(other)).toEqual(rows);
  });

  it("uses a trusted outer status for older results and drops conflicting status, never the ordinary question labels",async()=>{
    await report({reason:"missing_required_answers",missingQuestions:["Age","Date of birth","Driver's license number"]},person,"needs_human");
    await report(missing(["Conflicting status"]),person,"prepared");
    await report({reason:"missing_required_answers",status:null,missingQuestions:["Invalid"]},person,"needs_human");
    await report(review([{label:"  Date of birth  ",displayedValue:"1999-10-16"}]));
    await db.exec(migration);
    const rows=await archive();
    expect(rows.map(r=>r.question)).toEqual(["Age","Date of birth","Driver's license number","Date of birth"]);
    expect(rows.map(r=>r.is_answered)).toEqual([false,false,false,true]);
    expect(JSON.stringify(rows)).not.toContain("1999-10-16");
    expect((await db.query("SELECT indexname FROM pg_indexes WHERE tablename='candidate_portal_questions' AND indexname='candidate_portal_questions_by_candidate'")).rows).toHaveLength(1);
  });

  it("excludes sensitive labels, malformed choices and contents but keeps ordinary code questions", async () => {
    await db.exec(migration);
    await report(missing([
      "Country Code","Zip code","Password","one-time code","MFA","OTP","Security answer","SSN",
      "Access_token","Bank account number","file.pdf","%PDF-1.7","foo@example.test","https://s.test/",
      "Line\nbreak","A\u202eB","",null,1,{},"z".repeat(401),"Preferred area?","Shift?",
    ],[
      {question:"Country Code",choices:["United States","Password"]},
      {question:"Zip code",choices:["x","X"]},
      {question:"Preferred area?",choices:["A"],ambiguousChoices:["B"]},
      {question:"Shift?",choices:["Day"]},{question:"Shift?",choices:["Night"]},
    ]));
    await report(review([{label:"Verification code",displayedValue:"private"},
      {label:"Company",displayedValue:"private"},{label:"x".repeat(161),displayedValue:"private"}]));
    const rows = await archive();
    expect(rows.map(r=>r.question)).toEqual(["Country Code","Zip code","Preferred area?","Shift?","Company"]);
    expect(rows.every(r=>r.choice_report===null)).toBe(true);
    expect(JSON.stringify(rows)).not.toContain("private");
  });

  it("ignores unrelated terminal results and malformed shapes without breaking a worker write", async () => {
    await db.exec(migration);
    await report(missing(["Not completed"]),person,"leased");
    await report({...missing(["Failed"]),status:"failed"});
    await report({...missing(["Sign-in"]),reason:"employer_sign_in_required"});
    await report(missing({text:"Non array"}));
    await report(review("Non array"));
    await report({...review([{label:"Not manual",displayedValue:"private"}]),manualReview:false});
    await report(review([{label:123},{},null,["Not a field"]]));
    expect(await archive()).toEqual([]);
    await report(missing(["First"],{invalid:"not an array"}));
    await report(missing(["Second"],[{question:"Second",choices:{}}]));
    expect(await archive()).toHaveLength(2);
    expect((await archive()).every(r=>r.choice_report===null)).toBe(true);
  });

  it("backfills the optional legacy schema and keeps new legacy questions through application removal",async()=>{
    await db.exec(legacy);
    const enrollment=randomUUID(),run=randomUUID();
    await db.query("INSERT INTO browser_worker_prepare_enrollments VALUES ($1,$2,$3,$4)",
      [enrollment,person.candidate,person.application,person.job]);
    const save=async(id:string,label:string)=>db.query(
      "INSERT INTO browser_worker_prepare_runs VALUES ($1,$2,'needs_human',$3::jsonb,$4)",
      [id,enrollment,JSON.stringify({...missing([label]),reason:"linkedin_missing_required_answers"}),detected]);
    await save(run,"First legacy question");
    await db.exec(migration);
    await save(randomUUID(),"Second legacy question");
    await db.exec(migration);
    await db.exec("DELETE FROM applications");
    const rows=await archive();
    expect(rows).toHaveLength(2);
    expect(rows.every(r=>r.source==="prepare_missing" && !r.is_answered)).toBe(true);
    expect(rows.find(r=>r.request_id===run)?.question).toBe("First legacy question");
  });
});
