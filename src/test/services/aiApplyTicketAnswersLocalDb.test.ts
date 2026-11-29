import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

type Statement = [string, unknown[]];
const db = vi.hoisted(() => ({ client: null as Client | null }));
vi.mock("@/lib/auth", () => ({
  APPLICATION_WORKER_ROLES: ["admin","manager","application_engineer"],
  requireCurrentUser: async () => ({context:{user:{id:"fixture-staff"}},response:null}),
}));
vi.mock("@/server/db/neon", () => ({
  queryOne: async (s: string, v: unknown[]) => (await db.client!.query(s, v)).rows[0] ?? null,
  query: async (s: string, v: unknown[]) => (await db.client!.query(s, v)).rows,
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
import { approveAiTicketAnswer, getAiTicketQuestions } from "@/server/services/aiApplyTicketAnswers";
import { getApprovedApplicationAnswers, listCandidateApplicationFacts, listMissingApplicationQuestions } from "@/server/services/candidateApplicationFactsService";
import { GET as history } from "@/app/api/ai-apply-queue/[id]/history/route";

// Never use the application's DATABASE_URL. This test needs an explicitly supplied disposable local database.
const url = process.env.AI_APPLY_TICKET_TEST_DB;
describe.skipIf(!url)("AI ticket question approval in PostgreSQL", () => {
  const candidate = randomUUID(), otherCandidate = randomUUID(), application = randomUUID(), job = randomUUID();
  const actor = randomUUID(), requestId = randomUUID(), question = "Can you work onsite?";
  beforeAll(async () => {
    if (!url || new URL(url).hostname !== "127.0.0.1") throw new Error("A disposable loopback PostgreSQL database is required");
    db.client = new Client({ connectionString: url });
    await db.client.connect();
    await db.client.query(`CREATE TEMP TABLE candidates(id uuid PRIMARY KEY,name text,email text,phone text,linkedin_url text,github_url text,portfolio_url text);
      CREATE TEMP TABLE jobs(id uuid PRIMARY KEY,is_active boolean,apply_url text,source_url text,title text);
      CREATE TEMP TABLE applications(id uuid PRIMARY KEY,candidate_id uuid,job_id uuid,applied_at timestamptz,ae_applied_at timestamptz,application_stage text,ae_stage text);
      CREATE TEMP TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY,application_id uuid,candidate_id uuid,job_id uuid,job_url text,queue_lane text,status text,result jsonb,created_at timestamptz,completed_at timestamptz DEFAULT now(),browser_policy jsonb);`);
    await db.client.query((await readFile("sql/neon_fixes/136_candidate_application_facts.sql", "utf8"))
      .replace("CREATE TABLE IF NOT EXISTS candidate_application_facts", "CREATE TEMP TABLE candidate_application_facts"));
    await db.client.query("INSERT INTO candidates(id) VALUES ($1),($2)", [candidate, otherCandidate]);
    await db.client.query("INSERT INTO jobs VALUES ($1,true,'https://www.linkedin.com/jobs/view/12345/',null)", [job]);
    await db.client.query("INSERT INTO applications VALUES ($1,$2,$3,null,null,'ready_for_application',null)", [application,candidate,job]);
    await db.client.query(`INSERT INTO browser_worker_queue_jobs VALUES ($1,$2,$3,$4,'https://www.linkedin.com/jobs/view/12345',
      'ai_apply','needs_human',$5,now())`, [requestId,application,candidate,job,JSON.stringify({reason:"missing_required_answers",missingQuestions:[question]})]);
  });
  afterAll(async () => { await db.client?.end(); });

  it("approves only a reported question, reuses it for this candidate and records who answered", async () => {
    expect(await getAiTicketQuestions(application)).toEqual({candidateId:candidate,questions:[question]});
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
  it("ignores an old blocker after a fresh request takes the ticket", async () => {
    await db.client!.query("INSERT INTO browser_worker_queue_jobs(id,application_id,queue_lane,status,created_at) VALUES ($1,$2,'ai_apply','queued',now())", [randomUUID(),application]);
    expect(await getAiTicketQuestions(application)).toEqual({candidateId:null,questions:[]});
  });
  it("keeps a pinned employer's rejected answer visible to staff until a new candidate-wide approval", async () => {
    const ticket = randomUUID(), posting = randomUUID(), run = randomUUID(), label = "Preferred schedule";
    const origin = "https://careers.example.org", jobUrl = origin + "/jobs/42";
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
    try {
      await db.client!.query("INSERT INTO jobs(id,is_active,apply_url,title) VALUES($1,true,$2,'Engineer')", [posting,jobUrl]);
      await db.client!.query("INSERT INTO applications VALUES($1,$2,$3,null,null,'ready_for_application',null)",[ticket,otherCandidate,posting]);
      await db.client!.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,job_url,queue_lane,status,result,created_at,completed_at,browser_policy)
        VALUES($1,$2,$3,$4,$5,'ai_apply','needs_human',$6,now()-interval '1 hour',now()-interval '1 hour',$7)`,
        [run,ticket,otherCandidate,posting,jobUrl,JSON.stringify({reason:"missing_required_answers",missingQuestions:[label]}),
          JSON.stringify({origin,receiptUrl:origin+"/confirmation"})]);
      await approveAiTicketAnswer(ticket,actor,{question:label,valueType:"option",answer:"Morning"});
      // Same approved value was present before the employer later reported a mismatch.
      await db.client!.query("UPDATE browser_worker_queue_jobs SET completed_at=now() WHERE id=$1",[run]);
      const pending = async (id:string) => listMissingApplicationQuestions(id,{},await listCandidateApplicationFacts(id));
      expect(await getAiTicketQuestions(ticket)).toEqual({candidateId:otherCandidate,questions:[label]});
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
        ADD COLUMN started_at timestamptz,ADD COLUMN lease_expires_at timestamptz,ADD COLUMN attempt integer;
        CREATE TEMP TABLE browser_worker_submission_attempts(request_id uuid,status text,expires_at timestamptz,observed_reason text,
          observed_at timestamptz,confirmed_at timestamptz,external_reference text);
        CREATE TEMP TABLE browser_worker_queue_workers(id uuid,label text);
        CREATE TEMP TABLE profiles(user_id uuid,display_name text);
        CREATE TEMP TABLE browser_worker_queue_routing_events(id uuid,application_id uuid,reason text,requested_by uuid,created_at timestamptz);`);
      const pc = randomUUID(), foreign = randomUUID(), earlier = randomUUID();
      await db.client!.query("INSERT INTO browser_worker_queue_workers VALUES($1,'Synthetic PC')",[pc]);
      await db.client!.query("UPDATE browser_worker_queue_jobs SET worker_id=$1,attempt=1 WHERE id=$2",[pc,requestId]);
      await db.client!.query(`INSERT INTO browser_worker_queue_routing_events SELECT gen_random_uuid(),$1,'candidate_profile_not_registered',
        $2,now()-interval '2 hours' FROM generate_series(1,21)`,[application,actor]);
      await db.client!.query("INSERT INTO browser_worker_queue_routing_events VALUES($1,$2,'other_ticket',NULL,now())",[earlier,foreign]);
      const read = async (cursor="") => {
        const response = await history(new Request("https://example.test/api/history"+(cursor?"?cursor="+cursor:"")),{params:{id:application}});
        expect(response.status).toBe(200);
        return response.json() as Promise<{attempts:{eventId:string;reason:string;workerLabel?:string;missingQuestions:string[]}[];nextCursor:string|null}>;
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
