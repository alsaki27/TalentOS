import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AutomationControlState } from "@/lib/automationTypes";

const mocks = vi.hoisted(() => ({ query: vi.fn(), requireUser: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query }));
vi.mock("@/lib/auth", () => ({ requireCurrentUser: mocks.requireUser }));

import { buildAutomationOverview } from "@/server/services/automationOverview";

const control: AutomationControlState = {
  key: "ai_apply_pause_all", label: "Pause all AI Apply automation", description: "x", envVar: null,
  envAllows: true, dbEnabled: false, effective: false, updatedAt: null, updatedBy: null, reason: null,
};
const deps = { controls: async () => [control], paused: async () => false };

function missingRelation(name: string) {
  return Object.assign(new Error(`relation "${name}" does not exist`), { code: "42P01" });
}

/** Route each statement to a canned result by the table it reads. */
function routeQueries(handlers: Array<[RegExp, () => unknown]>) {
  mocks.query.mockImplementation(async (text: string) => {
    for (const [pattern, handler] of handlers) {
      if (pattern.test(text)) {
        const out = handler();
        if (out instanceof Error) throw out;
        return out;
      }
    }
    return [];
  });
}

describe("buildAutomationOverview", () => {
  beforeEach(() => {
    mocks.query.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("nulls every section and lists each missing table when nothing is installed", async () => {
    mocks.query.mockImplementation(async (text: string) => {
      const table = ["ai_apply_outbox", "ai_usage_events", "employer_account_recovery_requests",
        "browser_handoff_tickets", "ai_automations", "applications", "browser_worker_queue_workers",
        "browser_worker_queue_jobs"].find((name) => new RegExp(`FROM\\s+${name}\\b`).test(text));
      throw missingRelation(table ?? "unknown_table");
    });
    const overview = await buildAutomationOverview(deps);
    expect(overview).toMatchObject({
      paused: false, queue: null, handoffs: null, workers: null, agents: null, outbox: null,
      recovery: null, answersNeeded: null, reviewReady: null, cost24hUsd: null,
    });
    expect(overview.controls).toEqual([control]);
    expect(overview.missing).toEqual([
      "ai_apply_outbox", "ai_automations", "ai_usage_events", "applications", "browser_handoff_tickets",
      "browser_worker_queue_jobs", "browser_worker_queue_workers", "employer_account_recovery_requests",
    ]);
  });

  it.each([
    ["queue", /queue_lane = 'ai_apply'\n\s+AND \(status IN/, "browser_worker_queue_jobs"],
    ["handoffs", /FROM browser_handoff_tickets/, "browser_handoff_tickets"],
    ["workers", /FROM browser_worker_queue_workers w/, "browser_worker_queue_workers"],
    ["agents", /FROM ai_automations a\n\s+LEFT JOIN ai_apply_agent_settings/, "ai_apply_agent_settings"],
    ["outbox", /FROM ai_apply_outbox/, "ai_apply_outbox"],
    ["recovery", /FROM employer_account_recovery_requests/, "employer_account_recovery_requests"],
    ["cost24hUsd", /FROM ai_usage_events/, "ai_usage_events"],
  ] as const)("a missing table nulls only the %s section", async (section, pattern, table) => {
    routeQueries([[pattern, () => missingRelation(table)]]);
    const overview = await buildAutomationOverview(deps);
    expect(overview[section]).toBeNull();
    expect(overview.missing).toEqual([table]);
    const others = (["queue", "handoffs", "workers", "agents", "outbox", "recovery", "cost24hUsd"] as const)
      .filter((name) => name !== section);
    for (const name of others) expect(overview[name]).not.toBeNull();
  });

  it("falls back to the section table when the error carries only the SQLSTATE", async () => {
    routeQueries([[/FROM ai_apply_outbox/, () => Object.assign(new Error("boom"), { code: "42P01" })]]);
    const overview = await buildAutomationOverview(deps);
    expect(overview.outbox).toBeNull();
    expect(overview.missing).toEqual(["ai_apply_outbox"]);
  });

  it("nulls a section on any other error, logs one data-free line, and does not list it as missing", async () => {
    routeQueries([[/FROM ai_apply_outbox/, () => Object.assign(new Error("secret@example.invalid exploded"), { code: "XX000" })]]);
    const overview = await buildAutomationOverview(deps);
    expect(overview.outbox).toBeNull();
    expect(overview.missing).toEqual([]);
    const lines = vi.mocked(console.error).mock.calls.map((call) => call.join(" "));
    expect(lines).toEqual(["[automation-overview] section outbox failed (code XX000)"]);
    expect(lines.join("")).not.toContain("secret@example.invalid");
  });

  it("shapes each section from query rows", async () => {
    routeQueries([
      [/queue_lane = 'ai_apply'\n\s+AND \(status IN/, () => [
        { status: "queued", count: "3" }, { status: "parked", count: "1" }, { status: "mystery", count: "9" },
      ]],
      [/FROM browser_handoff_tickets/, () => [{ open: "2", parked: "1", oldest_parked_minutes: "47" }]],
      [/FROM browser_worker_queue_workers w/, () => [
        { id: "w1", label: "PC One", last_seen_at: "2026-12-12T10:00:00.000Z", online: true, advertised: "2", current_application_id: "a1" },
        { id: "w2", label: "PC Two", last_seen_at: null, online: false, advertised: 0, current_application_id: null },
      ]],
      [/FROM ai_automations a\n\s+LEFT JOIN ai_apply_agent_settings/, () => [
        { automation_id: "ai_apply_answer_matcher", label: "Answer Matcher", mode: "suggest", max_calls_per_hour: 60,
          runs24h: "5", ok24h: "4", errors24h: "1", pending: "2" },
        { automation_id: "x", label: "No settings", mode: null, max_calls_per_hour: null, runs24h: "0", ok24h: "0", errors24h: "0", pending: "0" },
      ]],
      [/FROM ai_apply_outbox/, () => [{ pending: "4", running: "1", failed: "2", oldest_pending_minutes: "12" }]],
      [/FROM employer_account_recovery_requests/, () => [{ active: "1", failed24h: "2", completed24h: "3" }]],
      [/AND q.queue_lane = 'ai_apply' AND q.status = 'needs_human'/, () => [{ count: "6" }]],
      [/IN \('ready_for_review','ready_for_application'\)/, () => [{ count: "8" }]],
      [/FROM ai_usage_events/, () => [{ cost: "0.13000" }]],
    ]);
    const overview = await buildAutomationOverview({ controls: async () => [control], paused: async () => true });
    expect(overview.paused).toBe(true);
    expect(overview.queue).toEqual({
      queued: 3, leased: 0, parked: 1, prepared: 0, needs_human: 0, failed: 0, submission_unknown: 0,
    });
    expect(overview.handoffs).toEqual({ open: 2, parked: 1, oldestParkedMinutes: 47 });
    expect(overview.workers).toEqual([
      { id: "w1", label: "PC One", lastSeenAt: "2026-12-12T10:00:00.000Z", online: true, advertisedCandidates: 2, currentApplicationId: "a1" },
      { id: "w2", label: "PC Two", lastSeenAt: null, online: false, advertisedCandidates: 0, currentApplicationId: null },
    ]);
    expect(overview.agents?.[0]).toEqual({
      automationId: "ai_apply_answer_matcher", label: "Answer Matcher", mode: "suggest", maxCallsPerHour: 60,
      runs24h: 5, ok24h: 4, errors24h: 1, suggestionsPending: 2,
    });
    expect(overview.agents?.[1]).toMatchObject({ mode: null, maxCallsPerHour: null });
    expect(overview.outbox).toEqual({ pending: 4, running: 1, failed: 2, oldestPendingMinutes: 12 });
    expect(overview.recovery).toEqual({ active: 1, failed24h: 2, completed24h: 3 });
    expect(overview.answersNeeded).toBe(6);
    expect(overview.reviewReady).toBe(8);
    expect(overview.cost24hUsd).toBeCloseTo(0.13);
    expect(overview.missing).toEqual([]);
    expect(typeof overview.generatedAt).toBe("string");
  });

  it("yields null minutes when nothing is waiting and tolerates a failing controls dependency", async () => {
    routeQueries([
      [/FROM ai_apply_outbox/, () => [{ pending: "0", running: "0", failed: "0", oldest_pending_minutes: null }]],
    ]);
    const overview = await buildAutomationOverview({
      controls: async () => { throw new Error("controls down"); },
      paused: async () => { throw new Error("paused down"); },
    });
    expect(overview.outbox).toEqual({ pending: 0, running: 0, failed: 0, oldestPendingMinutes: null });
    expect(overview.controls).toEqual([]);
    expect(overview.paused).toBe(false);
  });

  it("only counts the ai_apply queue lane and scopes worker presence to two minutes", async () => {
    routeQueries([]);
    await buildAutomationOverview(deps);
    const sql = mocks.query.mock.calls.map((call) => String(call[0])).join("\n");
    expect(sql).toContain("queue_lane = 'ai_apply'");
    expect(sql).toContain("interval '2 minutes'");
    expect(sql).not.toMatch(/login_email|\bemail\b|password|reset_link|encrypted_payload|credential_hash|portal_origin/i);
  });
});
