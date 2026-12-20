import { beforeEach, describe, expect, it, vi } from "vitest";

const ctl = vi.hoisted(() => ({ paused: vi.fn() }));
const db = vi.hoisted(() => ({ queryOne: vi.fn(), query: vi.fn(), sql: vi.fn() }));
vi.mock("@/server/services/automationControls", () => ({
  isAiApplyPaused: ctl.paused, refreshAutomationSnapshot: async () => undefined,
  isAutomationEffective: async () => false, isAutomationEffectiveCached: () => false,
  isAutomationEnabledIgnoringPause: async () => false,
  dbPilotCandidateIdsCached: () => null, dbPilotEnrollmentActiveCached: () => false,
}));
vi.mock("@/server/db/neon", () => ({ queryOne: db.queryOne, query: db.query, sql: db.sql, execute: vi.fn() }));

import { routeAiApplyTicket } from "@/server/services/aiApplyRoutingService";
import { claimBrowserQueueJob } from "@/server/services/browserWorkerQueueService";

const U = "11111111-1111-4111-8111-111111111111";
const APP = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
  db.sql.mockReturnValue({
    query: (text: string) => text,
    transaction: async ([lock, claim]: string[]) => {
      expect(lock).toContain("UPDATE browser_worker_queue_workers");
      return [[], [await db.queryOne(claim)]];
    },
  });
  db.queryOne.mockResolvedValue({ authorized: true, job: null });
});

describe("pause gates", () => {
  it("routing returns routing_blocked/automation_paused without touching the database", async () => {
    ctl.paused.mockResolvedValue(true);
    await expect(routeAiApplyTicket(APP, U, "key-1")).resolves.toEqual({
      status: "routing_blocked", requestId: null, reason: "automation_paused",
    });
    expect(db.sql).not.toHaveBeenCalled();
    expect(db.query).not.toHaveBeenCalled();
  });

  async function claimSql(paused: boolean) {
    ctl.paused.mockResolvedValue(paused);
    const request = new Request("https://t.test", { headers: { authorization: `Bearer tbwq_${"a".repeat(64)}` } });
    await claimBrowserQueueJob(request, { profiles: [{ candidateId: APP, profileRef: APP, profileVersion: "v1" }] });
    return String(db.queryOne.mock.calls[0]?.[0] ?? "");
  }

  it("claims keep today's AI Apply enrollment filter when not paused", async () => {
    const text = await claimSql(false);
    expect(text).toContain("queue_lane' IS DISTINCT FROM 'ai_apply' OR");
    expect(text).not.toContain("OR q.status = 'leased')");
  });

  it("paused claims only let non-AI-Apply lanes and already leased work through", async () => {
    const text = await claimSql(true);
    expect(text).toContain("queue_lane' IS DISTINCT FROM 'ai_apply' OR q.status = 'leased')");
  });
});
