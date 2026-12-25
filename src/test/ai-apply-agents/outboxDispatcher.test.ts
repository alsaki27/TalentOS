import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { subscribedAgents } from "@/server/services/aiApplyAgents/subscriptions";

const mocks = vi.hoisted(() => ({ execute: vi.fn(), query: vi.fn(), sql: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ execute: mocks.execute, query: mocks.query, sql: mocks.sql }));

import {
  AI_APPLY_DISPATCH_BUDGET_PER_MINUTE,
  AI_APPLY_DISPATCH_MAX_BATCH,
  claimDueRows,
  dispatchAiApplyOutbox,
  recordHandlerFailure,
} from "@/server/services/aiApplyAgents/aiApplyOutboxDispatcher";

const item = {
  id: "outbox-1", event_id: "event-1", automation_id: "ai_apply_answer_matcher", attempts: 1,
  application_id: "10000000-0000-4000-8000-000000000001", candidate_id: "10000000-0000-4000-8000-000000000002", request_id: null, stage: "worker",
  event_type: "worker_result_stored", actor_type: "worker", payload: {},
};

describe("AI Apply outbox dispatcher", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.execute.mockResolvedValue({ rowCount: 1 });
    mocks.query.mockResolvedValue([]);
    const tx = { query: vi.fn((text: string, params?: unknown[]) => Promise.resolve({ text, params })) };
    mocks.sql.mockReturnValue({ transaction: (callback: (tx: typeof tx) => unknown[]) => Promise.resolve(callback(tx)) });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("limits event subscriptions, claims and housekeeping to the answer rollout", async () => {
    vi.stubEnv("TALENTOS_OUTBOX_SCOPE", "answers");
    expect(subscribedAgents("worker_result_stored")).toEqual([
      "ai_apply_answer_matcher", "ai_apply_blocker_triage", "ai_apply_review_checker", "ai_apply_question_normaliser",
    ]);
    expect(subscribedAgents("agent_answer_matched")).toEqual(["ai_apply_answer_drafter"]);
    expect(subscribedAgents("ticket_routed")).toEqual(["ai_apply_posting_screener", "ai_apply_destination_resolver"]);
    for (const topic of ["candidate_question_requested", "candidate_reply_ingested", "email_triaged"]) {
      expect(subscribedAgents(topic)).toEqual([]);
    }
    await dispatchAiApplyOutbox();
    const scope = ["ai_apply_answer_matcher", "ai_apply_answer_drafter", "ai_apply_review_checker", "ai_apply_blocker_triage",
      "ai_apply_posting_screener", "ai_apply_question_normaliser", "ai_apply_destination_resolver"];
    for (const [sql, params] of [...mocks.query.mock.calls, ...mocks.execute.mock.calls]) {
      expect(sql).toMatch(/automation_id\s*=\s*ANY\(\$\d+::text\[\]\)/);
      expect(params.at(-1)).toEqual(scope);
    }
  });

  it("claims with skip-locked, global budget serialization, per-agent concurrency and hourly cap", async () => {
    await claimDueRows(999);
    const [sql, params] = mocks.query.mock.calls[0];
    expect(sql).toContain("FOR UPDATE OF o SKIP LOCKED");
    expect(sql).toContain("pg_try_advisory_xact_lock");
    expect(sql).toContain("row_number() OVER (PARTITION BY o.automation_id");
    expect(sql).toContain("r.running_count");
    expect(sql).toContain("h.hourly_count");
    expect(sql).toContain("FROM ai_apply_agent_runs");
    expect(sql).toContain("FOR UPDATE OF o SKIP LOCKED");
    expect(params[0]).toBe(999);
    expect(sql).toContain("s.max_calls_per_hour");
    expect(params[2]).toBe(AI_APPLY_DISPATCH_BUDGET_PER_MINUTE);
  });

  it("awaits a registered handler and records completion", async () => {
    mocks.query.mockResolvedValue([item]);
    const handler = vi.fn().mockResolvedValue({ eventType: "agent_answer_matcher_completed", payload: { outcome: "ok" } });
    const result = await dispatchAiApplyOutbox({ handlers: { ai_apply_answer_matcher: handler } });
    expect(handler).toHaveBeenCalledWith(item);
    expect(result).toMatchObject({ claimed: 1, done: 1, skipped: 0, retried: 0, failed: 0 });
    expect(mocks.sql).toHaveBeenCalled();
  });

  it("caps a single minute invocation at four in-flight handlers", async () => {
    mocks.query.mockResolvedValue(Array.from({ length: AI_APPLY_DISPATCH_MAX_BATCH }, (_, index) => ({
      ...item, id: `outbox-${index}`, automation_id: index % 2 ? "ai_apply_answer_matcher" : "ai_apply_blocker_triage",
    })));
    let active = 0;
    let peak = 0;
    const handler = async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 5));
      active--;
      return { eventType: "agent_completed", payload: {} };
    };
    const result = await dispatchAiApplyOutbox({ budget: 999, handlers: {
      ai_apply_answer_matcher: handler,
      ai_apply_blocker_triage: handler,
    } });
    expect(result.claimed).toBe(AI_APPLY_DISPATCH_MAX_BATCH);
    expect(peak).toBe(AI_APPLY_DISPATCH_MAX_BATCH);
    expect(mocks.query.mock.calls.at(-1)?.[1]?.[2]).toBe(AI_APPLY_DISPATCH_BUDGET_PER_MINUTE);
  });

  it("marks unknown handlers skipped instead of trying an arbitrary model call", async () => {
    mocks.query.mockResolvedValue([item]);
    const result = await dispatchAiApplyOutbox({ handlers: {} });
    expect(result.skipped).toBe(1);
    expect(mocks.execute.mock.calls.at(-1)?.[1]).toEqual([item.id, "skipped", "handler_not_registered"]);
  });

  it("uses the 1/5/30 minute retries, then fails after the fourth failed execution", async () => {
    for (const [attempt, delay] of [[1, 1], [2, 5], [3, 30]] as const) {
      mocks.execute.mockClear();
      await expect(recordHandlerFailure("outbox-1", attempt)).resolves.toBe("pending");
      expect(mocks.execute.mock.calls[0][0]).toContain("next_attempt_at = now()");
      expect(mocks.execute.mock.calls[0][1]).toEqual(["outbox-1", delay]);
    }
    mocks.execute.mockClear();
    await expect(recordHandlerFailure("outbox-1", 4)).resolves.toBe("failed");
    expect(mocks.execute.mock.calls[0][0]).toContain("status = 'failed'");
  });
});
