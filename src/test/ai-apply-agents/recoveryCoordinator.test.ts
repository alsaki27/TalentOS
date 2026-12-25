import { beforeEach, describe, expect, it, vi } from "vitest";
import { guardRecovery, parseRecovery, recoveryInput, recoveryPayload } from "@/lib/ai/ai-apply-agents/recoveryCoordinator";
import { runRecoveryCoordinator } from "@/server/services/aiApplyAgents/recoveryCoordinatorService";

const mocks = vi.hoisted(()=>({query:vi.fn(),setting:vi.fn(),run:vi.fn(),suggest:vi.fn(),ai:vi.fn()}));
vi.mock("@/server/db/neon",()=>({queryOne:mocks.query}));
vi.mock("@/server/services/aiApplyAgents/aiApplyAgentSettings",()=>({getAiApplyAgentSetting:mocks.setting}));
vi.mock("@/server/services/aiApplyAgents/aiApplySuggestions",()=>({
  recordAiApplyAgentRun:mocks.run,recordAiApplyAgentSuggestion:mocks.suggest,
}));
vi.mock("@/lib/ai/ai-apply-agents/runAiApplyAgent",()=>({runAiApplyAgent:mocks.ai}));

const url="https://recruiting.paylocity.com/Recruiting/Jobs/Apply/123?test=private";
const source={requestId:"10000000-0000-4000-8000-000000000001",applicationId:"app",candidateId:"candidate",
  reason:"ats_form_unverified",status:"needs_human"};
describe("recovery plans",()=>{
  it.each([
    ["step_controls_changed","inspect_form"],
    ["posting_unavailable","check_destination"],
    ["portal_discovery_only","check_destination"],
  ])("gives %s a reason-specific check and escalates repetition", (reason,expected)=>{
    const job="https://job-boards.greenhouse.io/test/jobs/12";
    expect(recoveryInput(reason,job,false)?.choices[0]).toBe(expected);
    expect(recoveryInput(reason,job,true)?.choices).toEqual(["escalate_repeat"]);
  });
  beforeEach(()=>{
    vi.resetAllMocks();
    mocks.setting.mockResolvedValue({mode:"suggest"});
    mocks.query.mockResolvedValue({jobUrl:url,repeated:false});
    mocks.run.mockResolvedValue("run");
  });
  it.each(["off","auto"])("does no work in %s mode",async mode=>{
    mocks.setting.mockResolvedValue({mode});
    expect(await runRecoveryCoordinator(source)).toBeNull();
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.ai).not.toHaveBeenCalled();
  });
  it.each(["missing_verified_contact","missing_required_answers","captcha_required","employer_sign_in_required","final_review_ready","unknown"])(
    "leaves %s with the existing handler",async reason=>{
      expect(await runRecoveryCoordinator({...source,reason})).toBeNull();
      expect(mocks.setting).not.toHaveBeenCalled();
    });
  it("skips stale requests and excluded providers",async()=>{
    mocks.query.mockResolvedValue(null);
    expect(await runRecoveryCoordinator(source)).toBeNull();
    expect(mocks.run).not.toHaveBeenCalled();
    expect(recoveryInput(source.reason,"https://jobs.indeed.ca/jobs/3",false)).toBeNull();
  });
  it("records a deterministic shadow plan without suggestions or inference",async()=>{
    mocks.setting.mockResolvedValue({mode:"shadow"});
    await runRecoveryCoordinator(source);
    expect(mocks.run).toHaveBeenCalledWith(expect.objectContaining({summary:expect.objectContaining({step:"check_step"})}));
    expect(mocks.suggest).not.toHaveBeenCalled();
    expect(mocks.ai).not.toHaveBeenCalled();
  });
  it("binds repeated stop escalation to this exact request and never retries",async()=>{
    mocks.query.mockResolvedValue({jobUrl:url,repeated:true});
    await runRecoveryCoordinator(source);
    expect(mocks.suggest).toHaveBeenCalledWith(expect.objectContaining({sourceRequestId:source.requestId,
      payload:expect.objectContaining({step:"escalate_repeat",repeated:true})}));
    expect(JSON.stringify(mocks.suggest.mock.calls)).not.toContain("private");
    expect(mocks.ai).not.toHaveBeenCalled();
  });
  it("treats a failed Freefall recovery of the same stop as a repeat",async()=>{
    mocks.query.mockResolvedValueOnce({jobUrl:url,repeated:false}).mockResolvedValueOnce({failed:true});
    await runRecoveryCoordinator(source);
    expect(mocks.query.mock.calls[1][1]).toEqual([source.applicationId,source.reason,14]);
    expect(mocks.suggest).toHaveBeenCalledWith(expect.objectContaining({payload:expect.objectContaining({step:"escalate_repeat"})}));
  });
  it("sends only a bounded technical record through the shared AI route",async()=>{
    await runRecoveryCoordinator({...source,reason:"unsupported_question_control"});
    const options=mocks.ai.mock.calls[0][0];
    expect(options.automationId).toBe("ai_apply_recovery_coordinator");
    expect(JSON.parse(options.buildUserText(options.input))).toEqual({
      platform:"paylocity",reason:"unsupported_question_control",repeated:false,choices:["inspect_form","inspect_adapter"],
    });
    expect(options.applyAuto).toBeUndefined();
    expect(options.suggestionSource.requestId).toBe(source.requestId);
    expect(guardRecovery({step:"check_access",confidence:1},options.input)).toHaveProperty("reject");
    expect(guardRecovery({step:"inspect_form",confidence:0.4},options.input)).toHaveProperty("reject");
    expect(recoveryPayload(options.input,"inspect_form").owner).toBe("Form Navigator");
    expect(parseRecovery('{"step":"submit","confidence":1}')).toHaveProperty("error");
    expect(parseRecovery('{"step":"inspect_form","confidence":1,"text":"submit"}')).toHaveProperty("error");
    expect(parseRecovery('{"step":"inspect_form","confidence":0.98}')).toEqual({step:"inspect_form",confidence:0.98});
  });
});
