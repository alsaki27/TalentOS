import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { recordBrowserQueueResult } from "@/server/services/browserWorkerQueueService";
import { clearAutomationControlCache } from "@/server/services/automationControls";
import { dispatchAnswerChecks, claimDueRows } from "@/server/services/aiApplyAgents/aiApplyOutboxDispatcher";
import { scheduleAnswerChecks } from "@/server/services/aiApplyAgents/scheduleAnswerChecks";

const localPostgres = process.env.AI_APPLY_PGLITE_PATH;
const application = "00000000-0000-4000-8000-000000000001";
const candidate = "00000000-0000-4000-8000-000000000002";
const requestId = "00000000-0000-4000-8000-000000000003";
const prompt = "Which framework did you use on this project?";
type Statement = { text: string; params: unknown[] };
const test = vi.hoisted(() => ({
  client: null as null | {
    exec(text: string): Promise<unknown>;
    query(text: string, params?: unknown[]): Promise<{ rows: unknown[]; affectedRows: number }>;
    close(): Promise<void>;
  },
  matcher: vi.fn(), draft: vi.fn(), notice: vi.fn(), registered: vi.fn(), duplicate: false,
}));
vi.mock("@/server/db/neon", () => ({
  query: async (text: string, params?: unknown[]) => (await test.client!.query(text, params)).rows,
  execute: async (text: string, params?: unknown[]) => ({ rowCount: (await test.client!.query(text, params)).affectedRows }),
  queryOne: async (text: string, params: unknown[]) => {
    // Replace only the authenticated lease update with its fixture row. Use
    // the real event and subscription SQL, budget checks and locked claims.
    if (text.startsWith("WITH updated AS (UPDATE browser_worker_queue_jobs")) {
      if (test.duplicate) return null;
      const event = text.slice(text.indexOf(", event_source AS"));
      text = `WITH updated AS (SELECT $1::uuid AS id,'${application}'::uuid AS application_id,
        '${candidate}'::uuid AS candidate_id,'ats_preparation' AS policy_kind,'ai_apply' AS lane,$4::text AS status
        WHERE $2::text IS NOT NULL AND $3::text IS NOT NULL AND $5::jsonb IS NOT NULL AND $6::text IS NOT NULL
          AND length(coalesce($7::text,''))>=0)${event}`;
    }
    if (text.startsWith("SELECT q.id FROM browser_worker_queue_jobs")) return { id: requestId };
    return (await test.client!.query(text, params)).rows[0] ?? null;
  },
  sql: () => ({ transaction: async (build: (tx: { query(text: string, params: unknown[]): Statement }) => Statement[]) => {
    for (const statement of build({ query: (text, params) => ({ text, params }) })) {
      await test.client!.query(statement.text, statement.params);
    }
  } }),
}));
vi.mock("@/server/services/aiApplyStaffNotifications", () => ({ deliverAiApplyStaffNotices: test.notice }));
vi.mock("@/server/services/aiApplyTicketAnswers", () => ({
  getAiTicketQuestions: async () => ({ candidateId: candidate, runId: requestId, questions: [prompt], questionIndices: [0] }),
}));
vi.mock("@/server/services/aiApplyAgents/ticketContext", () => ({
  buildTicketContext: async () => ({ candidateId: candidate, jobId: "test" }),
}));
vi.mock("@/server/services/browserWorkerQueueService", async importOriginal => ({
  ...await importOriginal<typeof import("@/server/services/browserWorkerQueueService")>(),
  getBoundPreparationAnswers: async () => ({ answers: {}, blocked: [] }),
}));
vi.mock("@/server/services/aiApplyAgents/retrieveAnswerEvidence", () => ({
  prepareAnswerRetrieval: async () => () => ({ approvedFacts: [], submissionHistory: [], resumeSummary: "Skills: React" }),
}));
vi.mock("@/lib/ai/ai-apply-agents/answerMatcher", () => ({ runAnswerMatcher: test.matcher }));
vi.mock("@/lib/ai/ai-apply-agents/answerDrafter", () => ({ canDraftQuestion: () => true, runAnswerDrafterAgent: test.draft }));

const record = () => recordBrowserQueueResult(new Request("https://example.test", {
  headers: { Authorization: "Bearer tbwq_" + "a".repeat(64), "X-Browser-Worker-Lease": "tblq_" + "b".repeat(64) },
}), requestId, { status: "needs_human", reason: "missing_required_answers", missingQuestions: [prompt] });
const completion = () => Promise.all(test.registered.mock.calls.map(([task]) => task));
const rows = async () => (await test.client!.query(`
  SELECT ob.automation_id, ob.status, ob.attempts FROM ai_apply_outbox ob
  JOIN ai_apply_ticket_events ev ON ev.id=ob.event_id WHERE ev.request_id=$1 ORDER BY ob.automation_id`, [requestId])).rows;
const unmatched = { outcome: "ok", output: { matches: [{ question: prompt, sameMeaning: false, confidence: 0.95 }] } };

describe.skipIf(!localPostgres)("answer handoff with OpenNext and the PostgreSQL outbox", () => {
  beforeAll(async () => {
    const { PGlite } = createRequire(import.meta.url)(localPostgres!);
    test.client = new PGlite();
    await test.client!.exec(`
      CREATE TABLE automation_controls(key text, enabled boolean, reason text, updated_by uuid, updated_at timestamptz);
      INSERT INTO automation_controls VALUES ('ai_apply_ticket_events',true),('ai_apply_agent_dispatcher',true);
      CREATE TABLE ai_automations(id text PRIMARY KEY);
      INSERT INTO ai_automations VALUES ('ai_apply_answer_matcher'),('ai_apply_answer_drafter');
      CREATE TABLE ai_apply_agent_settings (automation_id text PRIMARY KEY, mode text, max_calls_per_hour int DEFAULT 60);
      INSERT INTO ai_apply_agent_settings SELECT id, 'suggest' FROM ai_automations;
      CREATE TABLE ai_apply_agent_runs(automation_id text, created_at timestamptz DEFAULT now());
    `);
    for (const migration of ["175_ai_apply_ticket_timeline_outbox", "180_ai_apply_ticket_event_idempotency"]) {
      await test.client!.exec(readFileSync(`sql/neon_fixes/${migration}.sql`, "utf8"));
    }
  }, 30_000);
  afterAll(async () => { await test.client?.close(); });
  beforeEach(async () => {
    vi.stubEnv("AI_APPLY_AGENTS_ENABLED", "true");
    vi.stubEnv("AI_APPLY_TICKET_EVENTS_ENABLED", "true");
    vi.stubEnv("TALENTOS_OUTBOX_SCOPE", "answers");
    vi.stubGlobal(Symbol.for("__cloudflare-context__"), { ctx: { waitUntil: test.registered } });
    clearAutomationControlCache();
    vi.resetAllMocks();
    test.duplicate = false;
    test.matcher.mockResolvedValue(unmatched);
    test.draft.mockResolvedValue({ outcome: "ok", suggestionId: "draft", output: { needsCandidate: false } });
    await test.client!.exec("BEGIN");
  });
  afterEach(async () => {
    await completion();
    await test.client!.exec("ROLLBACK");
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("acknowledges immediately, awaits Matcher and Drafter before notifying, and leaves other work to cron", async () => {
    let finish!: (value: typeof unmatched) => void;
    const slow = new Promise<typeof unmatched>(resolve => { finish = resolve; });
    test.matcher.mockReturnValue(slow);
    await test.client!.exec(`WITH event AS (
      INSERT INTO ai_apply_ticket_events(application_id,candidate_id,request_id,stage,event_type,actor_type)
      VALUES ('${application}','${candidate}','different','worker','worker_result_stored','worker') RETURNING id
    ) INSERT INTO ai_apply_outbox(event_id,automation_id) SELECT id,'ai_apply_answer_matcher' FROM event`);
    try {
      expect(await record()).toEqual({ requestId, status: "needs_human", duplicate: false });
      expect(test.registered).toHaveBeenCalledOnce();
      await vi.waitFor(() => expect(test.matcher).toHaveBeenCalledOnce());
      test.duplicate = true;
      expect(await record()).toMatchObject({ duplicate: true });
      expect(test.registered).toHaveBeenCalledOnce();
      expect(test.notice).not.toHaveBeenCalled();
      expect(test.draft).not.toHaveBeenCalled();
      expect((await claimDueRows(4)).map(item => item.request_id)).toEqual(["different"]);
      await dispatchAnswerChecks(application, requestId, new AbortController().signal);
      expect(test.matcher).toHaveBeenCalledOnce();
    } finally {
      finish(unmatched);
    }
    await completion();
    expect(await rows()).toEqual([
      { automation_id: "ai_apply_answer_drafter", status: "done", attempts: 1 },
      { automation_id: "ai_apply_answer_matcher", status: "done", attempts: 1 },
    ]);
    expect(test.matcher).toHaveBeenCalledBefore(test.draft);
    expect(test.draft).toHaveBeenCalledBefore(test.notice);
    expect(test.draft.mock.calls[0][1].signal).toBe(test.matcher.mock.calls[0][1].signal);
    expect(test.notice).toHaveBeenCalledExactlyOnceWith({ applications: [application] });
    const events = (await test.client!.query("SELECT event_type FROM ai_apply_ticket_events WHERE request_id=$1", [requestId])).rows;
    expect(events).toEqual(expect.arrayContaining([{ event_type: "agent_answer_matched" }, { event_type: "agent_answer_drafted" }]));
  });

  it("surfaces provider failure to staff while retaining normal durable retries", async () => {
    test.matcher.mockResolvedValue({ outcome: "route_error" });
    await record();
    await completion();
    expect(test.notice).toHaveBeenCalledOnce();
    expect(test.draft).not.toHaveBeenCalled();
    expect(await rows()).toEqual([{ automation_id: "ai_apply_answer_matcher", status: "pending", attempts: 1 }]);
  });

  it("does not dispatch or hold the staff notice when paused", async () => {
    await test.client!.exec("INSERT INTO automation_controls VALUES ('ai_apply_pause_all',true)");
    scheduleAnswerChecks(application, requestId);
    await completion();
    expect(test.matcher).not.toHaveBeenCalled();
    expect(test.notice).toHaveBeenCalledOnce();
  });

  it("does not bypass the hourly limit or turn a missing draft into approval", async () => {
    await test.client!.exec(`UPDATE ai_apply_agent_settings SET max_calls_per_hour=1;
      INSERT INTO ai_apply_agent_runs VALUES ('ai_apply_answer_matcher')`);
    await record();
    await completion();
    expect(test.matcher).not.toHaveBeenCalled();
    expect(await rows()).toEqual([{ automation_id: "ai_apply_answer_matcher", status: "pending", attempts: 0 }]);
  });
});
