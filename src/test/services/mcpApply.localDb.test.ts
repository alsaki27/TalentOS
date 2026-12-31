import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST, GET } from "@/app/api/mcp/route";
import { hashMcpKey, MCP_SCOPES } from "@/lib/mcpAuth";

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
vi.mock("@/server/services/candidateApplicationFactsService", () => ({
  getApprovedApplicationAnswers: async () => ({ answers: { "Are you 18?": "Yes" }, blocked: [] }),
}));
const lab = vi.hoisted(() => ({ route: vi.fn(async () => ({ status: "queued", requestId: "r", reason: null })), approve: vi.fn(async () => ({ approved: true })) }));
vi.mock("@/server/services/aiApplyRoutingService", async original => ({ ...await original<object>(), routeAiApplyTicket: lab.route }));
vi.mock("@/server/services/aiApplyTicketAnswers", async original => ({ ...await original<object>(), approveAiTicketAnswer: lab.approve,
  getAiTicketQuestions: async () => ({ candidateId: "c", questions: ["Willing to relocate?"], runId: "run-1" }) }));
const preview = vi.hoisted(()=>vi.fn());
vi.mock("@/server/services/applyDesk",()=>({deskDetail:preview}));
const muse = vi.hoisted(() => ({ blockers: new Map<string, string | null>(), send: vi.fn() }));
vi.mock("@/server/services/museHandoverService", async original => ({ ...await original<object>(),
  handoverBlockers: async (ids: string[]) => new Map([...muse.blockers].filter(([id]) => ids.includes(id))), sendToLabWorker: muse.send }));
vi.mock("@/server/services/extensionActivityService", () => ({ recordExtensionActivity: vi.fn() }));

const url = process.env.AI_APPLY_TICKET_TEST_DB;
describe.skipIf(!url)("MCP apply tools in PostgreSQL", () => {
  const schema = "mcp_" + randomUUID().replaceAll("-", "");
  const ae = randomUUID(), person = randomUUID();
  const aeKey = "mcp_live_ae", sharedKey = "mcp_live_shared";
  const q = async (text: string, values: unknown[] = []) => (await db.client!.query(text, values)).rows;

  const rpc = async (body: Record<string, unknown>, key = aeKey) =>
    POST(new NextRequest("http://localhost/api/mcp", { method: "POST", headers: { authorization: `Bearer ${key}` }, body: JSON.stringify({ jsonrpc: "2.0", ...body }) }));
  const call = async (name: string, args: Record<string, unknown>, key = aeKey) => {
    const json = await (await rpc({ id: 1, method: "tools/call", params: { name, arguments: args } }, key)).json();
    if (json.error) throw new Error(json.error.message);
    return JSON.parse(json.result.content[0].text);
  };

  async function ticket(options: { stage?: string; pdf?: boolean; review?: string; easy?: boolean } = {}) {
    const id = randomUUID(), job = randomUUID(), resume = randomUUID(), workflow = randomUUID(), exportId = randomUUID();
    const stage = options.stage ?? "ready_for_application";
    const link = options.easy ? "https://www.linkedin.com/jobs/view/4012345678/" : `https://jobs.example.com/${job}`;
    await q("INSERT INTO jobs(id,company,title,apply_url,is_active) VALUES($1,'Acme','Engineer',$2,true)", [job, link]);
    await q(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,tailored_resume_version_id,ai_workflow_id,review_status)
      VALUES($1,$2,$3,$4,$4,'in_progress',$5,$6,$7)`, [id, person, job, stage, resume, workflow, options.review ?? "not_required"]);
    await q(`INSERT INTO application_resume_versions(id,candidate_id,application_id,job_id,workflow_id,status,release_receipt)
      VALUES($1,$2,$3,$4,$5,'approved',$6)`,
    [resume, person, id, job, workflow, options.pdf === false ? {} : { exportId, pdfHash: "c".repeat(64) }]);
    await q(`INSERT INTO application_resume_exports(id,application_id,resume_version_id,status,export_type,content_sha256,file_size_bytes,storage_provider,file_path)
      VALUES($1,$2,$3,'created','pdf',repeat('c',64),60,'approved_pdf_staging','a.pdf')`, [exportId, id, resume]);
    if (options.easy) {
      await q("INSERT INTO job_easy_apply_checks(job_id,posting_key,mode) SELECT id, job_easy_apply_posting_key(apply_url), 'native' FROM jobs WHERE id=$1", [job]);
    }
    await q("UPDATE applications SET assigned_to_user_id=$2 WHERE id=$1",[id,ae]);
    return id;
  }

  beforeAll(async () => {
    if (!url || new URL(url).hostname !== "127.0.0.1") throw new Error("Use a disposable loopback PostgreSQL database");
    db.client = new Client({ connectionString: url }); await db.client.connect();
    await db.client.query(`CREATE SCHEMA ${schema}; SET search_path=${schema},public;
      CREATE TABLE profiles(user_id uuid PRIMARY KEY,email text,display_name text,role text,is_active boolean DEFAULT true);
      CREATE TABLE candidates(id uuid PRIMARY KEY,status text,pipeline_stage text,name text,candidate_number bigint);
      CREATE TABLE jobs(id uuid PRIMARY KEY,company text,title text,description_text text,apply_url text,source_url text,is_active boolean,posted_at date,job_number bigint,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
      CREATE TABLE applications(id uuid PRIMARY KEY,candidate_id uuid,job_id uuid,application_stage text,ae_stage text,status text,
        applied_at timestamptz,completed_at timestamptz,ae_applied_at timestamptz,ae_applied_by_user_id uuid,ae_applied_by_name text,
        application_stage_changed_at timestamptz,application_stage_changed_by_user_id uuid,application_stage_changed_by_name text,
        ae_stage_updated_at timestamptz,ae_stage_updated_by_user_id uuid,ae_stage_updated_by_name text,
        review_status text,assigned_to_user_id uuid,source_type text,app_number bigint,ai_workflow_id uuid,tailored_resume_version_id uuid,
        base_resume_id uuid,resume_generation_status text,assigned_to text,next_action text,follow_up_at timestamptz,follow_up_source text,follow_up_created_at timestamptz,follow_up_completed_at timestamptz,assignment_due_at timestamptz,
        created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
      CREATE TABLE application_stage_history(id uuid DEFAULT gen_random_uuid(),application_id uuid,from_stage text,to_stage text,changed_by_user_id uuid,changed_by_name text,
        reason text,source text,changed_at timestamptz DEFAULT clock_timestamp());
      CREATE TABLE application_events(application_id uuid,from_status text,to_status text,note text);
      CREATE TABLE application_resume_versions(id uuid PRIMARY KEY,candidate_id uuid,application_id uuid,job_id uuid,workflow_id uuid,status text,
        release_receipt jsonb,content jsonb,formatting jsonb,generated_text text);
      CREATE TABLE application_resume_exports(id uuid PRIMARY KEY,application_id uuid,resume_version_id uuid,status text,export_type text,
        content_sha256 text,file_size_bytes int,storage_provider text,storage_url text,file_path text,pdf_archive_state text);
      CREATE TABLE application_ai_workflows(id uuid PRIMARY KEY,config_snapshot jsonb,status text);
      CREATE TABLE mcp_api_keys(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text,key_hash text,scopes text[],expires_at timestamptz,revoked_at timestamptz,last_used_at timestamptz,created_by_user_id uuid);
      CREATE TABLE mcp_audit_events(api_key_id uuid,request_id text,tool_name text,action text,scopes text[],success boolean,error_code text,arguments_hash text,duration_ms int,candidate_id uuid,job_id uuid,application_id uuid);`);
    for (const file of ["159_job_easy_apply_checks", "160_easy_apply_original_posting_age"]) {
      await db.client.query((await readFile(`sql/neon_fixes/${file}.sql`, "utf8")).replaceAll("public.job_easy_apply_checks", `${schema}.job_easy_apply_checks`));
    }
    await db.client.query(`CREATE TABLE muse_questions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),application_id uuid,question text,
      asked_by uuid,asked_at timestamptz DEFAULT now(),answer text,answered_by uuid,answered_by_name text,answered_at timestamptz);
      CREATE TABLE browser_worker_submission_attempts(application_id uuid,status text);
      CREATE TABLE browser_worker_queue_jobs(id uuid DEFAULT gen_random_uuid(),application_id uuid,queue_lane text,status text,lease_expires_at timestamptz,
        worker_id uuid,result jsonb,created_at timestamptz DEFAULT now(),completed_at timestamptz);
      CREATE TABLE browser_worker_queue_workers(id uuid,label text);`);
    await q("INSERT INTO profiles(user_id,email,display_name,role) VALUES($1,'ae@example.com','Test AE','application_engineer')", [ae]);
    await q("INSERT INTO candidates(id,name,status) VALUES($1,'Sample Candidate','active')", [person]);
    for (const [name, key] of [["AE@example.com", aeKey], ["Claude", sharedKey]]) {
      await q("INSERT INTO mcp_api_keys(name,key_hash,scopes) VALUES($1,$2,$3)", [name, await hashMcpKey(key), [...MCP_SCOPES]]);
    }
  });
  afterAll(async () => { await db.client?.query(`DROP SCHEMA ${schema} CASCADE`); await db.client?.end(); });

  it("lists only reviewed tickets, with the approved résumé link", async () => {
    const ready = await ticket(), stuck = await ticket({ stage: "grunter_apply" });
    await ticket({ stage: "ready_for_review" }); await ticket({ review: "pending" });
    const queue = await call("get_apply_queue", { candidate: "sample" });
    expect(queue.map((t: any) => t.application_id).sort()).toEqual([ready, stuck].sort());
    expect(queue[0].approved_resume_url).toContain("/resume-exports/");
    expect(queue.map((t: any) => t.stage)).toEqual(["AE Queue", "AE Queue"]);
    expect(queue.find((t: any) => t.application_id === stuck).tags).toEqual(["Muse stuck"]);
    expect(queue.find((t: any) => t.application_id === ready).tags).toEqual([]);
  });

  it("marks applied as the AE, once", async () => {
    const id = await ticket();
    expect(await call("mark_applied", { application_id: id, confirmation: "Thank you page" })).toMatchObject({ idempotent: false, applied_by: "Test AE" });
    const [row] = await q("SELECT application_stage,ae_stage,status,applied_at,ae_applied_by_user_id FROM applications WHERE id=$1", [id]);
    expect(row).toMatchObject({ application_stage: "applied", ae_stage: "applied", status: "applied", ae_applied_by_user_id: ae });
    expect(row.applied_at).toBeTruthy();
    expect(await call("mark_applied", { application_id: id, confirmation: "again" })).toMatchObject({ idempotent: true });
    expect(await q("SELECT * FROM application_stage_history WHERE application_id=$1", [id])).toHaveLength(1);
  });

  it("refuses unattributed keys, unreviewed tickets and missing résumés", async () => {
    const id = await ticket();
    await expect(call("mark_applied", { application_id: id, confirmation: "x" }, sharedKey)).rejects.toThrow("not tied to an application engineer");
    await expect(call("mark_applied", { application_id: await ticket({ stage: "ready_for_review" }), confirmation: "x" })).rejects.toThrow("Only reviewed tickets");
    await expect(call("mark_applied", { application_id: await ticket({ pdf: false }), confirmation: "x" })).rejects.toThrow("approved résumé");
    await expect(call("change_application_stage", { application_id: id, to_stage: "applied", reason: "x", idempotency_key: "k" })).rejects.toThrow("Use mark_applied");
  });

  it("tags a verified LinkedIn Easy Apply ticket and records it as applied by hand", async () => {
    vi.stubEnv("EASY_APPLY_TAGS_ENABLED", "true");
    const id = await ticket({ stage: "grunter_apply", easy: true });
    const queue = await call("get_apply_queue", { limit: 50 });
    expect(queue.find((t: any) => t.application_id === id)).toMatchObject({ linkedin_easy_apply: true });
    expect(await call("mark_applied", { application_id: id, confirmation: "Application sent" })).toMatchObject({ stage: "applied" });
    vi.unstubAllEnvs();
  });

  it("keeps the AE's replies on the ticket", async () => {
    const id = await ticket();
    await call("record_ticket_answer", { application_id: id, question: "Relocate?", answer: "Yes" });
    expect(await call("get_ticket_answers", { application_id: id })).toMatchObject({
      approved_answers: { "Are you 18?": "Yes" }, ticket_questions: [{ question: "Relocate?", answer: "Yes", answered_by_name: "Test AE" }],
    });
  });

  it("never takes or changes a ticket in the Muse queue", async () => {
    const id = await ticket({ stage: "ready_for_muse" });
    const queue = await call("get_apply_queue", { limit: 50 });
    expect(queue.map((t: any) => t.application_id)).not.toContain(id);
    await expect(call("mark_applied", { application_id: id, confirmation: "x" })).rejects.toThrow("Only reviewed tickets");
    await expect(call("record_ticket_answer", { application_id: id, question: "q", answer: "a" })).rejects.toThrow("Muse Apply Queue");
    await expect(call("change_application_stage", { application_id: id, to_stage: "closed", reason: "x", idempotency_key: "m" })).rejects.toThrow("Muse Apply Queue");
    expect(await q("SELECT application_stage, ae_stage FROM applications WHERE id=$1", [id])).toEqual([{ application_stage: "ready_for_muse", ae_stage: "ready_for_muse" }]);
  });

  it("returns a staff confirmation link only and never uses manual dispatch or handover", async () => {
    const id = await ticket(), revision = "a".repeat(64);
    preview.mockResolvedValueOnce({can_prepare:true,revision});
    expect(await call("send_to_lab_worker",{application_id:id})).toMatchObject({status:"confirmation_required",
      review_url:expect.stringContaining("applicationId="+id+"&revision="+revision)});
    expect(preview).toHaveBeenCalledWith(ae,id);
    preview.mockResolvedValueOnce({can_prepare:false,decision:"outside_pilot"});
    expect(await call("send_to_lab_worker",{application_id:id})).toEqual({status:"refused",reason:"outside_pilot"});
    expect(muse.send).not.toHaveBeenCalled();
    expect(lab.route).not.toHaveBeenCalled();
  });

  it("rejects shared keys and another AE's ticket across apply operations", async()=>{
    const id=await ticket();
    await q("UPDATE applications SET assigned_to_user_id=$2 WHERE id=$1",[id,randomUUID()]);
    await expect(call("get_apply_queue",{},sharedKey)).rejects.toThrow("not tied");
    const queue=await call("get_apply_queue",{limit:50});
    expect(queue.map((t:{application_id:string})=>t.application_id)).not.toContain(id);
    for(const tool of ["send_to_lab_worker","get_lab_worker_status","answer_lab_worker_question","get_ticket_answers",
      "record_ticket_answer","mark_applied","change_application_stage"]) {
      const args={application_id:id,confirmation:"test",question:"test",answer:"test",to_stage:"closed"};
      await expect(call(tool,args,sharedKey)).rejects.toThrow("not tied");
      await expect(call(tool,args)).rejects.toThrow("assigned application engineer");
    }
    expect(await q("SELECT * FROM application_stage_history WHERE application_id=$1",[id])).toHaveLength(0);
  });

  it("says in the queue whether the lab worker would take a ticket, and flags very large companies", async () => {
    const free = await ticket({ stage: "grunter_apply" }), held = await ticket({ stage: "grunter_apply" }), ready = await ticket();
    await q("UPDATE jobs SET company='SpaceX' WHERE id=(SELECT job_id FROM applications WHERE id=$1)", [ready]);
    muse.blockers.set(free, null).set(held, "employer_link_needed");
    const queue = await call("get_apply_queue", { limit: 50 });
    const row = (id: string) => queue.find((t: any) => t.application_id === id);
    expect(row(free)).toMatchObject({ lab_worker: "Staff review in TalentOS.", very_large_company: false });
    expect(row(held).lab_worker).toContain("No supported preparation route");
    expect(row(ready)).toMatchObject({ lab_worker: "Preview in TalentOS.", very_large_company: true });
  });

  it("shows and answers the worker's questions only for the assigned AE", async () => {
    const id = await ticket();
    await q("UPDATE applications SET assigned_to_user_id=NULL WHERE id=$1",[id]);
    await expect(call("get_lab_worker_status", { application_id: id })).rejects.toThrow("assigned application engineer");
    const answer = { application_id: id, run_id: "run-1", question: "Willing to relocate?", answer: "Yes" };
    await expect(call("answer_lab_worker_question", answer)).rejects.toThrow("assigned application engineer");
    await q("UPDATE applications SET assigned_to_user_id=$2 WHERE id=$1", [id, ae]);
    expect(await call("get_lab_worker_status", { application_id: id })).toMatchObject({ questions: ["Willing to relocate?"], run_id: "run-1" });
    await call("answer_lab_worker_question", answer);
    expect(lab.approve).toHaveBeenCalledWith(id, ae, expect.objectContaining({ answer: "Yes", applyGlobally: false }), undefined, undefined, true);
  });

  it("records a later stage once per idempotency key", async () => {
    const id = await ticket();
    const args = { application_id: id, to_stage: "closed", reason: "Posting removed", idempotency_key: "close-1" };
    expect(await call("change_application_stage", args)).toMatchObject({ idempotent: false });
    expect(await call("change_application_stage", args)).toMatchObject({ idempotent: true });
  });

  it("lists without a candidate filter", async () => {
    await expect(call("list_applications", {})).resolves.toBeInstanceOf(Array);
    await expect(call("find_duplicate_applications", {})).resolves.toBeInstanceOf(Array);
    await expect(call("get_ai_pipeline_status", {})).resolves.toBeInstanceOf(Array);
  });

  it("answers the protocol messages MCP clients send", async () => {
    expect((await rpc({ method: "notifications/initialized" })).status).toBe(202);
    expect(await (await rpc({ id: 2, method: "ping" })).json()).toMatchObject({ result: {} });
    const stream = await GET(new NextRequest("http://localhost/api/mcp", { headers: { authorization: `Bearer ${aeKey}`, accept: "text/event-stream" } }));
    expect(stream.status).toBe(405);
  });
});
