import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";
import { runAnswerMatcher } from "@/lib/ai/ai-apply-agents/answerMatcher";
import { runAnswerDrafterAgent } from "@/lib/ai/ai-apply-agents/answerDrafter";
import { runAiApplyBlockerTriage } from "@/server/services/aiApplyAgents/blockerTriageService";
import { runAiApplyReviewChecker } from "@/server/services/aiApplyAgents/reviewCheckerService";
const stub=vi.hoisted(()=>({mode:vi.fn(),route:vi.fn(),audit:vi.fn(),suggest:vi.fn()}));
vi.mock("@/server/services/aiApplyAgents/aiApplyAgentSettings",()=>({getAiApplyAgentSetting:stub.mode}));
vi.mock("@/lib/ai/routing",()=>({callWithUsageTracking:stub.route,assertNotTruncated:vi.fn()}));
vi.mock("@/server/services/aiApplyAgents/aiApplySuggestions",()=>({recordAiApplyAgentRun:stub.audit,recordAiApplyAgentSuggestion:stub.suggest}));
describe("Synthetic evaluation isolation",()=>{
  beforeEach(()=>{
    vi.clearAllMocks();
    vi.stubEnv("TALENTOS_SYNTHETIC_TRACE","lab1-12345678-1");
    stub.mode.mockResolvedValue({mode:"suggest"});
    stub.audit.mockResolvedValue("test-run");
    stub.route.mockResolvedValue({result:'{"matches":[]}'});
  });
  afterEach(()=>vi.unstubAllEnvs());
  const input={questions:[],facts:[],globalAnswers:[]};
  it("annotates only this test and never writes a production suggestion",async()=>{
    const r=await runAnswerMatcher(input,{});
    expect(r.outcome).toBe("ok");
    expect(r.runId).toBe("test-run");
    expect(stub.route.mock.calls[0][1].promptVersion).toBe("lab1-12345678-1-answer-matcher-v3");
    expect(stub.audit.mock.calls[0][0]).toMatchObject({applicationId:null,candidateId:null,promptVersion:"lab1-12345678-1-answer-matcher-v3"});
    expect(stub.suggest).not.toHaveBeenCalled();
  });
  it.each([{candidateId:"x"},{applicationId:"x"},{workflowId:"x"},{benchmarkMode:true},{userId:"x"}])("rejects non-test contexts %j",async ctx=>{
    await expect(runAnswerMatcher(input,ctx)).rejects.toThrow("non-test");
    expect(stub.route).not.toHaveBeenCalled();
  });
  it.each(["off","shadow","auto"])("does not override %s",async mode=>{
    stub.mode.mockResolvedValue({mode});
    await expect(runAnswerMatcher(input,{})).rejects.toThrow("Suggest");
    expect(stub.route).not.toHaveBeenCalled();
  });
  it("checks the other agent entry points without dispatch",async()=>{
    await expect(runAnswerDrafterAgent({question:"Tools",options:[],resumeSummary:"",approvedFacts:[],submissionHistory:[]},{requestId:"real"})).rejects.toThrow("non-test");
    await expect(runAiApplyBlockerTriage({} as never,undefined,"real")).rejects.toThrow("non-test");
    await expect(runAiApplyReviewChecker({approvedPacket:{approvedFacts:[]}} as never,{applicationId:"real"})).rejects.toThrow("non-test");
    await expect(runAiApplyAgent({automationId:"ai_apply_form_navigator",applyAuto:vi.fn()} as never)).rejects.toThrow("non-test");
    await expect(runAiApplyAgent({automationId:"ai_apply_receipt_matcher"} as never)).rejects.toThrow("non-test");
    expect(stub.route).not.toHaveBeenCalled();
  });
});
