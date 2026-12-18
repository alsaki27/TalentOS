import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ query: db.query }));
import {
  AutomationControlError, clearAutomationControlCache, isAiApplyPaused, isAutomationEffective,
  dbPilotCandidateIdsCached, dbPilotEnrollmentActiveCached, listAutomationControlStates, refreshAutomationSnapshot, setAutomationControl,
} from "@/server/services/automationControls";

const ACTOR = "11111111-1111-4111-8111-111111111111";
function install(rows: Record<string, boolean>) {
  db.query.mockImplementation(async (text: string) => {
    if (text.includes("to_regclass")) return [{ controls: "automation_controls", pilots: "ai_apply_pilot_candidates" }];
    if (text.startsWith("SELECT key")) {
      return Object.entries(rows).map(([key, enabled]) => ({ key, enabled, reason: null, updated_by: null, updated_at: null }));
    }
    if (text.includes("INSERT INTO automation_controls")) return [{ key: "x" }];
    return [];
  });
}

beforeEach(() => {
  vi.unstubAllEnvs();
  db.query.mockReset();
  clearAutomationControlCache();
});

describe("automation control service", () => {
  it("reads everything as off and not paused when the table is missing, without throwing", async () => {
    db.query.mockResolvedValue([{ controls: null, pilots: null }]);
    const states = await listAutomationControlStates();
    expect(states).toHaveLength(7);
    expect(states.every(state => !state.dbEnabled && !state.effective)).toBe(true);
    await expect(isAiApplyPaused()).resolves.toBe(false);
  });

  it("does not throw when the database errors", async () => {
    db.query.mockRejectedValue(new Error("boom"));
    await expect(isAutomationEffective("ae_live_handoff")).resolves.toBe(false);
    await expect(isAiApplyPaused()).resolves.toBe(false);
  });

  it("is effective only when the environment allows it and the row is enabled", async () => {
    install({ ae_live_handoff: true });
    await expect(isAutomationEffective("ae_live_handoff")).resolves.toBe(false);
    vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "true");
    await expect(isAutomationEffective("ae_live_handoff")).resolves.toBe(true);
    await expect(isAutomationEffective("account_recovery")).resolves.toBe(false);
  });

  it("requires rollout=pilot and pilot source=database for the DB pilot control", async () => {
    install({ ai_apply_db_pilot_enrollment: true });
    vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
    expect(await isAutomationEffective("ai_apply_db_pilot_enrollment")).toBe(false);
    vi.stubEnv("AI_APPLY_PILOT_SOURCE", "database");
    expect(await isAutomationEffective("ai_apply_db_pilot_enrollment")).toBe(true);
  });

  it("pause switches every other key off but reports itself", async () => {
    install({ ai_apply_pause_all: true, ae_live_handoff: true, account_recovery: true });
    vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "true");
    vi.stubEnv("ACCOUNT_RECOVERY_ENABLED", "true");
    const states = await listAutomationControlStates();
    expect(states.filter(state => state.key !== "ai_apply_pause_all").every(state => !state.effective)).toBe(true);
    expect(states.find(state => state.key === "ae_live_handoff")).toMatchObject({ envAllows: true, dbEnabled: true, effective: false });
    expect(states.find(state => state.key === "ai_apply_pause_all")?.effective).toBe(true);
    await expect(isAiApplyPaused()).resolves.toBe(true);
  });

  it("keeps paused DB pilot new work off while permitting an explicit ceiling-bound in-flight scope", async () => {
    install({ ai_apply_pause_all: true, ai_apply_db_pilot_enrollment: true });
    vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
    vi.stubEnv("AI_APPLY_PILOT_SOURCE", "database");
    await refreshAutomationSnapshot();
    expect(dbPilotEnrollmentActiveCached()).toBe(false);
    expect(dbPilotCandidateIdsCached()).toBeNull();
    expect(dbPilotEnrollmentActiveCached(true)).toBe(true);
  });

  it("never restores an in-flight DB pilot scope when its switch, ceiling or table is unavailable", async () => {
    for (const missing of ["switch", "ceiling", "table"] as const) {
      clearAutomationControlCache();
      vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
      vi.stubEnv("AI_APPLY_PILOT_SOURCE", missing === "ceiling" ? undefined : "database");
      install({ ai_apply_pause_all: true, ai_apply_db_pilot_enrollment: missing !== "switch" });
      if (missing === "table") db.query.mockResolvedValue([{ controls: null, pilots: null }]);
      await refreshAutomationSnapshot();
      expect(dbPilotEnrollmentActiveCached(true)).toBe(false);
    }
  });

  it("caches for 30 seconds", async () => {
    install({});
    await isAutomationEffective("ats_preparation");
    const calls = db.query.mock.calls.length;
    await isAutomationEffective("account_recovery");
    await isAiApplyPaused();
    expect(db.query.mock.calls.length).toBe(calls);
    vi.useFakeTimers({ now: Date.now() + 31_000, toFake: ["Date"] });
    try {
      await isAutomationEffective("ats_preparation");
      expect(db.query.mock.calls.length).toBeGreaterThan(calls);
    } finally { vi.useRealTimers(); }
  });

  it("lets queue reads and stage saves finish when an earlier request's database read is still pending", async () => {
    install({ ai_apply_pause_all: true });
    const firstRead = Promise.withResolvers<unknown[]>();
    db.query.mockReturnValueOnce(firstRead.promise);
    const earlierRequest = refreshAutomationSnapshot();
    try {
      await expect(Promise.race([
        Promise.all([refreshAutomationSnapshot(), isAiApplyPaused()]),
        new Promise(resolve => setTimeout(() => resolve("blocked by earlier request"), 100)),
      ])).resolves.toEqual([undefined, true]);
    } finally {
      firstRead.resolve([{ controls: null, pilots: null }]);
      await earlierRequest;
    }
    await expect(isAiApplyPaused()).resolves.toBe(true);
  });

  it("shares at most one best-effort warmup across repeated cached enrollment checks", async () => {
    install({});
    const warmup = Promise.withResolvers<unknown[]>();
    db.query.mockReturnValueOnce(warmup.promise);
    for (let i = 0; i < 50; i++) expect(dbPilotEnrollmentActiveCached()).toBe(false);
    expect(db.query).toHaveBeenCalledTimes(1);
    await refreshAutomationSnapshot();
    warmup.resolve([]);
  });

  it("refuses to enable a control when the environment ceiling is off", async () => {
    install({});
    const error = await setAutomationControl("ats_preparation", true, "Pilot start", ACTOR).catch(e => e);
    expect(error).toBeInstanceOf(AutomationControlError);
    expect(error).toMatchObject({ code: "env_ceiling_off", status: 409 });
    expect(error.message).toContain("AI_APPLY_ATS_PREPARATION_ENABLED");
    expect(db.query.mock.calls.some(call => String(call[0]).includes("INSERT INTO automation_controls"))).toBe(false);
  });

  it("always allows turning a control off and pausing, and validates the reason", async () => {
    install({});
    await expect(setAutomationControl("ats_preparation", false, "Turning off", ACTOR)).resolves.toMatchObject({ key: "ats_preparation" });
    await expect(setAutomationControl("ai_apply_pause_all", true, "Stop everything", ACTOR)).resolves.toMatchObject({ key: "ai_apply_pause_all" });
    await expect(setAutomationControl("ats_preparation", false, "no", ACTOR)).rejects.toMatchObject({ code: "invalid_reason" });
    await expect(setAutomationControl("ats_preparation", false, "x".repeat(301), ACTOR)).rejects.toMatchObject({ code: "invalid_reason" });
  });

  it("reports a missing table on write as not installed", async () => {
    db.query.mockRejectedValue(new Error('relation "automation_controls" does not exist'));
    await expect(setAutomationControl("ai_apply_pause_all", true, "Stop everything", ACTOR))
      .rejects.toMatchObject({ code: "not_installed", status: 503 });
  });
});
