import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

type Statement = [string, unknown[]];
const db = vi.hoisted(() => ({ client: null as Client | null, actorId: "", recoveryCalls: 0 }));
vi.mock("@/lib/auth", () => ({
  APPLICATION_WORKER_ROLES: ["admin","manager","application_engineer"],
  DESTRUCTIVE_MANAGER_ROLES: ["admin","manager"],
  hasRole: (profile: { role: string }, roles: string[]) => roles.includes(profile.role),
  requireCurrentUser: async () => ({context:{user:{id:db.actorId},profile:{user_id:db.actorId,role:"application_engineer",role_variant:null,is_active:true}},response:null}),
}));
vi.mock("@/server/db/neon", () => ({
  queryOne: async (s: string, v: unknown[]) => (await db.client!.query(s, v)).rows[0] ?? null,
  query: async (s: string, v: unknown[]) => (await db.client!.query(s, v)).rows,
  execute: async (s: string, v: unknown[]) => db.client!.query(s, v),
  sql: () => ({ transaction: async (make: (tx: { query: (s: string, v: unknown[]) => Statement }) => Statement[]) => {
    await db.client!.query("BEGIN");
    try {
      const output = [];
      for (const [s, v] of make({ query: (s, v) => [s, v] })) output.push((await db.client!.query(s, v)).rows);
      await db.client!.query("COMMIT");
      return output;
    } catch (e) { await db.client!.query("ROLLBACK"); throw e; }
  } }),
}));
vi.mock("@/server/services/aiApplyStaffNotifications", () => ({ deliverAiApplyStaffNotices: vi.fn(async () => undefined) }));
vi.mock("@/server/services/aiApplyStaffRecovery", () => ({ afterAiAnswerApproval: vi.fn(async () => { db.recoveryCalls++; }) }));
import { approveAiTicketAnswer, getAiTicketQuestions, getAiTicketQuestionsForApplications } from "@/server/services/aiApplyTicketAnswers";
import { getApprovedApplicationAnswers, listCandidateApplicationFacts, listMissingApplicationQuestions } from "@/server/services/candidateApplicationFactsService";
import { GET as history } from "@/app/api/ai-apply-queue/[id]/history/route";
import { POST as approveRoute } from "@/app/api/applications/[id]/ai-apply-answer/route";

// Never use the application's DATABASE_URL. This test needs an explicitly supplied disposable local database.
const url = process.env.AI_APPLY_TICKET_TEST_DB;
describe.skipIf(!url)("AI ticket question approval in PostgreSQL", () => {
  const candidate = randomUUID(), otherCandidate = randomUUID(), application = randomUUID(), job = randomUUID();
  const actor = randomUUID(), requestId = randomUUID(), question = "Can you work onsite?";
  const schema = `global_answers_${randomUUID().replaceAll("-", "")}`;
  afterEach(() => { db.actorId = actor; vi.unstubAllEnvs(); });
  beforeAll(async () => {
    if (!url || new URL(url).hostname !== "127.0.0.1") throw new Error("A disposable loopback PostgreSQL database is required");
    db.client = new Client({ connectionString: url });
    await db.client.connect();
    await db.client.query(`CREATE SCHEMA ${schema}; SET search_path=${schema}; CREATE TABLE profiles(user_id uuid PRIMARY KEY);`);
    await db.client.query("INSERT INTO profiles(user_id) VALUES($1)", [actor]);
    await db.client.query(`CREATE TEMP TABLE candidate_submission_records(id uuid, candidate_id uuid, application_fact_id uuid,
      application_fact_revision int, approved_at timestamptz, dismissed_at timestamptz, field_type text, question text, answer text)`);
    await db.client.query(`CREATE TEMP TABLE candidates(id uuid PRIMARY KEY,name text,email text,phone text,linkedin_url text,github_url text,portfolio_url text,current_location text,city text);
      CREATE TEMP TABLE jobs(id uuid PRIMARY KEY,is_active boolean,apply_url text,source_url text,title text);
      CREATE TEMP TABLE applications(id uuid PRIMARY KEY,candidate_id uuid,job_id uuid,applied_at timestamptz,ae_applied_at timestamptz,application_stage text,ae_stage text,assigned_to_user_id uuid);
      CREATE TEMP TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY,application_id uuid,candidate_id uuid,job_id uuid,job_url text,queue_lane text,status text,result jsonb,created_at timestamptz,completed_at timestamptz DEFAULT now(),browser_policy jsonb);
      CREATE TEMP TABLE browser_worker_queue_routing_events(id uuid,application_id uuid,reason text,requested_by uuid,created_at timestamptz);
      CREATE TABLE ai_apply_agent_suggestions(id uuid PRIMARY KEY,run_id uuid,automation_id text,application_id uuid,candidate_id uuid,kind text,payload jsonb,evidence jsonb,status text,decided_by uuid,decided_at timestamptz,created_at timestamptz DEFAULT now());`);
    await db.client.query((await readFile("sql/neon_fixes/136_candidate_application_facts.sql", "utf8"))
      .replace("CREATE TABLE IF NOT EXISTS candidate_application_facts", "CREATE TEMP TABLE candidate_application_facts"));
    await db.client.query(await readFile("sql/neon_fixes/169_global_application_answers.sql", "utf8"));
    // Both decision-ledger foreign-key targets are permanent tables in this isolated schema.
    await db.client.query(await readFile("sql/neon_fixes/181_ai_apply_answer_match_decisions.sql", "utf8"));
    await db.client.query("INSERT INTO candidates(id) VALUES ($1),($2)", [candidate, otherCandidate]);
    db.actorId = actor;
    await db.client.query("INSERT INTO jobs VALUES ($1,true,'https://www.linkedin.com/jobs/view/12345/',null)", [job]);
    await db.client.query("INSERT INTO applications(id,candidate_id,job_id,applied_at,ae_applied_at,application_stage,ae_stage,assigned_to_user_id) VALUES ($1,$2,$3,null,null,'ready_for_application',null,$4)", [application,candidate,job,actor]);
    await db.client.query(`INSERT INTO browser_worker_queue_jobs VALUES ($1,$2,$3,$4,'https://www.linkedin.com/jobs/view/12345',
      'ai_apply','needs_human',$5,now())`, [requestId,application,candidate,job,JSON.stringify({reason:"missing_required_answers",missingQuestions:[question]})]);
  });
  afterAll(async () => {
    if (db.client) {
      await db.client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await db.client.end();
    }
  });

  it("approves only a reported question, reuses it for this candidate and records who answered", async () => {
    expect(await getAiTicketQuestions(application)).toEqual({candidateId:candidate,questions:[question],questionIndices:[0],runId:requestId});
    await expect(approveAiTicketAnswer(application,actor,{question:"Unrelated question",valueType:"boolean",answer:true})).rejects.toMatchObject({status:409});
    await expect(approveAiTicketAnswer(application,actor,{question,valueType:"boolean",answer:"Yes"})).rejects.toMatchObject({status:400});
    expect(await approveAiTicketAnswer(application,actor,{question,valueType:"boolean",answer:true})).toEqual({approved:true});
    expect((await getAiTicketQuestions(application)).questions).toEqual([]);
    expect((await getApprovedApplicationAnswers(candidate,randomUUID())).answers[question]).toBe("Yes");
    expect((await getApprovedApplicationAnswers(otherCandidate,job)).answers).toEqual({});
    await expect(approveAiTicketAnswer(application,actor,{question,valueType:"boolean",answer:false})).rejects.toMatchObject({status:409});
    expect((await db.client!.query("SELECT job_id,reviewed_by_user_id,source_ref FROM candidate_application_facts")).rows)
      .toEqual([{job_id:null,reviewed_by_user_id:actor,source_ref:`staff-entry:${actor}:worker-request:${requestId}`}]);
  });
  it("requires the employer's requested compensation period and stores the entire confirmed range", async () => {
    const person=randomUUID(), app=randomUUID(), role=randomUUID(), run=randomUUID();
    const prompt="What is your ideal compensation? Please state whether the figure is hourly or annual.";
    const posting="https://www.linkedin.com/jobs/view/93805";
    await db.client!.query("INSERT INTO candidates(id) VALUES($1)",[person]);
    await db.client!.query("INSERT INTO jobs(id,is_active,apply_url) VALUES($1,true,$2)",[role,posting]);
    await db.client!.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,assigned_to_user_id)
      VALUES($1,$2,$3,'ready_for_application',$4)`,[app,person,role,actor]);
    await db.client!.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,job_url,queue_lane,status,result,created_at,completed_at)
      VALUES($1,$2,$3,$4,$5,'ai_apply','needs_human',$6,now(),now())`,[run,app,person,role,posting,
      JSON.stringify({reason:"missing_required_answers",missingQuestions:[prompt]})]);
    await expect(approveAiTicketAnswer(app,actor,{question:prompt,valueType:"text",answer:"$70000 - $100000"}))
      .rejects.toMatchObject({status:400});
    expect((await getAiTicketQuestions(app)).questions).toEqual([prompt]);
    expect((await listCandidateApplicationFacts(person)).length).toBe(0);
    const answer="$70000 - $100000 annual";
    expect(await approveAiTicketAnswer(app,actor,{question:prompt,valueType:"text",answer})).toEqual({approved:true});
    expect((await getAiTicketQuestions(app)).questions).toEqual([]);
    expect((await getApprovedApplicationAnswers(person,randomUUID())).answers[prompt]).toBe(answer);
  });
  it("reuses a prior verified submission phone only with its matching current profile and exact live recording", async () => {
    const person = randomUUID(), app = randomUUID(), role = randomUUID(), run = randomUUID(), previous = randomUUID();
    const receipt = randomUUID(), fact = "00000000-0000-4000-8000-000000000001";
    await db.client!.query("INSERT INTO candidates(id,phone) VALUES($1,'+1 (219) 555-0123')", [person]);
    await db.client!.query("INSERT INTO jobs(id,is_active,apply_url) VALUES($1,true,'https://www.linkedin.com/jobs/view/93804')", [role]);
    await db.client!.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,assigned_to_user_id)
      VALUES($1,$2,$3,'ready_for_application',$4)`, [app, person, role, actor]);
    await db.client!.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,job_url,queue_lane,status,result,created_at,completed_at)
      VALUES($1,$2,$3,$4,'https://www.linkedin.com/jobs/view/93804','ai_apply','needs_human',$5,now(),now()),
      ($6,$2,$3,$4,'https://www.linkedin.com/jobs/view/93804','ai_apply','needs_human',$5,now()-interval '2 days',now()-interval '2 days')`,
    [run, app, person, role, JSON.stringify({ reason: "missing_required_answers", missingQuestions: ["Phone"] }), previous]);
    const add = async (id: string, source: string) => db.client!.query(`INSERT INTO candidate_application_facts(
      id,candidate_id,section,question,question_key,value_kind,disposition,answer_value,source_kind,source_ref,
      review_state,created_by_user_id,reviewed_by_user_id,reviewed_at)
      VALUES ($1,$2,'Verified submissions','Phone number','phone number','text','known','"2195550123"','document',$3,
      'approved',$4,$4,now()-interval '1 day')`, [id, person, source, actor]);
    await add(fact, "submission-record:" + receipt);
    const pending = async () => {
      const result = await getAiTicketQuestions(app);
      expect(result.candidateId).toBe(person);
      return result.questions;
    };
    expect(await pending()).toEqual(["Phone"]);
    await db.client!.query(`INSERT INTO candidate_submission_records VALUES($1,$2,$3,1,now(),null,'tel','Phone number','2195550123')`,
      [receipt, person, fact]);
    expect(await pending()).toEqual([]);
    for (const change of ["approved_at=null", "dismissed_at=now()", "application_fact_revision=2", "field_type='hidden'",
      "answer='2195550124'", "question='Reference phone'"]) {
      await db.client!.query("BEGIN");
      try {
        await db.client!.query("UPDATE candidate_submission_records SET " + change);
        expect(await pending()).toEqual(["Phone"]);
      } finally { await db.client!.query("ROLLBACK"); }
    }
    await db.client!.query("UPDATE candidates SET phone=null WHERE id=$1", [person]);
    expect(await pending()).toEqual(["Phone"]);
    await db.client!.query("UPDATE candidates SET phone='+1 (219) 555-0123' WHERE id=$1", [person]);
    await add(randomUUID(), "staff-entry:" + actor + ":worker-request:" + previous);
    expect(await pending()).toEqual(["Phone"]);
  });

  it("reuses only an exact current personal city recording across Location aliases and offered options", async () => {
    const person = randomUUID(), app = randomUUID(), role = randomUUID(), run = randomUUID(), previous = randomUUID();
    const fact = randomUUID(), receipt = randomUUID(), client = db.client!;
    const city = "Sample City, CA", label = "Location (City)";
    await client.query("INSERT INTO candidates(id,current_location,city) VALUES($1,$2,'Sample City')", [person,city]);
    await client.query("INSERT INTO jobs(id,is_active,apply_url) VALUES($1,true,'https://www.linkedin.com/jobs/view/93806')", [role]);
    await client.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,assigned_to_user_id)
      VALUES($1,$2,$3,'ready_for_application',$4)`, [app,person,role,actor]);
    const report = (question: string, choices?: string[], ambiguousChoices?: string[]) => JSON.stringify({
      reason:"missing_required_answers", missingQuestions:[question],
      ...(choices ? {missingQuestionChoices:[{question, choices, ambiguousChoices}]} : {}),
    });
    await client.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,job_url,queue_lane,status,result,created_at,completed_at)
      VALUES($1,$2,$3,$4,'https://www.linkedin.com/jobs/view/93806','ai_apply','needs_human',$5,now(),now()),
      ($6,$2,$3,$4,'https://www.linkedin.com/jobs/view/93806','ai_apply','needs_human',$5,now()-interval '2 days',now()-interval '2 days')`,
      [run,app,person,role,report(label),previous]);
    const add = (id:string, source:string, value:string, question = "Location") => client.query(`INSERT INTO candidate_application_facts(
      id,candidate_id,section,question,question_key,value_kind,disposition,answer_value,source_kind,source_ref,
      review_state,created_by_user_id,reviewed_by_user_id,reviewed_at)
      VALUES ($1,$2,'Verified submissions',$3,lower($3),'text','known',$4::jsonb,'document',$5,
      'approved',$6,$6,now()-interval '1 day')`, [id,person,question,JSON.stringify(value),source,actor]);
    await add(fact,"submission-record:" + receipt,city);
    const pending = async () => (await getAiTicketQuestions(app,actor)).questions;
    expect(await pending()).toEqual([label]);
    await client.query("INSERT INTO candidate_submission_records VALUES($1,$2,$3,1,now(),null,'textbox','Location (City)',$4)",
      [receipt,person,fact,city]);
    expect(await pending()).toEqual([]);
    const batch = await getAiTicketQuestionsForApplications([app],actor,{questionsOnly:true,includeResolved:true});
    expect(batch.get(app)?.questions).toEqual([]);
    expect((await getApprovedApplicationAnswers(person,role,[label])).answers).toEqual({[label]:city});
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
    const profile = async () => listMissingApplicationQuestions(person,{},await listCandidateApplicationFacts(person));
    expect(await profile()).toEqual([]);
    for (const [question,choices,ambiguous,blocked] of [
      ["Location",[city,"Other City, CA"],undefined,false], [label,["Other City, CA"],undefined,true],
      [label,[city,"Other City, CA"],[city],true], ["Preferred location",undefined,undefined,true],
      ["Employer location",undefined,undefined,true], ["Address",undefined,undefined,true],
    ] as const) {
      await client.query("UPDATE browser_worker_queue_jobs SET result=$1 WHERE id=$2",
        [report(question,choices && [...choices],ambiguous && [...ambiguous]),run]);
      expect(await pending()).toEqual(blocked ? [question] : []);
    }
    await client.query("UPDATE browser_worker_queue_jobs SET result=$1 WHERE id=$2",[report(label),run]);
    for (const change of [
      "field_type='hidden'", "field_type='password'", "field_type='file'", "question='Preferred location'",
      "question='Address'", "question='City'", "answer='Other City, CA'", "approved_at=null", "dismissed_at=now()",
      "application_fact_revision=2", "application_fact_id=gen_random_uuid()", "candidate_id=gen_random_uuid()",
    ]) {
      await client.query("BEGIN");
      try {
        await client.query("UPDATE candidate_submission_records SET " + change + " WHERE id=$1",[receipt]);
        expect(await pending()).toEqual([label]);
      } finally { await client.query("ROLLBACK"); }
    }
    for (const change of ["current_location=null","current_location='Other City, CA'","city='Other City'"]) {
      await client.query("BEGIN");
      try {
        await client.query("UPDATE candidates SET " + change + " WHERE id=$1",[person]);
        expect(await pending()).toEqual([label]);
      } finally { await client.query("ROLLBACK"); }
    }
    await client.query("BEGIN");
    try {
      const address = "123 Main Street, Sample City, CA";
      await client.query("UPDATE candidates SET current_location=$2,city=null WHERE id=$1",[person,address]);
      await client.query("UPDATE candidate_submission_records SET answer=$2 WHERE id=$1",[receipt,address]);
      await client.query("UPDATE candidate_application_facts SET answer_value=$2::jsonb WHERE id=$1",[fact,JSON.stringify(address)]);
      expect(await pending()).toEqual([label]);
    } finally { await client.query("ROLLBACK"); }
    await client.query("BEGIN");
    try {
      await client.query("UPDATE candidate_application_facts SET expires_at=now()-interval '1 hour' WHERE id=$1",[fact]);
      expect(await pending()).toEqual([label]);
    } finally { await client.query("ROLLBACK"); }
    for (const [question,value,source] of [
      ["Location (City)","Other City, CA","staff-entry:" + actor],
      ["City","Other City","staff-entry:" + actor],
      ["Location (City)",city,`staff-entry:${actor}:worker-request:${previous}`],
    ]) {
      await client.query("BEGIN");
      try {
        await add(randomUUID(),source,value,question);
        expect(await pending()).toEqual([label]);
      } finally { await client.query("ROLLBACK"); }
    }
    expect(await pending()).toEqual([]);
  });

  it("keeps an approved multi-word first name and a separate verified last name across repeated requests", async () => {
    const person = randomUUID(), app = randomUUID(), role = randomUUID(), run = randomUUID();
    await db.client!.query("INSERT INTO candidates(id,name) VALUES($1,'A. Example Test')", [person]);
    await db.client!.query("INSERT INTO jobs(id,is_active,apply_url) VALUES($1,true,'https://www.linkedin.com/jobs/view/93805')", [role]);
    await db.client!.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,assigned_to_user_id)
      VALUES($1,$2,$3,'ready_for_application',$4)`, [app, person, role, actor]);
    const questions = ["First Name", "Last Name", "Given name"];
    await db.client!.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,job_url,queue_lane,status,result,created_at,completed_at)
      VALUES($1,$2,$3,$4,'https://www.linkedin.com/jobs/view/93805','ai_apply','needs_human',$5,now(),now())`,
    [run, app, person, role, JSON.stringify({ reason: "missing_required_answers", missingQuestions: questions })]);
    const add = async (question: string, value: string) => {
      const id = randomUUID(), receipt = randomUUID();
      await db.client!.query(`INSERT INTO candidate_application_facts(
        id,candidate_id,section,question,question_key,value_kind,disposition,answer_value,source_kind,source_ref,
        review_state,created_by_user_id,reviewed_by_user_id,reviewed_at)
        VALUES ($1,$2,'Verified submissions',$3,lower($3),'text','known',$4::jsonb,'document',$5,'approved',$6,$6,now()-interval '1 day')`,
      [id, person, question, JSON.stringify(value), "submission-record:" + receipt, actor]);
      await db.client!.query(`INSERT INTO candidate_submission_records VALUES($1,$2,$3,1,now(),null,'textbox',$4,$5)`,
        [receipt, person, id, question, value]);
      return id;
    };
    const pending = async () => (await getAiTicketQuestions(app)).questions;
    expect(await pending()).toEqual(questions);
    await add("First name", "A. Example");
    expect(await pending()).toEqual(["Last Name", "Given name"]);
    await add("Last name", "Test");
    expect(await pending()).toEqual(["Given name"]);
    const batch = await getAiTicketQuestionsForApplications([app], actor, { questionsOnly: true });
    expect(batch.get(app)?.questions).toEqual(["Given name"]);
    expect((await getApprovedApplicationAnswers(person, role)).answers).toMatchObject({ "First name": "A. Example", "Last name": "Test" });
    for (const change of ["question='Last Name'", "question='Full name'", "answer='Example'", "answer='A. EXAMPLE'"]) {
      await db.client!.query("BEGIN");
      try {
        await db.client!.query("UPDATE candidate_submission_records SET " + change + " WHERE question='First name'");
        expect(await pending()).toEqual(["First Name", "Given name"]);
      } finally { await db.client!.query("ROLLBACK"); }
    }
    const duplicate = await add("First name", "Example");
    expect(await pending()).toEqual(["First Name", "Given name"]);
    await db.client!.query("UPDATE candidate_application_facts SET review_state='revoked',revoked_at=now(),revoked_by_user_id=$2 WHERE id=$1", [duplicate, actor]);
    expect(await pending()).toEqual(["Given name"]);
  });

  it("stores an AE-approved candidate reply with candidate-attested source and bound-message provenance", async () => {
    const ticketCandidate=randomUUID(),ticketApplication=randomUUID(),ticketJob=randomUUID(),ticketRun=randomUUID();
    const inboundMessageId=randomUUID(),replyQuestion="Which timezone can you work?";
    await db.client!.query("INSERT INTO candidates(id) VALUES($1)",[ticketCandidate]);
    await db.client!.query("INSERT INTO jobs(id,is_active,apply_url) VALUES($1,true,'https://www.linkedin.com/jobs/view/67890')",[ticketJob]);
    await db.client!.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,assigned_to_user_id)
      VALUES($1,$2,$3,'ready_for_application',$4)`,[ticketApplication,ticketCandidate,ticketJob,actor]);
    await db.client!.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,job_url,queue_lane,status,result,created_at,completed_at)
      VALUES($1,$2,$3,$4,'https://www.linkedin.com/jobs/view/67890','ai_apply','needs_human',$5,now(),now())`,
      [ticketRun,ticketApplication,ticketCandidate,ticketJob,JSON.stringify({reason:"missing_required_answers",missingQuestions:[replyQuestion]})]);
    await approveAiTicketAnswer(ticketApplication,actor,{question:replyQuestion,valueType:"text",answer:"Eastern time",runId:ticketRun,applyGlobally:false},
      undefined,{sourceKind:"candidate_attested",sourceRef:`candidate-reply:${inboundMessageId}`});
    expect((await db.client!.query("SELECT source_kind,source_ref FROM candidate_application_facts WHERE candidate_id=$1",[ticketCandidate])).rows)
      .toEqual([{source_kind:"candidate_attested",source_ref:`candidate-reply:${inboundMessageId}`}]);
  });
  it("accepts a matcher suggestion once, requeues once, and treats a retry as an idempotent no-op", async () => {
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    db.actorId = actor;
    const ticketCandidate = randomUUID(), ticketApplication = randomUUID(), ticketJob = randomUUID();
    const ticketRun = randomUUID(), ticketQuestion = "Will you work the posted schedule?", suggestionId = randomUUID();
    const sourceFactId = randomUUID();
    await db.client!.query("INSERT INTO candidates(id) VALUES($1)",[ticketCandidate]);
    await db.client!.query("INSERT INTO jobs(id,is_active,apply_url,title) VALUES($1,true,'https://www.linkedin.com/jobs/view/54321','QA Engineer')",[ticketJob]);
    await db.client!.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,assigned_to_user_id)
      VALUES($1,$2,$3,'ready_for_application',$4)`,[ticketApplication,ticketCandidate,ticketJob,actor]);
    await db.client!.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,job_url,queue_lane,status,result,created_at,completed_at)
      VALUES($1,$2,$3,$4,'https://www.linkedin.com/jobs/view/54321','ai_apply','needs_human',$5,now(),now())`,
      [ticketRun,ticketApplication,ticketCandidate,ticketJob,JSON.stringify({reason:"missing_required_answers",missingQuestions:[ticketQuestion]})]);
    await db.client!.query(`INSERT INTO candidate_application_facts(id,revision,candidate_id,section,question,question_key,
      value_kind,disposition,answer_value,source_kind,source_ref,created_by_user_id,review_state,reviewed_by_user_id,reviewed_at)
      VALUES($1,1,$2,'Screening','Schedule availability','schedule availability','boolean','known','true'::jsonb,
        'document','fixture-approved-answer',$3,'approved',$3,now())`, [sourceFactId,ticketCandidate,actor]);
    await db.client!.query(`INSERT INTO ai_apply_agent_suggestions(id,run_id,automation_id,application_id,candidate_id,kind,payload,evidence,status)
      VALUES($1,$2,'ai_apply_answer_matcher',$3,$4,'answer_match',$5,'{}','proposed')`,
      [suggestionId,ticketRun,ticketApplication,ticketCandidate,JSON.stringify({ matches: [`0|${sourceFactId}||1|0.99`] })]);
    db.recoveryCalls = 0;
    const send = () => approveRoute(new Request(`http://localhost/api/applications/${ticketApplication}/ai-apply-answer`, {
      method: "POST", headers: { Origin: "http://localhost", "Content-Type": "application/json" },
      body: JSON.stringify({ question:ticketQuestion, valueType: "boolean", answer: true, runId: ticketRun,
        answerMatchRunId: ticketRun,
        applyGlobally: false, answerMatchSuggestionId: suggestionId, answerMatchIndex: 0,
        answerMatchSourceType: "candidate_fact", answerMatchSourceId: sourceFactId }),
    }), { params: { id: ticketApplication } });

    const first = await send();
    expect(first.status, await first.clone().text()).toBe(200);
    expect(await first.json()).toMatchObject({ approved: true });
    expect((await db.client!.query("SELECT answer_value,review_state,source_kind FROM candidate_application_facts WHERE candidate_id=$1 AND question=$2", [ticketCandidate,ticketQuestion])).rows)
      .toEqual([{ answer_value: true, review_state: "approved", source_kind: "document" }]);
    expect((await db.client!.query("SELECT status,decided_by FROM ai_apply_agent_suggestions WHERE id=$1", [suggestionId])).rows)
      .toEqual([{ status: "accepted", decided_by: actor }]);
    expect((await db.client!.query("SELECT match_index,source_type,source_id,decided_by FROM ai_apply_answer_match_decisions WHERE suggestion_id=$1", [suggestionId])).rows)
      .toEqual([{ match_index: 0, source_type: "candidate_fact", source_id: sourceFactId, decided_by: actor }]);
    expect(db.recoveryCalls).toBe(1);

    const retry = await send();
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ approved: true, idempotent: true });
    expect((await db.client!.query("SELECT COUNT(*)::int AS count FROM candidate_application_facts WHERE candidate_id=$1 AND question=$2", [ticketCandidate,ticketQuestion])).rows[0].count)
      .toBe(1);
    expect(db.recoveryCalls).toBe(1);
    vi.unstubAllEnvs();
  });
  it("keeps an unassigned AE from accepting a matcher suggestion", async () => {
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    db.actorId = randomUUID();
    db.recoveryCalls = 0;
    const response = await approveRoute(new Request(`http://localhost/api/applications/${application}/ai-apply-answer`, {
      method: "POST", headers: { Origin: "http://localhost", "Content-Type": "application/json" },
      body: JSON.stringify({ question, valueType: "boolean", answer: true, runId: requestId,
        applyGlobally: false, answerMatchSuggestionId: randomUUID() }),
    }), { params: { id: application } });
    expect(response.status).toBe(403);
    expect(db.recoveryCalls).toBe(0);
    db.actorId = actor;
    vi.unstubAllEnvs();
  });
  it("ignores an old blocker after a fresh request takes the ticket", async () => {
    await db.client!.query("INSERT INTO browser_worker_queue_jobs(id,application_id,queue_lane,status,created_at) VALUES ($1,$2,'ai_apply','queued',now())", [randomUUID(),application]);
    expect(await getAiTicketQuestions(application)).toEqual({candidateId:null,questions:[]});
  });
  it("audits an opt-in global answer, reuses it for an absent local fact, and keeps a local unknown authoritative", async () => {
    const globalQuestion = "What is the standard interview format?", globalApplication = randomUUID(), globalRun = randomUUID();
    await db.client!.query("INSERT INTO applications(id,candidate_id,job_id,applied_at,ae_applied_at,application_stage,ae_stage,assigned_to_user_id) VALUES ($1,$2,$3,null,null,'ready_for_application',null,$4)", [globalApplication,candidate,job,actor]);
    await db.client!.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,job_url,queue_lane,status,result,created_at,completed_at)
      VALUES($1,$2,$3,$4,'https://www.linkedin.com/jobs/view/12345','ai_apply','needs_human',$5,now(),now())`,
      [globalRun,globalApplication,candidate,job,JSON.stringify({reason:"missing_required_answers",missingQuestions:[globalQuestion]})]);
    expect(await approveAiTicketAnswer(globalApplication,actor,{question:globalQuestion,valueType:"text",answer:"Video",applyGlobally:true}))
      .toMatchObject({approved:true,globalApplied:true});
    expect((await db.client!.query("SELECT revision,action,question_key FROM global_application_answer_events")).rows)
      .toEqual([{revision:1,action:"created",question_key:"what is the standard interview format?"}]);
    expect((await getApprovedApplicationAnswers(otherCandidate,job,[globalQuestion])).answers[globalQuestion]).toBe("Video");

    const localUnknown = { id: randomUUID(),revision:1,candidate_id:otherCandidate,job_id:null,section:"Screening",
      question:globalQuestion,question_key:"what is the standard interview format?",value_kind:"text",disposition:"unknown",
      answer_value:null,source_kind:"document",source_ref:"test",review_state:"approved",reviewed_by_user_id:actor,reviewed_at:new Date() };
    await db.client!.query(`INSERT INTO candidate_application_facts(id,revision,candidate_id,job_id,section,question,question_key,value_kind,disposition,answer_value,source_kind,source_ref,created_by_user_id,review_state,reviewed_by_user_id,reviewed_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [localUnknown.id,localUnknown.revision,localUnknown.candidate_id,localUnknown.job_id,localUnknown.section,localUnknown.question,
        localUnknown.question_key,localUnknown.value_kind,localUnknown.disposition,localUnknown.answer_value,localUnknown.source_kind,
        localUnknown.source_ref,actor,localUnknown.review_state,localUnknown.reviewed_by_user_id,localUnknown.reviewed_at]);
    expect((await getApprovedApplicationAnswers(otherCandidate,job,[globalQuestion])).blocked)
      .toEqual([{question:globalQuestion,reason:"unknown"}]);
  });
  it("answers a confirmed wording from the saved declaration, on the ticket that asked and for the worker, until it is revoked", async () => {
    const ticket = randomUUID(), run = randomUUID(), wording = "Have you reached the age of 18?";
    vi.stubEnv("AI_APPLY_AGENTS_ENABLED", "true");
    const sql = await readFile("sql/neon_fixes/219_ai_apply_question_normaliser.sql", "utf8");
    await db.client!.query(sql.slice(0, sql.indexOf("INSERT INTO ai_automations")));
    await db.client!.query("INSERT INTO applications(id,candidate_id,job_id,applied_at,ae_applied_at,application_stage,ae_stage,assigned_to_user_id) VALUES ($1,$2,$3,null,null,'ready_for_application',null,$4)", [ticket,candidate,job,actor]);
    await db.client!.query(`INSERT INTO candidate_application_facts(id,candidate_id,section,question,question_key,value_kind,disposition,answer_value,
      source_kind,source_ref,review_state,created_by_user_id,reviewed_by_user_id,reviewed_at)
      VALUES ($1,$2,'Standard declarations','Are you at least 18 years of age?','are you at least 18 years of age?','boolean','known','true',
      'candidate_attested','staff-entry:x','approved',$3,$3,now()-interval '1 day')`, [randomUUID(),candidate,actor]);
    await db.client!.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,job_url,queue_lane,status,result,created_at,completed_at)
      VALUES($1,$2,$3,$4,'https://www.linkedin.com/jobs/view/12345','ai_apply','needs_human',$5,now(),now())`,
      [run,ticket,candidate,job,JSON.stringify({reason:"missing_required_answers",missingQuestions:[wording],
        missingQuestionChoices:[{question:wording,choices:["Yes","No"]}]})]);
    const asked = async () => (await getAiTicketQuestions(ticket)).questions;
    expect(await asked()).toEqual([wording]);
    await db.client!.query(`INSERT INTO ai_apply_question_aliases(alias_key,question,declaration_key)
      VALUES ('have you reached the age of 18?',$1,'age_18_or_over')`, [wording]);
    expect(await asked()).toEqual([]);
    expect((await getApprovedApplicationAnswers(candidate,job,undefined,"leased_ats_preparation")).answers[wording]).toBe("Yes");
    expect((await getApprovedApplicationAnswers(otherCandidate,job)).answers).not.toHaveProperty([wording]);
    await db.client!.query("UPDATE ai_apply_question_aliases SET revoked_at=now()");
    expect(await asked()).toEqual([wording]);
  });
  it("asks again while two saved answers are held as contradicting, and a new answer ends the hold", async () => {
    const ticket = randomUUID(), run = randomUUID(), one = randomUUID(), two = randomUUID();
    const wording = "Are you willing to move for work?", other = "Would you move for a job?";
    vi.stubEnv("AI_APPLY_AGENTS_ENABLED", "true");
    await db.client!.query("INSERT INTO applications(id,candidate_id,job_id,applied_at,ae_applied_at,application_stage,ae_stage,assigned_to_user_id) VALUES ($1,$2,$3,null,null,'ready_for_application',null,$4)", [ticket,candidate,job,actor]);
    await db.client!.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,job_url,queue_lane,status,result,created_at,completed_at)
      VALUES($1,$2,$3,$4,'https://www.linkedin.com/jobs/view/12345','ai_apply','needs_human',$5,now()-interval '1 hour',now()-interval '1 hour')`,
      [run,ticket,candidate,job,JSON.stringify({reason:"missing_required_answers",missingQuestions:[wording]})]);
    for (const [id, question, value] of [[one,wording,"true"],[two,other,"false"]]) await db.client!.query(`INSERT INTO candidate_application_facts(
      id,candidate_id,section,question,question_key,value_kind,disposition,answer_value,source_kind,source_ref,review_state,created_by_user_id,reviewed_by_user_id,reviewed_at)
      VALUES ($1,$2,'Screening',$3,lower($3),'boolean','known',$4::jsonb,'document','staff-entry:x','approved',$5,$5,now())`, [id,candidate,question,value,actor]);
    const read = async () => ({ asked: (await getAiTicketQuestions(ticket)).questions, sent: (await getApprovedApplicationAnswers(candidate,job)).answers });
    expect(await read()).toMatchObject({ asked: [], sent: { [wording]: "Yes", [other]: "No" } });
    await db.client!.query(`INSERT INTO ai_apply_agent_suggestions(id,automation_id,application_id,candidate_id,kind,status,payload)
      VALUES ($1,'ai_apply_answer_auditor',$2,$3,'answer_audit_flag','proposed',$4)`, [randomUUID(),ticket,candidate,
      JSON.stringify({ code: "contradicts_answer", answerId: one, revision: 1, againstId: two, againstRevision: 1 })]);
    const held = await read();
    expect(held.asked).toEqual([wording]);
    expect(held.sent).not.toHaveProperty([wording]);
    expect(held.sent).not.toHaveProperty([other]);
    await approveAiTicketAnswer(ticket, actor, { question: wording, valueType: "boolean", answer: false });
    expect(await read()).toMatchObject({ asked: [], sent: { [wording]: "No", [other]: "No" } });
  });
  it("keeps the candidate answer when global storage has not been migrated", async () => {
    await db.client!.query("DROP TABLE global_application_answer_events,global_application_answers CASCADE");
    const fallbackQuestion = "How is the interview scheduled?", fallbackApplication = randomUUID(), fallbackRun = randomUUID();
    await db.client!.query("INSERT INTO applications(id,candidate_id,job_id,applied_at,ae_applied_at,application_stage,ae_stage,assigned_to_user_id) VALUES ($1,$2,$3,null,null,'ready_for_application',null,$4)", [fallbackApplication,candidate,job,actor]);
    await db.client!.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,job_url,queue_lane,status,result,created_at,completed_at)
      VALUES($1,$2,$3,$4,'https://www.linkedin.com/jobs/view/12345','ai_apply','needs_human',$5,now(),now())`,
      [fallbackRun,fallbackApplication,candidate,job,JSON.stringify({reason:"missing_required_answers",missingQuestions:[fallbackQuestion]})]);
    expect(await approveAiTicketAnswer(fallbackApplication,actor,{question:fallbackQuestion,valueType:"text",answer:"Video call",applyGlobally:true}))
      .toMatchObject({approved:true,globalApplied:false,globalUnavailable:true});
    expect((await getApprovedApplicationAnswers(candidate,job,[fallbackQuestion])).answers[fallbackQuestion]).toBe("Video call");
  });
  it("keeps a pinned employer's rejected answer visible to staff until a new candidate-wide approval", async () => {
    const ticket = randomUUID(), posting = randomUUID(), run = randomUUID(), label = "Preferred schedule";
    const origin = "https://careers.example.org", jobUrl = origin + "/jobs/42";
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
    try {
      await db.client!.query("INSERT INTO jobs(id,is_active,apply_url,title) VALUES($1,true,$2,'Engineer')", [posting,jobUrl]);
      await db.client!.query("INSERT INTO applications(id,candidate_id,job_id,applied_at,ae_applied_at,application_stage,ae_stage,assigned_to_user_id) VALUES($1,$2,$3,null,null,'ready_for_application',null,$4)",[ticket,otherCandidate,posting,actor]);
      await db.client!.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,job_url,queue_lane,status,result,created_at,completed_at,browser_policy)
        VALUES($1,$2,$3,$4,$5,'ai_apply','needs_human',$6,now()-interval '1 hour',now()-interval '1 hour',$7)`,
        [run,ticket,otherCandidate,posting,jobUrl,JSON.stringify({reason:"missing_required_answers",missingQuestions:[label]}),
          JSON.stringify({origin,receiptUrl:origin+"/confirmation"})]);
      await approveAiTicketAnswer(ticket,actor,{question:label,valueType:"option",answer:"Morning"});
      // Same approved value was present before the employer later reported a mismatch.
      await db.client!.query("UPDATE browser_worker_queue_jobs SET completed_at=now() WHERE id=$1",[run]);
      const pending = async (id:string) => listMissingApplicationQuestions(id,{},await listCandidateApplicationFacts(id));
      expect(await getAiTicketQuestions(ticket)).toEqual({candidateId:otherCandidate,questions:[label],questionIndices:[0],runId:run});
      expect((await pending(otherCandidate)).map(x=>x.question)).toEqual([label]);
      expect((await pending(candidate)).map(x=>x.question)).not.toContain(label);
      await approveAiTicketAnswer(ticket,actor,{question:label,valueType:"option",answer:"Evenings"});
      expect(await getAiTicketQuestions(ticket)).toEqual({candidateId:otherCandidate,questions:[]});
      expect(await pending(otherCandidate)).toEqual([]);
      expect((await getApprovedApplicationAnswers(otherCandidate,posting)).answers[label]).toBe("Evenings");
      // A later change of destination invalidates the historical report.
      await db.client!.query("UPDATE browser_worker_queue_jobs SET completed_at=now() WHERE id=$1",[run]);
      await db.client!.query("UPDATE jobs SET apply_url=$2 WHERE id=$1",[posting,origin+"/jobs/other"]);
      expect(await getAiTicketQuestions(ticket)).toEqual({candidateId:null,questions:[]});
      expect(await pending(otherCandidate)).toEqual([]);
    } finally { vi.unstubAllEnvs(); }
  });
  it("shows prior handoff and worker reasons with stable, ticket-scoped history pagination", async () => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true");
    try {
      await db.client!.query(`ALTER TABLE browser_worker_queue_jobs ADD COLUMN worker_id uuid,ADD COLUMN requested_by uuid,ADD COLUMN pickup_after timestamptz,
        ADD COLUMN started_at timestamptz,ADD COLUMN lease_expires_at timestamptz,ADD COLUMN attempt integer,ADD COLUMN idempotency_key text;
        ALTER TABLE browser_worker_queue_routing_events ADD COLUMN idempotency_key text NOT NULL DEFAULT '';
        CREATE TEMP TABLE browser_worker_submission_attempts(request_id uuid,application_id uuid,id uuid,status text,provider text,
          expires_at timestamptz,observed_reason text,observed_at timestamptz,confirmed_at timestamptz,external_reference text,
          receipt jsonb,started_at timestamptz,evidence_type text);
        CREATE TEMP TABLE browser_worker_queue_workers(id uuid,label text,last_seen_at timestamptz);
        CREATE TEMP TABLE profiles(user_id uuid,display_name text);`);
      const pc = randomUUID(), foreign = randomUUID(), earlier = randomUUID();
      await db.client!.query("INSERT INTO browser_worker_queue_workers VALUES($1,'Synthetic PC')",[pc]);
      await db.client!.query("UPDATE browser_worker_queue_jobs SET worker_id=$1,attempt=1 WHERE id=$2",[pc,requestId]);
      await db.client!.query(`INSERT INTO browser_worker_queue_routing_events SELECT gen_random_uuid(),$1,'candidate_profile_not_registered',
        $2,now()-interval '2 hours' FROM generate_series(1,21)`,[application,actor]);
      await db.client!.query("INSERT INTO browser_worker_queue_routing_events VALUES($1,$2,'other_ticket',NULL,now())",[earlier,foreign]);
      const read = async (cursor="") => {
        const response = await history(new Request("https://example.test/api/history"+(cursor?"?cursor="+cursor:"")),{params:{id:application}});
        const payload = await response.text();
        expect(response.status, payload).toBe(200);
        return JSON.parse(payload) as {attempts:{eventId:string;reason:string;workerLabel?:string;missingQuestions:string[]}[];nextCursor:string|null};
      };
      const first = await read();
      expect(first.attempts).toHaveLength(20);
      expect(first.attempts.find(e=>e.eventId===requestId)).toMatchObject({workerLabel:"Synthetic PC",reason:"missing_required_answers",missingQuestions:[question]});
      const second = await read(first.nextCursor!);
      expect(second.nextCursor).toBeNull();
      expect(new Set([...first.attempts,...second.attempts].map(e=>e.eventId)).size).toBe(23);
      expect((await read(earlier)).attempts).toEqual([]);
    } finally { vi.unstubAllEnvs(); }
  });
});
