import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyNavigatorRuntime } from "@/lib/navigatorRuntime";

const mocks = vi.hoisted(() => ({ queryOne: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ queryOne: mocks.queryOne, execute: vi.fn() }));
import { getAiApplyNavigatorClaimContract } from "@/server/services/aiApplyAgents/aiApplyAgentSettings";

const off = { navigatorMode: "off", navigatorBudget: { maxRounds: 0, maxMinutes: 0, minConfidence: null } };
const context = { eligible: true, paused: false, portal: "greenhouse" };

describe("default-off navigator claim contract", () => {
  beforeEach(() => {
    vi.stubEnv("TALENTOS_FORM_NAVIGATOR_ENABLED", "true");
    mocks.queryOne.mockReset();
    mocks.queryOne.mockResolvedValue({ automation_id: "ai_apply_form_navigator", mode: "shadow", auto_min_confidence: 0.9, max_calls_per_hour: 60 });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("applies the deployed budget only for an eligible unpaused Suggest claim", async () => {
    vi.stubEnv("TALENTOS_FORM_NAVIGATOR_MAX_ROUNDS", undefined);
    vi.stubEnv("TALENTOS_FORM_NAVIGATOR_MAX_MINUTES", undefined);
    const flags = { AI_APPLY_AGENTS_ENABLED:"true", AI_APPLY_ATS_PREPARATION_ENABLED:"true" };
    mocks.queryOne.mockResolvedValue({mode:"suggest",auto_min_confidence:0.95,max_calls_per_hour:60});
    applyNavigatorRuntime(flags, "");
    expect(await getAiApplyNavigatorClaimContract(context)).toEqual(off);
    applyNavigatorRuntime(flags, "suggest-3x5");
    expect(await getAiApplyNavigatorClaimContract(context)).toEqual({
      navigatorMode:"suggest",navigatorBudget:{maxRounds:3,maxMinutes:5,minConfidence:0.95},
    });
    expect(await getAiApplyNavigatorClaimContract({...context,paused:true})).toEqual(off);
    applyNavigatorRuntime({...flags,TALENTOS_FORM_NAVIGATOR_MAX_ROUNDS:"1"}, "suggest-3x5");
    expect((await getAiApplyNavigatorClaimContract(context)).navigatorBudget.maxRounds).toBe(1);
    for (const env of [{}, {...flags,TALENTOS_FORM_NAVIGATOR_ENABLED:"false"},
      {...flags,TALENTOS_FORM_NAVIGATOR_MAX_MINUTES:"6"}, {...flags,AI_APPLY_AGENTS_ENABLED:"false"}]) {
      applyNavigatorRuntime(env, "suggest-3x5");
      expect(await getAiApplyNavigatorClaimContract(context)).toEqual(off);
    }
  });

  it("carries shadow settings with zero rounds and minutes until OD-3 is resolved", async () => {
    expect(await getAiApplyNavigatorClaimContract(context)).toEqual({ navigatorMode: "shadow", navigatorBudget: { maxRounds: 0, maxMinutes: 0, minConfidence: 0.9 } });
  });
  it("uses null for an unset confidence without choosing an operational threshold", async () => {
    mocks.queryOne.mockResolvedValue({ automation_id: "ai_apply_form_navigator", mode: "shadow", auto_min_confidence: null, max_calls_per_hour: 60 });
    expect(await getAiApplyNavigatorClaimContract(context)).toEqual({ navigatorMode: "shadow", navigatorBudget: { maxRounds: 0, maxMinutes: 0, minConfidence: null } });
  });
  it.each([null, { mode: "unknown" }, { mode: "shadow", auto_min_confidence: -0.1 }, { mode: "shadow", auto_min_confidence: 1.1 }, { mode: "shadow", auto_min_confidence: NaN }, { mode: "shadow", auto_min_confidence: Infinity }, { mode: "shadow", auto_min_confidence: "0.9" }])("keeps missing or malformed settings off: %j", async (setting) => {
    mocks.queryOne.mockResolvedValue(setting);
    expect(await getAiApplyNavigatorClaimContract(context)).toEqual(off);
  });
  it("keeps an unreadable settings table off while allowing the caller to continue", async () => {
    mocks.queryOne.mockRejectedValue(new Error("settings unavailable"));
    expect(await getAiApplyNavigatorClaimContract(context)).toEqual(off);
  });
  it.each(["off", "suggest", "auto"])("keeps %s mode disabled without explicit limits", async (mode) => {
    mocks.queryOne.mockResolvedValue({ mode, auto_min_confidence: 0.9 });
    expect(await getAiApplyNavigatorClaimContract(context)).toEqual(off);
  });
  it("requires explicit bounded budgets and a high threshold before exposing fact matching", async () => {
    mocks.queryOne.mockResolvedValue({ mode: "suggest", auto_min_confidence: 0.95 });
    vi.stubEnv("TALENTOS_FORM_NAVIGATOR_MAX_ROUNDS", "2");
    vi.stubEnv("TALENTOS_FORM_NAVIGATOR_MAX_MINUTES", "3");
    expect(await getAiApplyNavigatorClaimContract(context)).toEqual({
      navigatorMode: "suggest", navigatorBudget: { maxRounds: 2, maxMinutes: 3, minConfidence: 0.95 },
    });
    for (const portal of ["generic","workday","lever","ashby"]) {
      expect((await getAiApplyNavigatorClaimContract({ ...context, portal })).navigatorMode).toBe("suggest");
    }
    for (const portal of [undefined, "linkedin", "indeed", "unknown"]) {
      expect(await getAiApplyNavigatorClaimContract({ ...context, portal })).toEqual(off);
    }
    for (const [rounds, minutes] of [["0","1"], ["1",""], ["2.0","1"], ["4","1"], ["1","6"], ["1","-1"]]) {
      vi.stubEnv("TALENTOS_FORM_NAVIGATOR_MAX_ROUNDS", rounds);
      vi.stubEnv("TALENTOS_FORM_NAVIGATOR_MAX_MINUTES", minutes);
      expect(await getAiApplyNavigatorClaimContract(context)).toEqual(off);
    }
    vi.stubEnv("TALENTOS_FORM_NAVIGATOR_MAX_ROUNDS", "1");
    vi.stubEnv("TALENTOS_FORM_NAVIGATOR_MAX_MINUTES", "1");
    for (const confidence of [null, 0.949, 1.1, "0.95", NaN]) {
      mocks.queryOne.mockResolvedValue({ mode: "suggest", auto_min_confidence: confidence });
      expect(await getAiApplyNavigatorClaimContract(context)).toEqual(off);
    }
  });
  it.each([{ eligible: true, paused: true }, { eligible: false, paused: false }])("keeps paused or ineligible claims off: %j", async (input) => {
    expect(await getAiApplyNavigatorClaimContract(input)).toEqual(off);
    expect(mocks.queryOne).not.toHaveBeenCalled();
  });
  it("keeps the absent environment ceiling off without querying settings", async () => {
    vi.stubEnv("TALENTOS_FORM_NAVIGATOR_ENABLED", "");
    expect(await getAiApplyNavigatorClaimContract(context)).toEqual(off);
    expect(mocks.queryOne).not.toHaveBeenCalled();
  });
});
