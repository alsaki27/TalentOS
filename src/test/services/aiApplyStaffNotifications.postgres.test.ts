import { createRequire } from "node:module";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getNotifications } from "@/app/api/notifications/route";
import { aiApplyAnswerHref } from "@/lib/aiApplyQueueDisplay";
import { aiNoticeMembership, syncAiApplyStaffNotices } from "@/server/services/aiApplyStaffNotifications";
import { approveAiTicketAnswer, getAiTicketQuestions, getAiTicketQuestionsForApplications } from "@/server/services/aiApplyTicketAnswers";
import { getApprovedApplicationAnswers } from "@/server/services/candidateApplicationFactsService";
import { portalQuestionDesk, previousPortalQuestions, approvePreviousPortalQuestion, profileHistoryQuestions } from "@/server/services/portalQuestionHistory";
import { decideAiApplySuggestionForViewer } from "@/server/services/aiApplyAgents/aiApplySuggestionDesk";
import { listAeAssist } from "@/server/services/browserHandoffService";
import { clearAutomationControlCache } from "@/server/services/automationControls";
import { aiApplyStateJoins, aiRunReasonSql, aiApplyDetails, aiApplyDetailsJoins } from "@/server/repositories/aiApplyQueueProjection";
import { answerChecksEnabled } from "@/server/services/aiApplyAgents/answerHandoff";

// Optional disposable PostgreSQL fixture. Never read a database URL or contact a provider.
const localPostgres = process.env.AI_APPLY_PGLITE_PATH;
const db = vi.hoisted(() => ({
  client: null as null | {
    exec: (sql: string) => Promise<unknown>;
    query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; affectedRows: number }>;
    close: () => Promise<void>;
  },
  beforeWrite: "", beforeSave: "", viewer: "",
}));
type Statement = { text: string; params: unknown[] };
vi.mock("@/server/db/neon", () => ({
  query: async (sql: string, params: unknown[]) => {
    if (sql.startsWith("INSERT INTO notifications AS existing") && db.beforeWrite) {
      await db.client!.exec(db.beforeWrite);
      db.beforeWrite = "";
    }
    return (await db.client!.query(sql, params)).rows;
  },
  queryOne: async (sql: string, params: unknown[]) => (await db.client!.query(sql, params)).rows[0] ?? null,
  execute: async (sql: string, params: unknown[]) => ({ rowCount: (await db.client!.query(sql, params)).affectedRows }),
  sql: () => ({
    transaction: async (build: (tx: { query: (text: string, params: unknown[]) => Statement }) => Statement[]) => {
      if (db.beforeSave) await db.client!.exec(db.beforeSave);
      const rows = [];
      for (const statement of build({ query: (text, params) => ({ text, params }) })) {
        rows.push((await db.client!.query(statement.text, statement.params)).rows);
      }
      return rows;
    },
  }),
}));
vi.mock("@/server/services/aiApplyStaffRecovery", () => ({ afterAiAnswerApproval: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  getCurrentUserContext: async () => ({ profile: { user_id: db.viewer } }),
}));

const ae = "a0000000-0000-4000-8000-000000000001";
const teammate = "a0000000-0000-4000-8000-000000000002";
const candidate = "a0000000-0000-4000-8000-000000000003";
const ticket = "a0000000-0000-4000-8000-000000000004";
const job = "a0000000-0000-4000-8000-000000000005";
const run = "a0000000-0000-4000-8000-000000000006";
const historyFact = "a0000000-0000-4000-8000-000000000007";
const answerDraftId = "a0000000-0000-4000-8000-000000000008";
const draftQuestion = "Which shift are you available for?";
const openDraft = async () => {
  const sources = [{ type: "submission_history", ref: `history:${historyFact}:1`, quote: "Evening" }];
  const draft = { question: draftQuestion, proposedValue: "Evening", valueKind: "text", needsCandidate: false, sources };
  await db.client!.exec(`
    UPDATE browser_worker_queue_jobs SET result='{"reason":"missing_required_answers","missingQuestions":["${draftQuestion}"]}';
    INSERT INTO candidate_application_facts(id,candidate_id,question,question_key,section,disposition,review_state,
      reviewed_by_user_id,source_kind,source_ref,answer_value,value_kind)
      VALUES ('${historyFact}','${candidate}','Available shifts','available shifts','Screening','known','approved',
        '${ae}','document','submission-record:fixture','"Evening"','text');
    INSERT INTO candidate_submission_records VALUES ('${candidate}','${historyFact}',1,now(),null,'text');
    INSERT INTO ai_apply_agent_suggestions VALUES ('${answerDraftId}','ai_apply_answer_drafter','${ticket}','${candidate}',
      'answer_draft','proposed','${run}',0,'${JSON.stringify(draft)}','${JSON.stringify({ sources })}');
  `);
  expect(await decideAiApplySuggestionForViewer({ viewerId: ae, suggestionId: answerDraftId,
    canManage: false, decision: "accepted" })).toBe(true);
};
const saveDraft = (overrides: Record<string, unknown> = {}) => approveAiTicketAnswer(ticket, ae, {
  question: draftQuestion, answer: "Evening", valueType: "text", runId: run, answerDraftId, ...overrides,
}, undefined, undefined, true);
const savedDraftFacts = async () => (await db.client!.query(
  "SELECT candidate_id,answer_value,reviewed_by_user_id FROM candidate_application_facts WHERE question=$1", [draftQuestion])).rows;
const question = "Can you work an evening shift?";
const sync = () => syncAiApplyStaffNotices({ applications: [ticket] });
const approve = () => approveAiTicketAnswer(ticket, ae, { question, answer: true, valueType: "boolean", runId: run },
  undefined, undefined, true);
const feed = async (user: string, unread = false) => {
  db.viewer = user;
  return (await getNotifications(new NextRequest("http://localhost/api/notifications?page=1" + (unread ? "&unread=1" : "")))).json();
};

describe.skipIf(!localPostgres)("assigned AE questions in local PostgreSQL", () => {
  beforeAll(async () => {
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ROLLOUT", "all");
    vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "false");
    const { PGlite } = createRequire(import.meta.url)(localPostgres!);
    db.client = new PGlite();
    await db.client!.exec(`
      CREATE TABLE profiles(user_id uuid, display_name text, role text, role_variant text, is_active boolean);
      CREATE TABLE candidate_application_team(candidate_id uuid, user_id uuid, assignment_role text, assigned_at timestamptz);
      CREATE FUNCTION candidate_application_team_eligible(text,text,text) RETURNS boolean LANGUAGE sql
        AS $$ SELECT $1='grunter' AND $2='application_engineer' AND $3='application_engineer_grunter' $$;
      CREATE TABLE notifications(id uuid PRIMARY KEY, user_id text, type text, title text, body text, link text,
        entity_type text, entity_id uuid, created_at timestamptz, read_at timestamptz);
      CREATE TABLE candidates(id uuid, name text, email text, phone text, linkedin_url text, github_url text, portfolio_url text,
        status text DEFAULT 'active',pipeline_stage text);
      CREATE TABLE jobs(id uuid, title text, company text, apply_url text, source_url text, is_active boolean);
      CREATE TABLE applications(id uuid, candidate_id uuid, job_id uuid, assigned_to_user_id uuid, app_number int,
        application_stage text, ae_stage text, applied_at timestamptz, ae_applied_at timestamptz, updated_at timestamptz,
        status text DEFAULT 'in_progress');
      CREATE TABLE browser_worker_queue_jobs(id uuid, application_id uuid, candidate_id uuid, job_id uuid, queue_lane text,
        job_url text, browser_policy jsonb, status text, result jsonb, created_at timestamptz, completed_at timestamptz,
        attempt int, worker_id uuid, requested_by uuid, idempotency_key text, started_at timestamptz, lease_expires_at timestamptz, pickup_after timestamptz);
      CREATE TABLE browser_worker_queue_workers(id uuid);
      CREATE TABLE browser_worker_queue_routing_events(id uuid, application_id uuid, reason text, requested_by uuid, idempotency_key text, created_at timestamptz);
      CREATE TABLE browser_worker_queue_handoffs(application_id uuid, reason text, requested_by uuid, created_at timestamptz);
      CREATE TABLE browser_worker_submission_attempts(application_id uuid, request_id uuid, status text, expires_at timestamptz,
        observed_reason text, observed_at timestamptz, confirmed_at timestamptz);
      CREATE TABLE candidate_application_facts(id uuid DEFAULT gen_random_uuid(), candidate_id uuid, revision int DEFAULT 1, job_id uuid,
        question text, section text, disposition text, review_state text, reviewed_by_user_id uuid,
        source_kind text, source_ref text, answer_value jsonb, value_kind text, expires_at timestamptz, reviewed_at timestamptz DEFAULT now(),
        created_by_user_id uuid, question_key text, revoked_at timestamptz, PRIMARY KEY(id,revision));
      CREATE TABLE candidate_submission_records(candidate_id uuid, application_fact_id uuid, application_fact_revision int,
        approved_at timestamptz, dismissed_at timestamptz, field_type text);
      CREATE TABLE ai_apply_agent_suggestions(id uuid, automation_id text, application_id uuid, candidate_id uuid,
        kind text, status text, source_request_id uuid, source_question_index smallint, payload jsonb, evidence jsonb,
        created_at timestamptz DEFAULT now(), decided_at timestamptz, decided_by uuid);
      CREATE TABLE ai_apply_answer_match_decisions(suggestion_id uuid, match_index smallint, source_type text,
        source_id uuid, decided_by uuid, PRIMARY KEY(suggestion_id,match_index));
      CREATE TABLE global_application_answers(id uuid DEFAULT gen_random_uuid(), question text, question_key text UNIQUE, value_kind text,
        answer_value jsonb, source_ref text, revision int, state text, updated_at timestamptz DEFAULT now(),
        created_by_user_id uuid,updated_by_user_id uuid);
      CREATE TABLE global_application_answer_events(id uuid DEFAULT gen_random_uuid(), answer_id uuid,revision int, action text,
        question text,question_key text,value_kind text,answer_value jsonb,source_ref text,actor_user_id uuid);
      CREATE TABLE candidate_portal_questions(id uuid PRIMARY KEY, candidate_id uuid, application_id uuid, job_id uuid,
        job_title text, request_id uuid, question text, choice_report jsonb, detected_at timestamptz,
        is_answered boolean DEFAULT false, source text DEFAULT 'queue_missing');
      INSERT INTO profiles VALUES ('${ae}','Assigned AE','application_engineer',null,true),
        ('${teammate}','Team AE','application_engineer','application_engineer_grunter',true);
      INSERT INTO candidate_application_team VALUES ('${candidate}','${teammate}','grunter', now());
      INSERT INTO candidates VALUES ('${candidate}','Synthetic candidate');
      INSERT INTO jobs VALUES ('${job}','Engineer','Example','https://jobs.example/1',null,true);
      INSERT INTO applications VALUES ('${ticket}','${candidate}','${job}','${ae}',123,'ready_for_application');
      INSERT INTO browser_worker_queue_jobs VALUES ('${run}','${ticket}','${candidate}','${job}','ai_apply','https://jobs.example/1',
        '{"kind":"ats_preparation","origin":"https://jobs.example","portal":"greenhouse"}','needs_human',
        '{"reason":"missing_required_answers","missingQuestions":["${question}","${question}"]}', now()-interval '5 minutes',now()-interval '1 minute');
    `);
  }, 30_000);
  beforeEach(async () => { await db.client!.exec("BEGIN"); });
  afterEach(async () => { db.beforeWrite = ""; db.beforeSave = ""; await db.client!.exec("ROLLBACK"); });
  afterAll(async () => { await db.client?.close(); vi.unstubAllEnvs(); });

  const owner = {actor:ae,manager:false};
  const team = {actor:teammate,manager:false};
  const historical = {id:"a0000000-0000-4000-8000-000000000077",candidateId:candidate,question,valueType:"option",answer:"Yes"};
  async function retain() {
    await db.client!.query(`INSERT INTO candidate_portal_questions
      (id,candidate_id,application_id,job_id,job_title,request_id,question,choice_report,detected_at)
      VALUES ($1,$2,$3,$4,'Engineer',$5,$6,$7,now())`,
      [historical.id,candidate,ticket,job,run,question,JSON.stringify({question,choices:["Yes","No"]})]);
  }

  it("keeps the live question in the original workflow, then retains it after ticket removal for the current team",async()=>{
    await retain();
    expect(await previousPortalQuestions(owner)).toEqual([]);
    await db.client!.exec("UPDATE jobs SET is_active=false");
    expect(await previousPortalQuestions(owner)).toMatchObject([{question,choices:["Yes","No"],candidateId:candidate}]);
    await db.client!.exec("DELETE FROM browser_worker_queue_jobs; DELETE FROM applications; DELETE FROM jobs");
    expect(await previousPortalQuestions(owner)).toEqual([]);
    expect(await previousPortalQuestions(team)).toMatchObject([{question,choices:["Yes","No"],candidateId:candidate}]);
    expect(await profileHistoryQuestions(ae,candidate,[])).toMatchObject([{question,historical:true,jobId:job}]);
    await expect(approvePreviousPortalQuestion(owner,historical)).rejects.toMatchObject({status:409});
    await expect(approvePreviousPortalQuestion(team,{...historical,answer:"Maybe"})).rejects.toMatchObject({status:400});
    await expect(approvePreviousPortalQuestion(team,{...historical,candidateId:teammate})).rejects.toMatchObject({status:409});
    expect(await approvePreviousPortalQuestion(team,historical)).toEqual({approved:true});
    expect(await previousPortalQuestions(team)).toEqual([]);
    expect((await portalQuestionDesk(team)).onFile).toEqual([{id:historical.id,candidateName:"Synthetic candidate",question,jobTitle:"Engineer",approved:true}]);
    expect((await getApprovedApplicationAnswers(candidate,job,[question])).answers).toEqual({[question]:"Yes"});
    await expect(approvePreviousPortalQuestion(team,historical)).rejects.toMatchObject({status:409});
    expect((await db.client!.query("SELECT * FROM applications")).rows).toHaveLength(0);
    expect((await db.client!.query("SELECT * FROM browser_worker_queue_jobs")).rows).toHaveLength(0);
  });

  it("rechecks assignment and rejects attempted global writes at historical approval",async()=>{
    await retain();
    await db.client!.exec("UPDATE applications SET application_stage='closed'");
    await expect(approvePreviousPortalQuestion(owner,{...historical,applyGlobally:true})).rejects.toMatchObject({status:400});
    db.beforeSave = "UPDATE applications SET assigned_to_user_id=null";
    await expect(approvePreviousPortalQuestion(owner,historical)).rejects.toMatchObject({status:409});
    expect((await db.client!.query("SELECT * FROM candidate_application_facts")).rows).toEqual([]);
  });

  it("offers one explicit reset only when a fresh review hides a completed ATS answer stop", async () => {
    const client = db.client!;
    await client.exec(`
      ALTER TABLE browser_worker_queue_workers ADD COLUMN label text, ADD COLUMN last_seen_at timestamptz;
      ALTER TABLE browser_worker_submission_attempts ADD COLUMN id uuid, ADD COLUMN started_at timestamptz,
        ADD COLUMN receipt jsonb, ADD COLUMN external_reference text;
      INSERT INTO browser_worker_queue_handoffs VALUES ('${ticket}','review_handoff_pending','${ae}',now());
    `);
    const read = async () => (await client.query(`SELECT ${aiApplyDetails} AS activity FROM applications a
      ${aiApplyStateJoins()} ${aiApplyDetailsJoins} WHERE a.id=$1`, [ticket])).rows[0] as {
      activity: { canResetAnswerHandoff?: boolean };
    };
    // Do not short-circuit the two-minute answer check.
    expect((await read()).activity.canResetAnswerHandoff).toBe(false);
    await client.exec("UPDATE browser_worker_queue_jobs SET completed_at=now()-interval '3 minutes'");
    expect((await read()).activity).toMatchObject({ canResetAnswerHandoff: true, status: "routing_blocked",
      reason: "review_handoff_pending", requestId: null, routingEventId: null });
    for (const change of [
      "UPDATE browser_worker_queue_jobs SET status='leased', lease_expires_at=now()+interval '1 minute'",
      "UPDATE browser_worker_queue_jobs SET result='{\"reason\":\"human_verification_required\"}'",
      "UPDATE browser_worker_queue_jobs SET browser_policy=NULL",
      "UPDATE browser_worker_queue_jobs SET job_id=gen_random_uuid()",
      "UPDATE browser_worker_queue_jobs SET candidate_id=gen_random_uuid()",
      "UPDATE browser_worker_queue_handoffs SET created_at=now()-interval '4 minutes'",
      "UPDATE applications SET applied_at=now()",
      "UPDATE applications SET application_stage='ready_for_review'",
      "DELETE FROM browser_worker_queue_jobs",
      `INSERT INTO browser_worker_queue_routing_events VALUES (gen_random_uuid(),'${ticket}','manual_takeover','${ae}','manual:test',now())`,
      `INSERT INTO browser_worker_submission_attempts(application_id,request_id,status) VALUES ('${ticket}','${run}','submission_unknown')`,
    ]) {
      await client.exec("SAVEPOINT change_case");
      await client.exec(change);
      expect((await read()).activity?.canResetAnswerHandoff, change).not.toBe(true);
      await client.exec("ROLLBACK TO SAVEPOINT change_case");
    }
  });

  it("shows checking answers while matching and drafting, then releases the same ticket to its AE", async () => {
    const matcher = "ai_apply_answer_matcher", drafter = "ai_apply_answer_drafter";
    const setup = async () => {
      await db.client!.exec(`
        UPDATE browser_worker_queue_jobs SET completed_at=now();
        CREATE TABLE automation_controls(key text, enabled boolean, reason text, updated_by uuid, updated_at timestamptz);
        INSERT INTO automation_controls VALUES ('ai_apply_ticket_events',true),('ai_apply_agent_dispatcher',true);
        CREATE TABLE ai_apply_agent_settings (automation_id text PRIMARY KEY, mode text, max_calls_per_hour int DEFAULT 60);
        INSERT INTO ai_apply_agent_settings VALUES ('${matcher}','suggest'),('${drafter}','suggest');
        CREATE TABLE ai_apply_ticket_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid,
          candidate_id uuid, request_id text, event_type text, idempotency_key text, payload jsonb);
        CREATE UNIQUE INDEX ai_apply_ticket_events_idempotency_key_idx ON ai_apply_ticket_events(idempotency_key)
          WHERE idempotency_key IS NOT NULL;
        CREATE TABLE ai_apply_outbox (event_id uuid, automation_id text, status text, attempts int DEFAULT 0,
          locked_until timestamptz, next_attempt_at timestamptz DEFAULT now());
        INSERT INTO ai_apply_ticket_events VALUES ('${ticket}','${ticket}','${candidate}','${run}','worker_result_stored');
        INSERT INTO ai_apply_outbox VALUES ('${ticket}','${matcher}','pending');
      `);
      clearAutomationControlCache();
    };
    const state = async () => (await db.client!.query(`
      SELECT ai_state.status,${aiRunReasonSql} AS reason FROM applications a
      ${aiApplyStateJoins(await answerChecksEnabled())} WHERE a.id='${ticket}'`)).rows[0];
    try {
      vi.stubEnv("TALENTOS_OUTBOX_SCOPE", "answers");
      vi.stubEnv("AI_APPLY_AGENTS_ENABLED", "true");
      vi.stubEnv("AI_APPLY_TICKET_EVENTS_ENABLED", "true");
      await setup();
      expect(await state()).toEqual({ status: "checking_answers", reason: "checking_answers" });
      await sync();
      expect((await listAeAssist(ae, false)).answerTickets).toEqual([]);
      expect(await feed(ae, true)).toMatchObject({ total: 0 });
      await db.client!.exec(`
        UPDATE ai_apply_outbox SET status='done';
        INSERT INTO ai_apply_ticket_events VALUES ('${run}','${ticket}','${candidate}','${run}','agent_answer_matched');
        INSERT INTO ai_apply_outbox VALUES ('${run}','${drafter}','running',1,now()+interval '2 minutes');
      `);
      expect(await state()).toMatchObject({ status: "checking_answers" });
      expect(await feed(ae, true)).toMatchObject({ total: 0 });
      await db.client!.exec("UPDATE ai_apply_outbox SET status='done'");
      expect(await state()).toMatchObject({ status: "needs_human", reason: "missing_required_answers" });
      expect((await listAeAssist(ae, false)).answerTickets).toMatchObject([{ application_id: ticket, questions: [question] }]);
      expect(await feed(ae, true)).toMatchObject({ total: 1 });
      expect((await db.client!.query("SELECT * FROM candidate_application_facts")).rows).toEqual([]);
      for (const mutation of [
        "UPDATE ai_apply_outbox SET attempts=1, status='pending'",
        "UPDATE ai_apply_outbox SET status='failed'",
        "UPDATE ai_apply_agent_settings SET mode='off'",
        "UPDATE ai_apply_ticket_events SET request_id='other'",
        "UPDATE ai_apply_ticket_events SET candidate_id=gen_random_uuid()",
        "UPDATE browser_worker_queue_jobs SET completed_at=now()-interval '3 minutes'",
        "UPDATE browser_worker_queue_jobs SET browser_policy='{\"kind\":\"linkedin_easy_apply\"}'",
        "INSERT INTO automation_controls VALUES ('ai_apply_pause_all',true)",
      ]) {
        await db.client!.exec(`SAVEPOINT trial; UPDATE ai_apply_outbox SET status='pending',attempts=0; ${mutation}`);
        clearAutomationControlCache();
        expect(await state(), mutation).toMatchObject({ status: "needs_human" });
        await db.client!.exec("ROLLBACK TO trial");
      }
    } finally {
      clearAutomationControlCache();
      vi.stubEnv("TALENTOS_OUTBOX_SCOPE", undefined);
      vi.stubEnv("AI_APPLY_AGENTS_ENABLED", undefined);
      vi.stubEnv("AI_APPLY_TICKET_EVENTS_ENABLED", undefined);
    }
  });

  it("opens an accepted draft without saving and learns only after its AE confirms the candidate answer", async () => {
    await openDraft();
    expect(await savedDraftFacts()).toEqual([]);
    expect(await saveDraft()).toEqual({ approved: true });
    expect(await savedDraftFacts()).toEqual([{ candidate_id: candidate, answer_value: "Evening", reviewed_by_user_id: ae }]);
    expect((await db.client!.query("SELECT * FROM browser_worker_submission_attempts")).rows).toEqual([]);
  });

  it("saves an explicit shared age choice and offers it for staff review on an exact new question", async () => {
    const label = "This position requires employees to be at least 18 years of age. Are you 18 or older?";
    const result = JSON.stringify({reason:"missing_required_answers",missingQuestions:[label],
      missingQuestionChoices:[{question:label,choices:["Yes","No"]}]});
    await db.client!.query("UPDATE browser_worker_queue_jobs SET result=$1::jsonb", [result]);
    const input = {question:label, answer:"Yes", valueType:"option", runId:run, applyGlobally:true};
    await expect(approveAiTicketAnswer(ticket,ae,input,undefined,undefined,true)).rejects.toMatchObject({status:400});
    await expect(approveAiTicketAnswer(ticket,ae,{...input,answer:"Sometimes"})).rejects.toMatchObject({status:400});
    await expect(approveAiTicketAnswer(ticket,ae,input)).resolves.toMatchObject({approved:true,globalApplied:true});
    expect((await db.client!.query("SELECT action,answer_value FROM global_application_answer_events")).rows)
      .toEqual([{action:"created",answer_value:"Yes"}]);
    const another = "a0000000-0000-4000-8000-000000000099";
    await db.client!.exec(`INSERT INTO candidates VALUES ('${another}','Another');
      UPDATE applications SET candidate_id='${another}'; UPDATE browser_worker_queue_jobs SET candidate_id='${another}'`);
    const suggested = [{question:label,valueType:"option",answer:"Yes"}];
    expect(await getAiTicketQuestions(ticket,ae)).toMatchObject({questions:[label],reusableAnswers:suggested});
    expect((await getAiTicketQuestionsForApplications([ticket],ae)).get(ticket)?.reusableAnswers).toEqual(suggested);
    expect((await getApprovedApplicationAnswers(another,job,[label])).answers).toEqual({});
    await db.client!.query("UPDATE browser_worker_queue_jobs SET result=$1::jsonb",[result.replace('"Yes"','"Other"')]);
    expect((await getAiTicketQuestions(ticket,ae)).reusableAnswers).toBeUndefined();
    await db.client!.query("UPDATE browser_worker_queue_jobs SET result=$1::jsonb",[result]);
    await approveAiTicketAnswer(ticket,ae,{...input,answer:"No",applyGlobally:false},undefined,undefined,true);
    expect((await getApprovedApplicationAnswers(another,job,[label])).answers).toEqual({[label]:"No"});
    await db.client!.exec("UPDATE browser_worker_queue_jobs SET completed_at=now()+interval '1 minute'");
    expect((await getAiTicketQuestions(ticket,ae)).reusableAnswers).toBeUndefined();
  });

  it("rechecks accepted draft evidence under lock before sharing a reviewed draft", async () => {
    await openDraft();
    const share = () => approveAiTicketAnswer(ticket,ae,{question:draftQuestion,answer:"Evening",valueType:"text",
      runId:run,answerDraftId,applyGlobally:true});
    await db.client!.exec("SAVEPOINT old_source; UPDATE candidate_submission_records SET approved_at=null,dismissed_at=now()");
    await expect(share()).rejects.toMatchObject({status:409});
    expect((await db.client!.query("SELECT * FROM global_application_answers")).rows).toEqual([]);
    await db.client!.exec("ROLLBACK TO old_source");
    expect(await share()).toMatchObject({approved:true,globalApplied:true});
  });

  it.each([
    ["revoked history", "UPDATE candidate_submission_records SET approved_at=null,dismissed_at=now()"],
    ["different AE", `UPDATE ai_apply_agent_suggestions SET decided_by='${teammate}'`],
    ["different candidate", `UPDATE ai_apply_agent_suggestions SET candidate_id='${teammate}'`],
    ["different run", `UPDATE ai_apply_agent_suggestions SET source_request_id='${ticket}'`],
  ])("rejects a draft whose evidence changed between acceptance and saving (%s)", async (_, change) => {
    await openDraft();
    await db.client!.exec(change);
    await expect(saveDraft()).rejects.toMatchObject({ status: 409 });
    expect(await savedDraftFacts()).toEqual([]);
  });

  it.each([{ answerDraftId: "invalid" }, { applyGlobally: true }])("refuses invalid draft scope %j", async input => {
    await openDraft();
    await expect(saveDraft(input)).rejects.toMatchObject({ status: 400 });
    expect(await savedDraftFacts()).toEqual([]);
  });

  it("deduplicates retries, links straight to the assigned AE form, and retires an approved question", async () => {
    expect(await aiNoticeMembership(ae)).toEqual([candidate]);
    await sync();
    await sync();
    expect(await feed(ae, true)).toMatchObject({ total: 1, notifications: [{
      title: "Answer needed · Synthetic candidate · A#123", body: expect.stringContaining(question),
      link: aiApplyAnswerHref(candidate, ticket, question),
    }] });
    expect(await feed(teammate)).toMatchObject({ total: 0 });
    expect((await listAeAssist(ae, false)).answerTickets).toMatchObject([{ application_id: ticket, questions: [question] }]);
    expect((await listAeAssist(teammate, false)).answerTickets).toEqual([]);
    expect(await approve()).toEqual({ approved: true });
    expect((await db.client!.query("SELECT candidate_id,answer_value,reviewed_by_user_id FROM candidate_application_facts")).rows)
      .toEqual([{ candidate_id: candidate, answer_value: true, reviewed_by_user_id: ae }]);
    expect(await feed(ae, true)).toMatchObject({ total: 0 });
    expect(await feed(ae)).toMatchObject({ notifications: [{ title: "Answers approved · Synthetic candidate · A#123" }] });
    expect((await listAeAssist(ae, false)).answerTickets).toEqual([]);
  });

  it("moves the question on reassignment, including when the new AE is already on the team", async () => {
    await sync();
    await db.client!.exec(`UPDATE applications SET assigned_to_user_id='${teammate}'`);
    expect(await feed(ae)).toMatchObject({ total: 0 });
    expect(await feed(teammate)).toMatchObject({ total: 1, notifications: [{ body: expect.stringContaining(question) }] });
    await db.client!.exec(`UPDATE applications SET assigned_to_user_id='${ae}'`);
    expect(await feed(teammate)).toMatchObject({ total: 0 });
  });

  it("does not send an alert if the AE changes while the answer is being checked", async () => {
    db.beforeWrite = `UPDATE applications SET assigned_to_user_id='${teammate}'`;
    await sync();
    expect((await db.client!.query("SELECT * FROM notifications")).rows).toEqual([]);
    expect(await feed(teammate)).toMatchObject({ total: 1 });
  });

  it("blocks the previous AE from saving an answer after a concurrent reassignment", async () => {
    db.beforeSave = `UPDATE applications SET assigned_to_user_id='${teammate}'`;
    await expect(approve()).rejects.toMatchObject({ status: 409 });
    expect((await db.client!.query("SELECT * FROM candidate_application_facts")).rows).toEqual([]);
    expect(await feed(teammate)).toMatchObject({ total: 1 });
  });

  it("leaves unassigned questions claimable and hides the previous team link after assignment", async () => {
    await db.client!.exec("UPDATE applications SET assigned_to_user_id=null");
    await sync();
    expect(await feed(teammate)).toMatchObject({ total: 1 });
    const [unassigned] = (await listAeAssist(teammate, false)).answerTickets;
    expect(unassigned.assigned_to_user_id).toBeNull();
    expect(unassigned).not.toHaveProperty("questions");
    await db.client!.exec(`UPDATE applications SET assigned_to_user_id='${ae}'`);
    expect(await feed(teammate)).toMatchObject({ total: 0 });
    expect(await feed(ae)).toMatchObject({ total: 1 });
  });

  it("excludes an inactive assignee and keeps popup takeover on the normal team desk", async () => {
    await db.client!.exec(`UPDATE profiles SET is_active=false WHERE user_id='${ae}'`);
    expect(await aiNoticeMembership(ae)).toEqual([]);
    await db.client!.exec(`UPDATE profiles SET is_active=true;
      UPDATE browser_worker_queue_jobs SET result='{"reason":"application_popup_blocked","missingQuestions":[]}'`);
    await sync();
    expect(await feed(ae)).toMatchObject({ total: 0 });
    expect(await feed(teammate)).toMatchObject({ total: 1, notifications: [{ body: expect.stringContaining("safely close a popup") }] });
  });
});
