import { describe, it, expect, beforeEach, vi } from "vitest";
import { reconcileOpinions, verificationTrigger } from "@/lib/ai/ai-apply-agents/secondOpinion";
import { runAnswerDrafterAgent } from "@/lib/ai/ai-apply-agents/answerDrafter";
import { runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";
import { guardFormNavigator, parseFormNavigatorOutput, buildFormNavigatorUserText, FACT_MATCH_RESPONSE_SCHEMA, FACT_MATCH_SYSTEM, type FormNavigatorInput, type FormNavigatorOutput } from "@/lib/ai/ai-apply-agents/formNavigator";
const mock=vi.hoisted(()=>({budget:vi.fn(),setting:vi.fn(),tracked:vi.fn(),audit:vi.fn(),suggest:vi.fn()}));
vi.mock("@/server/db/neon",()=>({ queryOne: mock.budget }));
vi.mock("@/lib/ai/routing",()=>({callWithUsageTracking:mock.tracked, assertNotTruncated:vi.fn()}));
vi.mock("@/server/services/aiApplyAgents/aiApplyAgentSettings",()=>({getAiApplyAgentSetting:mock.setting}));
vi.mock("@/server/services/aiApplyAgents/aiApplySuggestions",()=>({recordAiApplyAgentRun:mock.audit,recordAiApplyAgentSuggestion:mock.suggest}));
const input={question:"Which GIS tool appears in your skills?",options:["QGIS","ArcGIS Pro"],resumeSummary:"Skills: QGIS, ArcGIS Pro",approvedFacts:[],submissionHistory:[]};
const draft=(proposedValue="QGIS")=>({question:input.question,proposedValue,valueKind:"option",needsCandidate:false,confidence:.99,
  sources:[{type:"resume",ref:"resume_summary",quote:proposedValue}]});
const fake=(response:unknown,model="glm-5.3-flash")=>({providerName:"opencode",model,result:JSON.stringify(response),inputTokens:40,outputTokens:20});
describe("independent check within a suggestion",()=>{
  beforeEach(()=>{
    vi.resetAllMocks();
    mock.setting.mockResolvedValue({mode:"suggest",auto_min_confidence:null});
    mock.budget.mockResolvedValue({allowed:true}); mock.audit.mockResolvedValue("logged");
    mock.tracked.mockResolvedValueOnce(fake(draft()));
  });
  it.each([true, false])("checks a high-confidence historical citation independently (agreement %s)", async agree => {
    const ref = "history:20000000-0000-4000-8000-000000000002:5";
    const reply = (value: string) => ({ ...draft(value), sources: [{ type: "submission_history", ref, quote: value }] });
    mock.tracked.mockReset().mockResolvedValueOnce(fake(reply("QGIS")))
      .mockResolvedValueOnce(fake(reply(agree ? "QGIS" : "ArcGIS Pro"), "qwen3.7-plus"));
    const result = await runAnswerDrafterAgent({ ...input, resumeSummary: "",
      submissionHistory: [{ id: ref, question: "GIS tools", answer: "QGIS, ArcGIS Pro" }] });
    expect(mock.tracked).toHaveBeenCalledTimes(2);
    expect(result.verification).toMatchObject({ trigger: "citation", status: agree ? "agreed" : "disagreed" });
    expect(mock.suggest).toHaveBeenCalledTimes(agree ? 1 : 0);
  });
  it("uses the same bounded evidence without exposing the first reply and never creates a second suggestion",async()=>{
    mock.tracked.mockImplementationOnce(async (id,ctx,invoke)=>{
      expect(id).toBe("ai_apply_answer_drafter");
      expect(ctx).toMatchObject({aiApplyVerification:true,maxProviderAttempts:1});
      expect(ctx.promptVersion).toMatch(/-verify-v1$/);
      const send=vi.fn().mockResolvedValue({content:[{type:"text",text:JSON.stringify(draft())}]});
      const result=await invoke({send});
      const request=send.mock.calls[0][0];
      expect(request.timeoutMs).toBe(30000);
      expect(request.responseSchema).toBeDefined();
      expect(request.tools).toEqual([]);
      expect(request.messages).toHaveLength(1);
      expect(JSON.parse(request.messages[0].content[0].text)).toEqual({...input,resumeSourceRef:"resume_summary"});
      return {...fake(draft(),"qwen3.7-plus"),result};
    });
    const r=await runAnswerDrafterAgent(input);
    expect(r).toMatchObject({outcome:"ok",output:{proposedValue:"QGIS"},verification:{status:"agreed",trigger:"citation"}});
    expect(mock.audit).toHaveBeenCalledTimes(2);
    expect(mock.audit.mock.calls[0][0]).toMatchObject({mode:"shadow",model:"qwen3.7-plus"});
    expect(mock.suggest).toHaveBeenCalledTimes(1);
  });
  it.each([["disagree",fake(draft("ArcGIS Pro"),"qwen3.7-plus")],["bad citation",fake(draft("MapInfo"),"qwen3.7-plus")],
    ["wrong model",fake(draft())],["invalid output",fake({},"qwen3.7-plus")]])("withholds the answer on %s",async(_,reply)=>{
    mock.tracked.mockResolvedValueOnce(reply);
    const r=await runAnswerDrafterAgent(input);
    expect(r.output).toMatchObject({needsCandidate:true,proposedValue:"",sources:[]});
    expect(mock.suggest).not.toHaveBeenCalled();
  });
  it("skips unavailable or capped routes",async()=>{
    mock.budget.mockResolvedValue({allowed:false});
    expect(await runAnswerDrafterAgent(input)).toMatchObject({verification:{status:"limited"},output:{needsCandidate:true}});
    expect(mock.suggest).not.toHaveBeenCalled();
    expect(mock.tracked).toHaveBeenCalledTimes(1);
  });
  it("withholds a draft after one failed independent call without retrying or writing a suggestion", async()=>{
    mock.tracked.mockRejectedValueOnce(new Error("timeout"));
    const r=await runAnswerDrafterAgent(input);
    expect(r).toMatchObject({verification:{status:"unavailable"},output:{needsCandidate:true,proposedValue:""}});
    expect(mock.tracked).toHaveBeenCalledTimes(2);
    expect(mock.suggest).not.toHaveBeenCalled();
  });
  it("will not let Qwen verify itself",async()=>{
    mock.tracked.mockReset().mockResolvedValueOnce(fake(draft(),"qwen3.7-plus"));
    expect(await runAnswerDrafterAgent(input)).toMatchObject({verification:{status:"not_independent"},output:{needsCandidate:true}});
    expect(mock.tracked).toHaveBeenCalledTimes(1);
  });
  it("never replaces an abstention with an unconfirmed draft",async()=>{
    mock.tracked.mockReset().mockResolvedValueOnce(fake({...draft(),needsCandidate:true})).mockResolvedValueOnce(fake(draft(),"qwen3.7-plus"));
    expect(await runAnswerDrafterAgent(input)).toMatchObject({output:{needsCandidate:true,proposedValue:""},verification:{status:"disagreed"}});
    expect(mock.suggest).not.toHaveBeenCalled();
  });
  it("does not trigger for a routine high-confidence fact or unrelated agent",()=>{
    expect(verificationTrigger("ai_apply_answer_drafter",{},null,{...draft(),sources:[{type:"fact"}]})).toBeNull();
    expect(verificationTrigger("ai_apply_receipt_matcher",{},null,{confidence:0})).toBeNull();
  });
  it("preserves human check and disagreement if the second model says ready",()=>{
    const first={overall:"check_first",checks:[{itemKey:"gpa",status:"mismatch"}]};
    expect(reconcileOpinions("ai_apply_review_checker",first,{overall:"ready",checks:[]})).toEqual({agreed:false,output:first});
  });
  it("never accepts a second-model action or a mismatched fact",()=>{
    const first={actions:[{controlId:"f1",factId:"d",type:"fill_fact"},{controlId:"f2",factId:"b",type:"fill_fact"}]};
    const other={actions:[first.actions[1],{...first.actions[0],factId:"wrong"}]};
    expect(reconcileOpinions("ai_apply_form_navigator",first,other).output?.actions).toEqual([{type:"stop",controlId:"f1"},first.actions[1]]);
  });
  it("clears an unmatched conversion rather than exposing its source number",()=>{
    const a={question:"Months of experience using CAD",factId:"1",globalAnswerId:null,sameMeaning:true,convertedValue:30,confidence:1};
    const result=reconcileOpinions("ai_apply_answer_matcher",{matches:[a]},null);
    expect(result.output?.matches[0]).toMatchObject({factId:null,sameMeaning:false});
    expect(result.output?.matches[0]).not.toHaveProperty("convertedValue");
  });
});

describe("independent navigator proposals",()=>{
  const input:FormNavigatorInput = {
    controls:[{controlId:"f1",role:"text",label:"Current company",required:true,nearText:"",currentValueKind:"empty",options:[]}],
    approvedFacts:[{factId:"a",question:"Current employer"},{factId:"b",question:"Previous employer"}],stepHeadings:[],
  };
  const plan=(confidence:number, factId="a")=>({actions:[{type:"fill_fact",controlId:"f1",factId}],confidence,reason:"match"});
  const run=()=>runAiApplyAgent<FormNavigatorInput,FormNavigatorOutput>({
    automationId:"ai_apply_form_navigator",promptVersion:"form-evidence-match-v4",input,system:FACT_MATCH_SYSTEM,
    buildUserText:buildFormNavigatorUserText,responseSchema:FACT_MATCH_RESPONSE_SCHEMA,parse:parseFormNavigatorOutput,
    guard:(out,data)=>guardFormNavigator(out,data,.95),summarize:r=>({confidence:r.confidence}),confidence:r=>r.confidence,
    maxTokens:1400,timeoutMs:30000,suggestionKind:"form_navigation",suggestionPayload:r=>({reason:r.reason}),
    context:{applicationId:"app"},candidateId:"candidate",verificationLease:{id:"lease",rounds:3,minutes:5},
  });
  beforeEach(()=>{
    vi.resetAllMocks();
    mock.setting.mockResolvedValue({mode:"suggest",auto_min_confidence:null});
    mock.budget.mockResolvedValue({allowed:true,remaining:60000});
    mock.audit.mockResolvedValue("logged");
    mock.tracked.mockResolvedValueOnce(fake(plan(.85)));
  });
  it("uses the second response only if it independently clears the threshold and agrees on every action",async()=>{
    mock.tracked.mockResolvedValueOnce(fake(plan(.97),"qwen3.7-plus"));
    expect(await run()).toMatchObject({outcome:"ok",verification:{status:"agreed"},output:{confidence:.97,actions:plan(.97).actions}});
    expect(mock.suggest).toHaveBeenCalledTimes(1);
  });
  it.each([plan(.94),plan(.99,"b"),plan(1,"absent"),{...plan(1),actions:[]}])("never accepts a weak or different independent proposal",async output=>{
    mock.tracked.mockResolvedValueOnce(fake(output,"qwen3.7-plus"));
    expect(await run()).toMatchObject({outcome:"guard_rejected",output:null});
    expect(mock.suggest).not.toHaveBeenCalled();
  });
  it("rejects an invalid ID without asking the second model",async()=>{
    mock.tracked.mockReset().mockResolvedValueOnce(fake(plan(.4,"foreign")));
    expect(await run()).toMatchObject({outcome:"guard_rejected",rejected:"fact_fill_not_allowed"});
    expect(mock.tracked).toHaveBeenCalledTimes(1);
  });
  it("does not start a check near the end of a lease",async()=>{
    mock.budget.mockResolvedValue({allowed:true,remaining:500});
    expect(await run()).toMatchObject({outcome:"guard_rejected",verification:{status:"limited"}});
    expect(mock.tracked).toHaveBeenCalledTimes(1);
  });
});
