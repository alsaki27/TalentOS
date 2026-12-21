import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const testDb = vi.hoisted(() => ({ client: null as Client | null, actorId: "", recoveryCalls: 0 }));
vi.mock("@/server/db/neon", () => ({
  queryOne: async (sql: string, values: unknown[] = []) => (await testDb.client!.query(sql, values)).rows[0] ?? null,
  query: async (sql: string, values: unknown[] = []) => (await testDb.client!.query(sql, values)).rows,
  execute: async (sql: string, values: unknown[] = []) => testDb.client!.query(sql, values),
  sql: () => ({ transaction: async (build: (tx: { query: (sql: string, values?: unknown[]) => { sql: string; values: unknown[] } }) => Array<{ sql: string; values: unknown[] }>) => {
    const statements = build({ query: (sql, values = []) => ({ sql, values }) });
    await testDb.client!.query("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push((await testDb.client!.query(statement.sql, statement.values)).rows);
      await testDb.client!.query("COMMIT");
      return results;
    } catch (error) {
      await testDb.client!.query("ROLLBACK");
      throw error;
    }
  } }),
}));
vi.mock("@/server/services/aiApplyStaffNotifications", () => ({ deliverAiApplyStaffNotices: vi.fn(async () => undefined) }));
vi.mock("@/server/services/aiApplyStaffRecovery", () => ({ afterAiAnswerApproval: vi.fn(async () => { testDb.recoveryCalls++; }) }));
vi.mock("@/lib/ai/emailTriage", () => ({ triageEmail: vi.fn(async () => ({ relevant: false, category: "other", confidence: 0.2,
  matchedApplicationId: null, suggestedStatus: null, needsReply: false, summary: "Synthetic reply does not change email status." })) }));
vi.mock("@/lib/ai/routing", () => ({
  assertNotTruncated: vi.fn(),
  callWithUsageTracking: vi.fn(async (_automationId: string, _context: unknown,
    invoke: (provider: { send: () => Promise<unknown> }) => Promise<string>) => ({
      result: await invoke({ send: async () => ({ content: [{ type: "text", text: JSON.stringify({
        answers: [{ questionKey: "worker-question-0", value: "Eastern time", valueKind: "text",
          quote: "I can work Eastern time.", confidence: 0.99 }], unanswered: [],
      }) }], stopReason: "end_turn" }) }),
      providerName: "mock", model: "synthetic-fixture", inputTokens: 0, outputTokens: 0,
    })),
}));

import { bindCandidateQuestionReply, approveCandidateReplySuggestion } from "@/server/services/aiApplyAgents/candidateQuestionLoop";
import { triageStoredMessage } from "@/server/services/gmailSyncService";
import { AI_APPLY_OUTBOX_HANDLERS, dispatchAiApplyOutbox } from "@/server/services/aiApplyAgents/aiApplyOutboxDispatcher";
import { getAiTicketQuestions, isAiRunAnswerSetReady } from "@/server/services/aiApplyTicketAnswers";

const url = process.env.AI_APPLY_TICKET_TEST_DB;
const schema = `candidate_reply_${randomUUID().replaceAll("-", "")}`;

describe.skipIf(!url)("candidate reply Gmail-sync loop (disposable loopback PostgreSQL)", () => {
  const candidate = randomUUID();
  const application = randomUUID();
  const job = randomUUID();
  const request = randomUUID();
  const replyEmail = randomUUID();
  const writerSuggestion = randomUUID();
  const actor = randomUUID();
  const question = "Which time zone can you work?";
  const body = "I can work Eastern time.";

  beforeAll(async () => {
    if (!url || new URL(url).hostname !== "127.0.0.1") throw new Error("A disposable loopback PostgreSQL database is required");
    testDb.client = new Client({ connectionString: url });
    await testDb.client.connect();
    await testDb.client.query(`CREATE SCHEMA ${schema}; SET search_path=${schema};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY, role text, is_active boolean NOT NULL DEFAULT true);
      CREATE TABLE candidates(id uuid PRIMARY KEY, name text NOT NULL, email text NOT NULL, phone text, linkedin_url text, github_url text, portfolio_url text);
      CREATE TABLE jobs(id uuid PRIMARY KEY, is_active boolean NOT NULL, apply_url text, source_url text, title text, company text, company_website text);
      CREATE TABLE applications(id uuid PRIMARY KEY, candidate_id uuid NOT NULL, job_id uuid NOT NULL, applied_at timestamptz,
        ae_applied_at timestamptz, application_stage text, ae_stage text, assigned_to_user_id uuid, status text DEFAULT 'ready_for_application');
      CREATE TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY, application_id uuid NOT NULL, candidate_id uuid NOT NULL,
        job_id uuid NOT NULL, job_url text NOT NULL, queue_lane text NOT NULL, status text NOT NULL, result jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz NOT NULL DEFAULT now(), browser_policy jsonb);
      CREATE TABLE browser_worker_queue_routing_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid NOT NULL,
        reason text NOT NULL, requested_by uuid, created_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE ai_automations(id text PRIMARY KEY);
      CREATE TABLE ai_apply_agent_settings(automation_id text PRIMARY KEY REFERENCES ai_automations(id), mode text NOT NULL,
        auto_min_confidence numeric, max_calls_per_hour integer NOT NULL DEFAULT 60);
      CREATE TABLE ai_apply_agent_runs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), automation_id text NOT NULL,
        application_id uuid, candidate_id uuid, mode text NOT NULL, prompt_version text NOT NULL, outcome text NOT NULL,
        confidence numeric, summary jsonb NOT NULL DEFAULT '{}', provider text, model text, input_tokens integer,
        output_tokens integer, latency_ms integer, created_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE ai_apply_agent_suggestions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), run_id uuid, automation_id text NOT NULL,
        application_id uuid NOT NULL, candidate_id uuid NOT NULL, source_request_id uuid, source_email_communication_id uuid,
        source_question_index smallint, kind text NOT NULL, payload jsonb NOT NULL, evidence jsonb NOT NULL DEFAULT '{}',
        status text NOT NULL DEFAULT 'proposed', decided_by uuid, decided_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE ai_apply_ticket_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid NOT NULL,
        candidate_id uuid NOT NULL, request_id text, stage text NOT NULL, event_type text NOT NULL, actor_type text NOT NULL,
        actor_id uuid, automation_id text, payload jsonb NOT NULL DEFAULT '{}', idempotency_key text, created_at timestamptz NOT NULL DEFAULT now());
      CREATE UNIQUE INDEX ai_apply_ticket_events_idempotency_key_idx ON ai_apply_ticket_events(idempotency_key) WHERE idempotency_key IS NOT NULL;
      CREATE TABLE ai_apply_outbox(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_id uuid NOT NULL REFERENCES ai_apply_ticket_events(id),
        automation_id text NOT NULL REFERENCES ai_automations(id), status text NOT NULL DEFAULT 'pending', attempts integer NOT NULL DEFAULT 0,
        next_attempt_at timestamptz NOT NULL DEFAULT now(), last_error_code text, locked_until timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(event_id,automation_id));
      CREATE TABLE ai_apply_candidate_question_sends(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), suggestion_id uuid NOT NULL,
        application_id uuid NOT NULL, candidate_id uuid NOT NULL, request_id uuid NOT NULL, question_index smallint NOT NULL,
        state text NOT NULL, body_sha256 char(64) NOT NULL, sent_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE(request_id,question_index));
      CREATE TABLE ai_apply_candidate_question_threads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid NOT NULL,
        candidate_id uuid NOT NULL, request_id uuid NOT NULL, gmail_thread_id text NOT NULL, email_communication_id uuid NOT NULL,
        question_index smallint NOT NULL, created_by uuid NOT NULL, active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now());
      CREATE UNIQUE INDEX ai_apply_question_reply_message_once_idx ON ai_apply_candidate_question_threads(candidate_id,application_id,request_id,email_communication_id,question_index) WHERE email_communication_id IS NOT NULL;
      CREATE UNIQUE INDEX ai_apply_question_active_binding_once_idx ON ai_apply_candidate_question_threads(application_id,candidate_id,request_id,question_index) WHERE active=true;
      CREATE TABLE email_communications(id uuid PRIMARY KEY, candidate_id uuid, integration_account_id uuid, gmail_message_id text NOT NULL,
        gmail_thread_id text, direction text NOT NULL, from_email text, to_emails text[], subject text, snippet text, body_text text,
        body_html text, sent_at timestamptz NOT NULL, ai_relevant boolean, ai_category text, ai_confidence numeric, ai_summary text,
        ai_matched_application_id uuid, needs_reply boolean, replied_at timestamptz, response_due_at timestamptz,
        workflow_state text, ai_evidence jsonb, triaged_at timestamptz, suppression_reason text, suppression_rule text);
      CREATE TABLE gmail_sender_rules(sender_email text, sender_domain text, sender_class text, creates_tasks boolean, can_change_stage boolean);
      CREATE TABLE ai_apply_answer_match_decisions(suggestion_id uuid, match_index smallint, source_type text, source_id uuid,
        decided_by uuid, decided_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(suggestion_id,match_index));
    `);
    // Install the current base's fail-closed automation gate, then enable only
    // ticket-event recording for this synthetic reply-loop test.
    await testDb.client.query(await (await import("node:fs/promises")).readFile("sql/neon_fixes/182_automation_controls.sql", "utf8"));
    await testDb.client.query("UPDATE automation_controls SET enabled=true WHERE key='ai_apply_ticket_events'");
    await testDb.client.query(await (await import("node:fs/promises")).readFile("sql/neon_fixes/136_candidate_application_facts.sql", "utf8"));
    await testDb.client.query("INSERT INTO profiles(user_id,role) VALUES($1,'application_engineer')", [actor]);
    await testDb.client.query("INSERT INTO candidates(id,name,email) VALUES($1,'Sam Rivera','sam@candidate.local.test')", [candidate]);
    await testDb.client.query("INSERT INTO jobs(id,is_active,apply_url,source_url,title,company) VALUES($1,true,'https://www.linkedin.com/jobs/view/12345','https://www.linkedin.com/jobs/view/12345','Quality Systems Analyst','Morrow Peak Instruments')", [job]);
    await testDb.client.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,assigned_to_user_id,status)
      VALUES($1,$2,$3,'ready_for_application',$4,'ready_for_application')`, [application,candidate,job,actor]);
    await testDb.client.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,job_url,queue_lane,status,result)
      VALUES($1,$2,$3,$4,'https://www.linkedin.com/jobs/view/12345','ai_apply','needs_human',$5::jsonb)`,
      [request,application,candidate,job,JSON.stringify({ status:"needs_human",reason:"missing_required_answers",missingQuestions:[question] })]);
    await testDb.client.query("INSERT INTO ai_automations(id) VALUES('ai_apply_fact_reply_parser')");
    await testDb.client.query("INSERT INTO ai_apply_agent_settings(automation_id,mode,auto_min_confidence,max_calls_per_hour) VALUES('ai_apply_fact_reply_parser','suggest',0.95,60)");
    await testDb.client.query(`INSERT INTO ai_apply_agent_suggestions(id,automation_id,application_id,candidate_id,source_request_id,
      source_question_index,kind,payload,evidence,status,decided_by)
      VALUES($1,'ai_apply_fact_request_writer',$2,$3,$4,0,'candidate_fact_request','{}','{}','accepted',$5)`,
      [writerSuggestion,application,candidate,request,actor]);
    await testDb.client.query(`INSERT INTO ai_apply_candidate_question_sends(suggestion_id,application_id,candidate_id,request_id,question_index,
      state,body_sha256,sent_by) VALUES($1,$2,$3,$4,0,'sent',repeat('a',64),$5)`,
      [writerSuggestion,application,candidate,request,actor]);
    await testDb.client.query(`INSERT INTO email_communications(id,candidate_id,integration_account_id,gmail_message_id,gmail_thread_id,
      direction,from_email,to_emails,subject,snippet,body_text,sent_at)
      VALUES($1,$2,$3,'synthetic-gmail-message-1','synthetic-gmail-thread-1','inbound','sam@candidate.local.test',
        ARRAY['talentos-local@shared.local.test'],'Re: application question',
        'I can work Eastern time.','I can work Eastern time.',now())`, [replyEmail,candidate,randomUUID()]);
    testDb.actorId = actor;
  });

  afterAll(async () => {
    if (testDb.client) {
      await testDb.client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await testDb.client.end();
    }
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("binds a synthetic candidate reply, Gmail-triages idempotently, parses through mock outbox, and learns only after AE approval", async () => {
    vi.stubEnv("DATABASE_URL", `${url}?options=-csearch_path%3D${schema}`);
    vi.stubEnv("AI_APPLY_TICKET_EVENTS_ENABLED", "true");
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ROLLOUT", "all");
    vi.stubEnv("AI_PROVIDER", "mock");
    const network = vi.fn(async () => { throw new Error("External network calls are forbidden in this synthetic test."); });
    vi.stubGlobal("fetch", network);
    const baseUrl = process.env.DATABASE_URL;
    expect(baseUrl).toContain(schema);

    expect(await bindCandidateQuestionReply({ applicationId:application,requestId:request,questionIndex:0,
      emailCommunicationId:replyEmail,viewerId:actor,canManage:false })).toMatchObject({ bound:true,duplicate:false });

    // This is the synthetic DB-injection boundary: tests seed a candidate-origin communication row,
    // then call the same stored-message Gmail triage entrypoint. No Google host or live mailbox is used.
    await triageStoredMessage(replyEmail,"synthetic-local-token");
    await triageStoredMessage(replyEmail,"synthetic-local-token");
    const sourceEvents = await testDb.client!.query(`SELECT count(*)::int AS count FROM ai_apply_ticket_events
      WHERE event_type='candidate_reply_ingested' AND request_id=$1`, [replyEmail]);
    const sourceOutbox = await testDb.client!.query(`SELECT count(*)::int AS count FROM ai_apply_outbox o
      JOIN ai_apply_ticket_events e ON e.id=o.event_id WHERE e.event_type='candidate_reply_ingested' AND e.request_id=$1
        AND o.automation_id='ai_apply_fact_reply_parser'`, [replyEmail]);
    expect(sourceEvents.rows[0].count).toBe(1);
    expect(sourceOutbox.rows[0].count).toBe(1);
    const sourcePayload = await testDb.client!.query(`SELECT payload FROM ai_apply_ticket_events
      WHERE event_type='candidate_reply_ingested' AND request_id=$1`, [replyEmail]);
    expect(sourcePayload.rows[0].payload.questionRequestId).toBe(request);

    let handlerError: string | null = null;
    const handlers = { ...AI_APPLY_OUTBOX_HANDLERS, ai_apply_fact_reply_parser: async (item: Parameters<NonNullable<typeof AI_APPLY_OUTBOX_HANDLERS.ai_apply_fact_reply_parser>>[0]) => {
      try { return await AI_APPLY_OUTBOX_HANDLERS.ai_apply_fact_reply_parser!(item); }
      catch (error) { handlerError = error instanceof Error ? error.message : String(error); throw error; }
    } };
    const dispatched = await dispatchAiApplyOutbox({ budget:1,handlers });
    expect(dispatched,handlerError ?? undefined).toMatchObject({ claimed:1,done:1,skipped:0,retried:0,failed:0 });
    const parserSuggestion = (await testDb.client!.query(`SELECT id,source_request_id,source_email_communication_id,source_question_index,
      status,payload FROM ai_apply_agent_suggestions WHERE automation_id='ai_apply_fact_reply_parser'`)).rows[0];
    expect(parserSuggestion).toMatchObject({ source_request_id:request,source_email_communication_id:replyEmail,
      source_question_index:0,status:"proposed" });
    expect(parserSuggestion.payload).toMatchObject({ answers:[{ questionKey:"worker-question-0",value:"Eastern time" }],unanswered:[] });
    expect((await getAiTicketQuestions(application)).questions).toEqual([question]);

    testDb.recoveryCalls = 0;
    const first = await approveCandidateReplySuggestion({ suggestionId:parserSuggestion.id,viewerId:actor,canManage:false });
    expect(first).toEqual({ approved:true,idempotent:false });
    const learned = await testDb.client!.query(`SELECT source_kind,source_ref,answer_value FROM candidate_application_facts
      WHERE candidate_id=$1 AND question=$2 AND review_state='approved'`, [candidate,question]);
    expect(learned.rows).toEqual([{ source_kind:"candidate_attested",source_ref:`candidate-reply:${replyEmail}`,answer_value:"Eastern time" }]);
    expect(testDb.recoveryCalls).toBe(1);
    expect(network).not.toHaveBeenCalled();
    expect(await isAiRunAnswerSetReady(application, request)).toBe(true);

    const retry = await approveCandidateReplySuggestion({ suggestionId:parserSuggestion.id,viewerId:actor,canManage:false });
    expect(retry).toEqual({ approved:true,idempotent:true });
    expect(testDb.recoveryCalls).toBe(1);
    await testDb.client!.query("UPDATE ai_apply_candidate_question_threads SET request_id=gen_random_uuid() WHERE email_communication_id=$1", [replyEmail]);
    expect(await isAiRunAnswerSetReady(application, request)).toBe(false);
    expect((await testDb.client!.query(`SELECT status FROM ai_apply_outbox WHERE event_id IN
      (SELECT id FROM ai_apply_ticket_events WHERE event_type='candidate_reply_ingested' AND request_id=$1)`, [replyEmail])).rows)
      .toEqual([{ status:"done" }]);
  });
});
