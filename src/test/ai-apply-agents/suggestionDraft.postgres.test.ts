import { createRequire } from "node:module";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { decideAiApplySuggestionForViewer, listAiApplySuggestionDesk } from "@/server/services/aiApplyAgents/aiApplySuggestionDesk";
import { loadApprovedHistory } from "@/server/services/aiApplyAgents/answerMemory";
import { prepareAnswerRetrieval } from "@/server/services/aiApplyAgents/retrieveAnswerEvidence";

// Only ever connect to an in-memory database. AI_APPLY_PGLITE_PATH points at
// a local @electric-sql/pglite installation, not a database connection string.
const localPostgres = process.env.AI_APPLY_PGLITE_PATH;
const db = vi.hoisted(() => ({ client: null as null | {
  exec: (sql: string) => Promise<unknown>;
  query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; affectedRows: number }>;
  close: () => Promise<void>;
} }));
vi.mock("@/server/db/neon", () => ({
  query: async (sql: string, params: unknown[]) => (await db.client!.query(sql, params)).rows,
  execute: async (sql: string, params: unknown[]) => ({ rowCount: (await db.client!.query(sql, params)).affectedRows }),
}));

const actor = "10000000-0000-4000-8000-000000000001";
const candidate = "10000000-0000-4000-8000-000000000002";
const job = "10000000-0000-4000-8000-000000000003";
const application = "10000000-0000-4000-8000-000000000004";
const request = "10000000-0000-4000-8000-000000000005";
const fact = "10000000-0000-4000-8000-000000000006";
const suggestion = "10000000-0000-4000-8000-000000000007";
const other = "10000000-0000-4000-8000-000000000008";
const proposal = { viewerId: actor, suggestionId: suggestion, canManage: false, decision: "accepted" as const };
const source = { type: "submission_history", ref: `history:${fact}:1`, quote: "TypeScript" };
const draft = { question: "What programming language do you use?", proposedValue: "TypeScript",
  valueKind: "text", needsCandidate: false, sources: [source] };

async function setFactCitation(ref: string) {
  await db.client!.query(`UPDATE ai_apply_agent_suggestions SET
    payload=jsonb_set(payload,'{sources,0}',$1::jsonb),evidence=jsonb_set(evidence,'{sources,0}',$1::jsonb)`,
  [JSON.stringify({ type: "fact", ref, quote: "TypeScript" })]);
}

describe.skipIf(!localPostgres)("answer draft freshness in local PostgreSQL", () => {
  beforeAll(async () => {
    const { PGlite } = createRequire(import.meta.url)(localPostgres!);
    db.client = new PGlite();
    await db.client!.exec(`
      CREATE TABLE ai_automations (id text, label text);
      CREATE TABLE candidates (id uuid, name text, status text, pipeline_stage text);
      CREATE TABLE jobs (id uuid, title text, company text, apply_url text, source_url text, is_active boolean);
      CREATE TABLE applications (id uuid, candidate_id uuid, job_id uuid, assigned_to_user_id uuid, app_number int,
        status text, application_stage text, ae_stage text, applied_at timestamptz, ae_applied_at timestamptz);
      CREATE TABLE ai_apply_agent_suggestions (id uuid, automation_id text, application_id uuid, candidate_id uuid,
        kind text, status text, source_request_id uuid, source_question_index smallint, payload jsonb, evidence jsonb,
        created_at timestamptz DEFAULT now(), decided_at timestamptz, decided_by uuid);
      CREATE TABLE browser_worker_queue_jobs (id uuid, application_id uuid, candidate_id uuid, job_id uuid,
        queue_lane text, job_url text, browser_policy jsonb, status text, result jsonb,
        created_at timestamptz, completed_at timestamptz);
      CREATE TABLE browser_worker_queue_routing_events (application_id uuid, reason text, created_at timestamptz);
      CREATE TABLE candidate_application_facts (id uuid, candidate_id uuid, revision int, job_id uuid,
        question text, question_key text, section text, disposition text, review_state text,
        source_kind text, source_ref text, answer_value jsonb, value_kind text,
        expires_at timestamptz, reviewed_at timestamptz DEFAULT now(), revoked_at timestamptz);
      CREATE TABLE candidate_submission_records (candidate_id uuid, application_fact_id uuid,
        application_fact_revision int, approved_at timestamptz, dismissed_at timestamptz, field_type text);
      INSERT INTO ai_automations VALUES ('ai_apply_answer_drafter','Draft');
      INSERT INTO candidates VALUES ('${candidate}','Test','active',null),('${other}','Other','active',null);
      INSERT INTO jobs VALUES ('${job}','Engineer','Example','https://jobs.example/1',null,true);
      INSERT INTO applications VALUES ('${application}','${candidate}','${job}','${actor}',1,
        'in_progress','ready_for_application',null,null,null);
      INSERT INTO browser_worker_queue_jobs VALUES ('${request}','${application}','${candidate}','${job}',
        'ai_apply','https://jobs.example/1','{"kind":"ats_preparation","origin":"https://jobs.example","portal":"greenhouse"}',
        'needs_human','{"reason":"missing_required_answers","status":"needs_human","missingQuestions":["First?","${draft.question}"]}',
        now()-interval '5 minutes',now()-interval '1 minute');
      INSERT INTO ai_apply_agent_suggestions VALUES ('${suggestion}','ai_apply_answer_drafter','${application}',
        '${candidate}','answer_draft','proposed','${request}',1,'${JSON.stringify(draft)}','${JSON.stringify({ sources: [source] })}');
      INSERT INTO candidate_application_facts VALUES ('${fact}','${candidate}',1,null,'Skills','skills','Screening',
        'known','approved','document','submission-record:example','"TypeScript"','text',null);
      INSERT INTO candidate_submission_records VALUES ('${candidate}','${fact}',1,now(),null,'text');
    `);
  }, 30_000);
  beforeEach(async () => { await db.client!.exec("BEGIN"); });
  afterEach(async () => { await db.client!.exec("ROLLBACK"); });
  afterAll(async () => { await db.client?.close(); });

  it("retrieves only unique linked revisions for this candidate and the requested fact IDs", async () => {
    await db.client!.exec("INSERT INTO candidate_submission_records SELECT * FROM candidate_submission_records");
    expect(await loadApprovedHistory(candidate, [fact])).toEqual(new Set([source.ref]));
    expect(await loadApprovedHistory(candidate, [fact, fact, "bad-id", other])).toEqual(new Set([source.ref]));
    expect(await loadApprovedHistory(candidate, [other])).toEqual(new Set());
    expect(await loadApprovedHistory(other, [fact])).toEqual(new Set());
    expect(await loadApprovedHistory(candidate, [])).toEqual(new Set());
    expect(await loadApprovedHistory("invalid", [fact])).toEqual(new Set());
  });

  it("stops retrieving and offering a previously verified answer once the AE revokes it", async () => {
    const retrieve = () => prepareAnswerRetrieval(candidate, {
      answers: { Skills: "TypeScript" }, blocked: [],
      evidence: { Skills: { factId: fact, revision: 1, sourceRef: "document:submission-record:example" } },
    });
    const question = "Which software tools have you used?";
    expect((await retrieve())(question).submissionHistory).toEqual([
      { id: source.ref, question: "Skills", answer: "TypeScript" },
    ]);
    expect(await listAiApplySuggestionDesk(actor, false)).toHaveLength(1);
    await db.client!.exec("UPDATE candidate_application_facts SET review_state='revoked',revoked_at=now()");
    expect((await retrieve())(question)).toEqual({ submissionHistory: [], approvedFacts: [], resumeSummary: "" });
    expect(await listAiApplySuggestionDesk(actor, false)).toEqual([]);
    expect(await decideAiApplySuggestionForViewer(proposal)).toBe(false);
  });

  it.each([
    ["raw events", "UPDATE candidate_submission_records SET approved_at=null"],
    ["unlinked events", "UPDATE candidate_submission_records SET application_fact_revision=2"],
    ["sensitive inputs", "UPDATE candidate_submission_records SET field_type=' Password '"],
    ["paused candidates", "UPDATE candidates SET pipeline_stage='paused'"],
    ["inactive candidates", "UPDATE candidates SET status='inactive'"],
    ["non-answers", "UPDATE candidate_application_facts SET disposition='declined'"],
    ["profile notes", "UPDATE candidate_application_facts SET section='Imported source notes'"],
    ["profile observations", "UPDATE candidate_application_facts SET source_kind='profile'"],
    ["job-specific answers", `UPDATE candidate_application_facts SET job_id='${job}'`],
    ["conflicting answers", `INSERT INTO candidate_application_facts
      (id,candidate_id,revision,question_key,section,review_state,disposition,answer_value)
      VALUES ('${other}','${candidate}',1,'skills','Screening','approved','known','"Rust"')`],
    ["unapproved answers", "UPDATE candidate_application_facts SET review_state='draft'"],
    ["revoked answers", "UPDATE candidate_application_facts SET revoked_at=now()"],
    ["expired answers", "UPDATE candidate_application_facts SET expires_at=now()"],
    ["superseded answers", `INSERT INTO candidate_application_facts (id,candidate_id,revision,review_state)
      VALUES ('${fact}','${candidate}',2,'draft')`],
  ])("never retrieves %s", async (_name, change) => {
    await db.client!.exec(change);
    expect(await loadApprovedHistory(candidate, [fact])).toEqual(new Set());
  });

  it("shows one authorized draft and allows approval just once", async () => {
    expect(await listAiApplySuggestionDesk(actor, false)).toMatchObject([{ id: suggestion, payload: draft }]);
    expect(await decideAiApplySuggestionForViewer(proposal)).toBe(true);
    expect(await decideAiApplySuggestionForViewer(proposal)).toBe(false);
  });

  it.each([
    ["superseded request", `INSERT INTO browser_worker_queue_jobs (id,application_id,status,created_at)
        VALUES ('${other}','${application}','queued',now())`],
    ["staff reset", `INSERT INTO browser_worker_queue_routing_events VALUES ('${application}','staff_reset',now())`],
    ["manual takeover", `INSERT INTO browser_worker_queue_routing_events VALUES ('${application}','manual_takeover',now())`],
    ["different question", "UPDATE ai_apply_agent_suggestions SET source_question_index=0"],
    ["AE answered this question while another was pending", `INSERT INTO candidate_application_facts
        (id,candidate_id,revision,question_key,section,review_state,disposition,answer_value,source_kind,source_ref)
        VALUES ('${other}','${candidate}',1,'${draft.question.toLowerCase()}','Screening','approved','known','"Rust"',
        'document','staff-entry:${actor}:worker-request:${request}')`],
    ["negative question index", "UPDATE ai_apply_agent_suggestions SET source_question_index=-1"],
    ["closed run", "UPDATE browser_worker_queue_jobs SET status='prepared'"],
    ["changed blocker", `UPDATE browser_worker_queue_jobs SET result=jsonb_set(result,'{reason}','"captcha"')`],
    ["unrelated run", `UPDATE browser_worker_queue_jobs SET candidate_id='${other}'`],
    ["another candidate", `UPDATE applications SET candidate_id='${other}'`],
    ["moved posting", "UPDATE jobs SET apply_url='https://jobs.example/updated'"],
    ["applied", "UPDATE applications SET ae_applied_at=now()"],
    ["closed ticket", "UPDATE applications SET status='rejected'"],
    ["dropped candidate", "UPDATE candidates SET pipeline_stage='dropped'"],
    ["wrong record owner", `UPDATE candidate_submission_records SET candidate_id='${other}'`],
    ["wrong fact owner", `UPDATE candidate_application_facts SET candidate_id='${other}'`],
    ["missing approval", "UPDATE candidate_submission_records SET approved_at=null"],
    ["missing source", "DELETE FROM candidate_submission_records"],
    ["dismissed record", "UPDATE candidate_submission_records SET dismissed_at=now(),approved_at=null"],
    ["hidden field", "UPDATE candidate_submission_records SET field_type='hidden'"],
    ["expired answer", "UPDATE candidate_application_facts SET expires_at=now()"],
    ["revocation", "UPDATE candidate_application_facts SET review_state='revoked',revoked_at=now()"],
    ["mismatched evidence", "UPDATE ai_apply_agent_suggestions SET evidence='{}'"],
    ["malformed source list", `UPDATE ai_apply_agent_suggestions SET
      payload=jsonb_set(payload,'{sources}','null'),evidence=jsonb_set(evidence,'{sources}','null')`],
    ["mislabelled source", `UPDATE ai_apply_agent_suggestions SET
      payload=jsonb_set(payload,'{sources,0,type}','"fact"'),evidence=jsonb_set(evidence,'{sources,0,type}','"fact"')`],
    ["new revision", `INSERT INTO candidate_application_facts (id,candidate_id,revision,review_state)
        VALUES ('${fact}','${candidate}',2,'draft')`],
    ["conflicting draft", `INSERT INTO candidate_application_facts
        (id,candidate_id,revision,question_key,section,review_state)
        VALUES ('${other}','${candidate}',1,'skills','Screening','draft')`],
    ["another cited revision", `UPDATE ai_apply_agent_suggestions SET
       payload=jsonb_set(payload,'{sources,0,ref}','"history:${fact}:2"'),
       evidence=jsonb_set(evidence,'{sources,0,ref}','"history:${fact}:2"')`],
    ["malformed citation", `UPDATE ai_apply_agent_suggestions SET
       payload=jsonb_set(payload,'{sources,0,ref}','"history:invalid"'),
       evidence=jsonb_set(evidence,'{sources,0,ref}','"history:invalid"')`],
    ["one stale citation among valid ones", `UPDATE ai_apply_agent_suggestions SET
       payload=jsonb_set(payload,'{sources,1}','{"type":"submission_history","ref":"history:${other}:1","quote":"X"}'),
       evidence=jsonb_set(evidence,'{sources,1}','{"type":"submission_history","ref":"history:${other}:1","quote":"X"}')`],
  ])("blocks a draft after %s even for managers", async (_name, change) => {
    await db.client!.exec(change);
    expect(await listAiApplySuggestionDesk(actor, true)).toEqual([]);
    expect(await decideAiApplySuggestionForViewer({ ...proposal, canManage: true })).toBe(false);
    expect(await decideAiApplySuggestionForViewer({ ...proposal, decision: "edited", payload: draft })).toBe(false);
  });

  it("rechecks current assignment even after listing", async () => {
    expect(await listAiApplySuggestionDesk(actor, false)).toHaveLength(1);
    await db.client!.exec(`UPDATE applications SET assigned_to_user_id='${other}'`);
    expect(await listAiApplySuggestionDesk(actor, false)).toEqual([]);
    expect(await decideAiApplySuggestionForViewer(proposal)).toBe(false);
    expect(await decideAiApplySuggestionForViewer({ ...proposal, viewerId: other })).toBe(true);
  });

  it("accepts staff edits to the text while keeping the original question and evidence", async () => {
    const edit = { ...proposal, decision: "edited" as const };
    expect(await decideAiApplySuggestionForViewer({ ...edit, payload: { ...draft, sources: [] } })).toBe(false);
    expect(await decideAiApplySuggestionForViewer({ ...edit, payload: { ...draft, question: "Changed?" } })).toBe(false);
    expect(await decideAiApplySuggestionForViewer({ ...edit, payload: { ...draft, proposedValue: "Edited" } })).toBe(true);
  });

  it("does not require a history link for a résumé citation", async () => {
    const citation = { type: "resume", ref: "resume_summary", quote: "TypeScript" };
    await db.client!.exec(`DELETE FROM candidate_submission_records;
      UPDATE ai_apply_agent_suggestions SET
        payload=jsonb_set(payload,'{sources,0}','${JSON.stringify(citation)}'),
        evidence=jsonb_set(evidence,'{sources,0}','${JSON.stringify(citation)}')`);
    expect(await listAiApplySuggestionDesk(actor, false)).toHaveLength(1);
    expect(await decideAiApplySuggestionForViewer(proposal)).toBe(true);
  });

  it("recognizes a generated profile evidence ID without a persistent fact", async () => {
    await db.client!.exec("DELETE FROM candidate_application_facts");
    await setFactCitation("10000000-0000-8000-8000-000000000010");
    expect(await listAiApplySuggestionDesk(actor, false)).toHaveLength(1);
    expect(await decideAiApplySuggestionForViewer(proposal)).toBe(true);
  });

  it.each([fact, `fact:${fact}:1`])("rechecks current staff-approved fact %s after listing", async ref => {
    await db.client!.exec(`DELETE FROM candidate_submission_records;
      UPDATE candidate_application_facts SET source_ref='staff-entry:example',job_id='${job}'`);
    await setFactCitation(ref);
    expect(await listAiApplySuggestionDesk(actor, false)).toHaveLength(1);
    await db.client!.exec("UPDATE candidate_application_facts SET review_state='revoked'");
    expect(await listAiApplySuggestionDesk(actor, false)).toEqual([]);
    expect(await decideAiApplySuggestionForViewer(proposal)).toBe(false);
  });

  it.each([
    ["unlinked submission on a legacy draft", fact, "DELETE FROM candidate_submission_records"],
    ["later approval on a legacy draft", fact, "UPDATE candidate_application_facts SET reviewed_at=now()+interval '1 minute'"],
    ["unbound fact", other, "SELECT 1"],
    ["incorrect revision", `fact:${fact}:2`, "SELECT 1"],
    ["superseded revision", `fact:${fact}:1`, `INSERT INTO candidate_application_facts (id,candidate_id,revision,review_state)
      VALUES ('${fact}','${candidate}',2,'draft')`],
    ["wrong owner", `fact:${fact}:1`, `UPDATE candidate_application_facts SET candidate_id='${other}'`],
  ])("rejects a fact citation with %s", async (_name, ref, change) => {
    await setFactCitation(ref);
    await db.client!.exec(change);
    expect(await listAiApplySuggestionDesk(actor, false)).toEqual([]);
    expect(await decideAiApplySuggestionForViewer(proposal)).toBe(false);
  });

  it("preserves unrelated suggestions when the run is closed", async () => {
    await db.client!.exec(`UPDATE ai_apply_agent_suggestions SET kind='blocker_triage',automation_id='ai_apply_blocker_triage';
      INSERT INTO ai_automations VALUES ('ai_apply_blocker_triage','Triage');
      UPDATE browser_worker_queue_jobs SET status='prepared';`);
    expect(await listAiApplySuggestionDesk(actor, false)).toHaveLength(1);
    expect(await decideAiApplySuggestionForViewer(proposal)).toBe(true);
  });
});
