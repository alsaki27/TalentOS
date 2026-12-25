import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const url = process.env.AI_APPLY_TICKET_TEST_DB ?? "";
const enabled = url !== "" && new URL(url).hostname === "127.0.0.1";
const db = vi.hoisted(() => ({ client: null as any, mode: "shadow" }));
const execute = (text: string, values?: unknown[]) => db.client.query(text, values);
vi.mock("@/server/db/neon", () => ({
  query: async (text: string, values?: unknown[]) => (await execute(text, values)).rows,
  queryOne: async (text: string, values?: unknown[]) => (await execute(text, values)).rows[0] ?? null,
}));
vi.mock("@/server/services/candidateApplicationFactsService", () => ({ listCandidateApplicationFacts: async () => [] }));
vi.mock("@/server/services/aiApplyEnrollment", () => ({ hasAiApplyEnrollment: () => true, aiApplyEnrollmentSql: () => "true" }));
vi.mock("@/server/services/automationControls", () => ({ refreshAutomationSnapshot: async () => undefined }));
vi.mock("@/server/services/aiApplyAgents/aiApplyAgentSettings", () => ({
  getAiApplyAgentSetting: async () => ({ mode: db.mode, max_calls_per_hour: 30 }) }));
import { runAnswerAuditSweep } from "@/server/services/aiApplyAgents/answerAuditorService";
import { listAiApplySuggestionDesk } from "@/server/services/aiApplyAgents/aiApplySuggestionDesk";

describe.skipIf(!enabled)("answer audit on PostgreSQL", () => {
  const schema = `audit_${process.pid}`, id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const person = id(1), ticket = id(2), first = id(3), second = id(4), staff = id(5);
  const fact = (key: string, revision: number, value: string, ago: string) => db.client.query(
    `INSERT INTO candidate_application_facts VALUES ($1,$2,$3,null,'Work','Q','text','known',$4::jsonb,'approved',now()-$5::interval)`,
    [key, person, revision, JSON.stringify(value), ago]);
  beforeAll(async () => {
    vi.stubEnv("AI_APPLY_AGENTS_ENABLED", "true");
    db.client = new pg.Client({ connectionString: url });
    await db.client.connect();
    await db.client.query(`CREATE SCHEMA ${schema}; SET search_path=${schema};
      CREATE TABLE candidates(id uuid,name text,status text,pipeline_stage text);
      CREATE TABLE jobs(id uuid,title text,company text,is_active boolean,apply_url text,source_url text,listing_platform_id text);
      CREATE TABLE applications(id uuid,candidate_id uuid,job_id uuid,app_number int,applied_at timestamptz,ae_applied_at timestamptz,
        assigned_to_user_id uuid,updated_at timestamptz,application_stage text,ae_stage text,status text);
      CREATE TABLE ai_automations(id text,label text);
      CREATE TABLE browser_worker_queue_jobs(id uuid,application_id uuid,job_id uuid,candidate_id uuid,job_url text,queue_lane text,status text,
        result jsonb,created_at timestamptz,completed_at timestamptz,browser_policy jsonb);
      CREATE TABLE ai_apply_agent_runs(automation_id text,candidate_id uuid,mode text,outcome text,created_at timestamptz,summary jsonb);
      CREATE TABLE ai_apply_agent_suggestions(id uuid,automation_id text,application_id uuid,candidate_id uuid,source_request_id uuid,
        source_question_index int,kind text,status text,payload jsonb,evidence jsonb,created_at timestamptz DEFAULT now());
      CREATE TABLE candidate_application_facts(id uuid,candidate_id uuid,revision int,job_id uuid,section text,question text,value_kind text,
        disposition text,answer_value jsonb,review_state text,reviewed_at timestamptz,
        question_key text,source_kind text,source_ref text,revoked_at timestamptz,expires_at timestamptz);
      CREATE TABLE candidate_submission_records(id uuid,candidate_id uuid,application_fact_id uuid,application_fact_revision int,approved_at timestamptz,
        dismissed_at timestamptz,field_type text,question text,answer text);
      CREATE TABLE browser_worker_queue_routing_events(application_id uuid,reason text,created_at timestamptz);`);
    await db.client.query("INSERT INTO candidates(id,name) VALUES($1,'Sample')", [person]);
    await db.client.query("INSERT INTO jobs(id,title,company,is_active) VALUES($1,'Engineer','Sample',true)", [id(6)]);
    await db.client.query("INSERT INTO applications(id,candidate_id,job_id,assigned_to_user_id,updated_at) VALUES($1,$2,$3,$4,now())", [ticket, person, id(6), staff]);
    await db.client.query("INSERT INTO ai_automations VALUES('ai_apply_answer_auditor','Auditor')");
  });
  beforeEach(() => db.client.query("TRUNCATE ai_apply_agent_runs,ai_apply_agent_suggestions,candidate_application_facts"));
  afterAll(async () => { await db.client.query(`DROP SCHEMA ${schema} CASCADE`); await db.client.end(); });

  const ran = (mode: string, outcome: string, ago: string) => db.client.query(
    "INSERT INTO ai_apply_agent_runs VALUES('ai_apply_answer_auditor',$1,$2,$3,now()-$4::interval)", [person, mode, outcome, ago]);
  const due = async (mode: string) => { db.mode = mode; return (await runAnswerAuditSweep()).checked; };

  it("retries a failed check, starts over in Suggest, and otherwise waits for a new answer", async () => {
    await fact(first, 1, "Yes", "3 days");
    expect(await due("shadow")).toBe(1);
    await ran("shadow", "route_error", "5 minutes");
    expect(await due("shadow")).toBe(0);
    await db.client.query("UPDATE ai_apply_agent_runs SET created_at=now()-interval '2 hours'");
    expect(await due("shadow")).toBe(1);
    await ran("shadow", "ok", "2 days");
    await db.client.query("DELETE FROM ai_apply_agent_runs WHERE outcome='route_error'");
    expect(await due("shadow")).toBe(0);
    expect(await due("suggest")).toBe(1);
    await fact(second, 1, "No", "1 minute");
    expect(await due("shadow")).toBe(1);
  });

  it("repeats a check whose second opinion never came, an hour later", async () => {
    await fact(first, 1, "Yes", "3 days");
    await ran("suggest", "ok", "10 minutes");
    await db.client.query(`UPDATE ai_apply_agent_runs SET summary='{"verification":"unavailable"}'`);
    expect(await due("suggest")).toBe(0);
    await db.client.query("UPDATE ai_apply_agent_runs SET created_at=now()-interval '2 hours'");
    expect(await due("suggest")).toBe(1);
    await db.client.query(`UPDATE ai_apply_agent_runs SET summary='{"verification":"agreed"}'`);
    expect(await due("suggest")).toBe(0);
  });

  it("drops a finding from the desk once either answer changes", async () => {
    await fact(first, 1, "Yes", "1 day");
    await fact(second, 1, "No", "1 day");
    await db.client.query(`INSERT INTO ai_apply_agent_suggestions(id,automation_id,application_id,candidate_id,kind,status,payload,evidence)
      VALUES($1,'ai_apply_answer_auditor',$2,$3,'answer_audit_flag','proposed',$4,'{}')`, [id(7), ticket, person,
      JSON.stringify({ code: "contradicts_answer", answerId: first, revision: 1, againstId: second, againstRevision: 1 })]);
    expect(await listAiApplySuggestionDesk(staff, false)).toHaveLength(1);
    await fact(second, 2, "Yes", "1 second");
    expect(await listAiApplySuggestionDesk(staff, false)).toHaveLength(0);
  });
});
