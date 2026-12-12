import { beforeEach, describe, expect, it, vi } from "vitest";

const ctl = vi.hoisted(() => ({
  effective: vi.fn(), paused: vi.fn(), ignoringPause: vi.fn(),
  cached: vi.fn(), pilotIds: vi.fn(), pilotActive: vi.fn(),
}));
const dispatch = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/automationControls", () => ({
  isAutomationEffective: ctl.effective, isAiApplyPaused: ctl.paused, isAutomationEnabledIgnoringPause: ctl.ignoringPause,
  isAutomationEffectiveCached: ctl.cached, dbPilotCandidateIdsCached: ctl.pilotIds,
  dbPilotEnrollmentActiveCached: ctl.pilotActive, refreshAutomationSnapshot: async () => undefined,
}));
vi.mock("@/server/db/neon", () => ({
  queryOne: vi.fn(async () => ({ events: "e", outbox: "o", settings: "s", idempotencyColumn: true, idempotencyIndex: true })),
}));
vi.mock("@/server/services/aiApplyAgents/aiApplyOutboxDispatcher", () => ({ dispatchAiApplyOutbox: dispatch }));

import { POST as agentsCron } from "@/app/api/cron/ai-apply-agents/route";
import { configuredAtsPreparationPolicies } from "@/server/services/browserWorkerEmployerPolicy";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const APP = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  ctl.effective.mockResolvedValue(false);
  ctl.paused.mockResolvedValue(false);
  ctl.ignoringPause.mockResolvedValue(false);
  ctl.cached.mockReturnValue(false);
  ctl.pilotIds.mockReturnValue(null);
  ctl.pilotActive.mockReturnValue(false);
  vi.stubEnv("CRON_SECRET", "s3cret");
});

const cronRequest = () => new Request("https://t.test/api/cron/ai-apply-agents", { method: "POST", headers: { authorization: "Bearer s3cret" } });

describe("ticket events gate", () => {
  it("is off unless environment and control both allow it", async () => {
    vi.resetModules();
    const { isTicketEventRecordingAvailable } = await import("@/server/services/aiApplyAgents/ticketEvents");
    expect(await isTicketEventRecordingAvailable()).toBe(false);
    vi.stubEnv("AI_APPLY_TICKET_EVENTS_ENABLED", "true");
    expect(await isTicketEventRecordingAvailable()).toBe(false);
    ctl.effective.mockResolvedValue(true);
    expect(await isTicketEventRecordingAvailable()).toBe(true);
    expect(ctl.effective).toHaveBeenCalledWith("ai_apply_ticket_events");
  });
});

describe("agent dispatcher cron", () => {
  it("does nothing when the environment is off", async () => {
    ctl.effective.mockResolvedValue(true);
    expect((await (await agentsCron(cronRequest())).json()).status).toBe("disabled");
    expect(dispatch).not.toHaveBeenCalled();
  });
  it("does nothing when the control is off or AI Apply is paused", async () => {
    vi.stubEnv("AI_APPLY_AGENTS_ENABLED", "true");
    expect((await (await agentsCron(cronRequest())).json()).status).toBe("disabled");
    ctl.paused.mockResolvedValue(true);
    ctl.effective.mockResolvedValue(true);
    const response = await agentsCron(cronRequest());
    expect(response.status).toBe(200);
    expect((await response.json()).status).toBe("paused");
    expect(dispatch).not.toHaveBeenCalled();
  });
  it("dispatches when environment and control allow it", async () => {
    vi.stubEnv("AI_APPLY_AGENTS_ENABLED", "true");
    ctl.effective.mockResolvedValue(true);
    dispatch.mockResolvedValue({ claimed: 0, done: 0, skipped: 0, retried: 0, failed: 0 });
    expect((await (await agentsCron(cronRequest())).json()).status).toBe("ok");
    expect(dispatch).toHaveBeenCalledOnce();
  });
});

describe("ATS preparation gate", () => {
  it("needs the environment and the control", () => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", JSON.stringify([{ origin: "https://job-boards.greenhouse.io", portal: "greenhouse" }]));
    expect(configuredAtsPreparationPolicies()).toEqual([]);
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "true");
    expect(configuredAtsPreparationPolicies()).toEqual([]);
    ctl.cached.mockReturnValue(true);
    expect(configuredAtsPreparationPolicies()).toHaveLength(1);
  });
});

describe("pilot enrollment (adds to the environment pilot)", () => {
  async function load() {
    vi.resetModules();
    return import("@/server/services/aiApplyEnrollment");
  }
  function pilotEnv(extra: Record<string, string> = {}) {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
    vi.stubEnv("AI_APPLY_PILOT_SOURCE", "database");
    for (const [k, v] of Object.entries(extra)) vi.stubEnv(k, v);
  }

  it("is exactly today's behaviour when the control is not effective", async () => {
    pilotEnv({ AI_APPLY_PILOT_CANDIDATE_IDS: A });
    const m = await load();
    expect(m.isAiApplyEnrolled(A, APP)).toBe(true);
    expect(m.isAiApplyEnrolled(B, APP)).toBe(false);
    expect(m.aiApplyEnrollmentSql("a")).toBe(`(a.candidate_id = ANY('{${A}}'::uuid[]))`);
    expect(m.hasAiApplyEnrollment()).toBe(true);
  });

  it("keeps env candidates and application restriction, and adds DB candidates for all their tickets", async () => {
    pilotEnv({ AI_APPLY_PILOT_CANDIDATE_IDS: A, AI_APPLY_PILOT_APPLICATION_IDS: APP });
    ctl.pilotActive.mockReturnValue(true);
    ctl.pilotIds.mockReturnValue([B]);
    const m = await load();
    expect(m.isAiApplyEnrolled(A, APP)).toBe(true);
    expect(m.isAiApplyEnrolled(A, C)).toBe(false);
    expect(m.isAiApplyEnrolled(B, C)).toBe(true);
    expect(m.isAiApplyEnrolled(C, APP)).toBe(false);
    const sql = m.aiApplyEnrollmentSql("q");
    expect(sql).toContain(`q.application_id = ANY('{${APP}}'::uuid[])`);
    expect(sql).toContain("q.candidate_id IN (SELECT candidate_id FROM ai_apply_pilot_candidates WHERE active)");
  });

  it("an empty or malformed env list never widens on its own, but DB candidates still apply", async () => {
    pilotEnv({ AI_APPLY_PILOT_CANDIDATE_IDS: "not-a-uuid" });
    ctl.pilotActive.mockReturnValue(true);
    ctl.pilotIds.mockReturnValue([B]);
    const m = await load();
    expect(m.isAiApplyEnrolled(A, APP)).toBe(false);
    expect(m.isAiApplyEnrolled(B, APP)).toBe(true);
    expect(m.aiApplyEnrollmentSql("a")).toBe("(a.candidate_id IN (SELECT candidate_id FROM ai_apply_pilot_candidates WHERE active))");
  });

  it("with no env list and no effective control nothing is enrolled", async () => {
    pilotEnv();
    const m = await load();
    expect(m.isAiApplyEnrolled(B, APP)).toBe(false);
    expect(m.aiApplyEnrollmentSql("a")).toBe("FALSE");
    expect(m.hasAiApplyEnrollment()).toBe(false);
  });

  it("pause removes the DB candidates and leaves the env behaviour alone", async () => {
    pilotEnv({ AI_APPLY_PILOT_CANDIDATE_IDS: A });
    ctl.pilotActive.mockReturnValue(false); // not effective while paused
    ctl.pilotIds.mockReturnValue(null);
    const m = await load();
    expect(m.isAiApplyEnrolled(B, APP)).toBe(false);
    expect(m.isAiApplyEnrolled(A, APP)).toBe(true);
  });

  it("never applies outside pilot rollout and leaves rollout=all unchanged", async () => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    ctl.pilotActive.mockReturnValue(true);
    ctl.pilotIds.mockReturnValue([B]);
    vi.stubEnv("AI_APPLY_ROLLOUT", "all");
    let m = await load();
    expect(m.aiApplyEnrollmentSql("a")).toBe("TRUE");
    vi.stubEnv("AI_APPLY_ROLLOUT", "off");
    m = await load();
    expect(m.isAiApplyEnrolled(B, APP)).toBe(false);
    expect(m.aiApplyEnrollmentSql("a")).toBe("FALSE");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "false");
    vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
    m = await load();
    expect(m.isAiApplyEnrolled(B, APP)).toBe(false);
  });
});
