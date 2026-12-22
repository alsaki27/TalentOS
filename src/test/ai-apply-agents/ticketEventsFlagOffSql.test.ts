import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  queryOne: vi.fn(),
  transaction: vi.fn(),
  transactions: [] as any[][],
}));

vi.mock("@/server/db/neon", () => ({
  query: mocks.query,
  queryOne: mocks.queryOne,
  sql: () => ({
    query: (text: string, params: unknown[] = []) => ({ __sql: { text, params, fullResults: false } }),
    transaction: mocks.transaction,
  }),
}));

import { routeAiApplyTicket } from "@/server/services/aiApplyRoutingService";
import { recordBrowserQueueResult } from "@/server/services/browserWorkerQueueService";

const applicationId = "11111111-1111-4111-8111-111111111111";
const actorId = "22222222-2222-4222-8222-222222222222";
const requestId = "33333333-3333-4333-8333-333333333333";

describe("ticket event SQL compatibility when recording is disabled", () => {
  beforeEach(() => {
    delete process.env.AI_APPLY_TICKET_EVENTS_ENABLED;
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", "false");
    mocks.query.mockReset();
    mocks.queryOne.mockReset();
    mocks.transactions.length = 0;
    mocks.transaction.mockReset().mockImplementation(async (queries: any[]) => {
      mocks.transactions.push(queries);
      return [[], [], [{ status: "queued", requestId, reason: null }]];
    });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("records the route without event-table checks and keeps request bindings", async () => {
    await routeAiApplyTicket(applicationId, actorId, "manual-route-key");

    const statements = mocks.transactions[0];
    const routeStatement = statements[statements.length - 1].__sql;
    expect(mocks.queryOne).not.toHaveBeenCalled();
    expect(routeStatement.text).not.toContain("ai_apply_ticket_events");
    expect(routeStatement.text).not.toContain("inserted_ticket_event");
    expect(routeStatement.text).not.toContain("job_application_routes");
    expect(routeStatement.text).not.toContain("application_route_id");
    expect(routeStatement.text).toContain("->'lab_controls')->>'paused','false')='false'");
    expect(routeStatement.text).toContain("->'profiles'->(a.candidate_id::text)->>'state','active')='active'");
    // Recording is optional. A PDF repair hold must still block dispatch.
    expect(routeStatement.text).toContain("IN ('manual_takeover','approved_pdf_restored_hold') THEN 'staff_handoff_changed'");
    expect(routeStatement.params).toEqual([applicationId, actorId, "ai:manual-route-key", null, false,
      expect.any(Array)]);
    expect(routeStatement.text).toContain("FROM applications a JOIN candidates c ON c.id = a.candidate_id");
    expect(routeStatement.text).toContain("WHERE a.id = $1");
  });

  it("preserves the worker result statement and parameters exactly, without a readiness query", async () => {
    mocks.queryOne.mockResolvedValue({ lane: "legacy", status: "failed", application_id: null });
    const request = new Request("https://talentos.test/api/worker/result", {
      headers: {
        authorization: `Bearer tbwq_${"a".repeat(64)}`,
        "x-browser-worker-lease": `tblq_${"b".repeat(64)}`,
      },
    });

    await recordBrowserQueueResult(request, requestId, { status: "failed", reason: "worker_crashed" });

    expect(mocks.queryOne).toHaveBeenCalledTimes(1);
    const [statement, params] = mocks.queryOne.mock.calls[0];
    expect(statement).not.toContain("ai_apply_ticket_events");
    expect(statement).not.toContain("inserted_ticket_event");
    expect(params).toHaveLength(7);
    expect(JSON.stringify({ sql: statement, params })).toMatchSnapshot();
  });
});
