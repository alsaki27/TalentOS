import { describe, expect, it } from "vitest";
import { questionGroupKey, requireDecisionLinks, type ObservedRun } from "@/server/services/aiApplyQuestionGroups";
import type { CandidateApplicationFact } from "@/lib/candidateApplicationFacts";

const question="Preferred shift";
const scope={host:"jobs.example.org",region:"US",tenant:"example",employer:"acme",company:"ACME",adapter:"workday",
  title:"Engineer",location:"Seattle",assignee:"staff",grant:"g"};
const run:ObservedRun={id:"r",candidate_id:"c",questions:[question],reason:"missing_required_answers",scope,
  choice_reports:[{question,choices:["Day","Night"]}]};
const digest=questionGroupKey(run,question)!;

describe("One current decision per compatible staff request",()=>{
  it("groups a repeated unqualified travel declaration only for identical posting context and menu semantics",()=>{
    const travel="Are you willing and able to meet the travel requirements for this role?";
    const record={...run,questions:[travel],choice_reports:[{question:travel,choices:["Yes","No"]}]};
    const key=questionGroupKey(record,travel);
    expect(questionGroupKey({...record,id:"peer"},travel)).toBe(key);
    expect(questionGroupKey({...record,id:"peer",scope:{...scope,title:"Traveling technician"}},travel)).not.toBe(key);
    expect(questionGroupKey({...record,id:"peer",choice_reports:[{question:travel,choices:["Yes, up to 75%","No"]}]},travel)).not.toBe(key);
    const constrained="Are you willing to travel 75%?";
    const changed={...record,questions:[constrained],choice_reports:[{question:constrained,choices:["Yes","No"]}]};
    expect(questionGroupKey(changed,constrained)).not.toBe(questionGroupKey({...changed,id:"peer"},constrained));
  });
  it("accepts reordered choices for the same candidate and scope",()=>{
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(questionGroupKey({...run,id:"peer",scope:{...scope,grant:"peer-grant"},
      choice_reports:[{question,choices:["Night","Day"]}]},question)).toBe(digest);
  });
  it.each(["host","tenant","employer","company","region","adapter","title","location","assignee"])(
    "separates a different %s",field=>{
      expect(questionGroupKey({...run,scope:{...scope,[field]:"changed"}},question)).not.toBe(digest);
    });
  it("does not merge candidates, ambiguous controls, unknown types, different options or job-specific prompts",()=>{
    expect(questionGroupKey({...run,candidate_id:"other"},question)).not.toBe(digest);
    for(const choice_reports of [null,[{question,choices:["Day","Day"]}],[{question,choices:["Day","Weekend"]}],
      [{question,choices:["Day","Night"],ambiguousChoices:["Night"]}]]){
      expect(questionGroupKey({...run,id:"peer",choice_reports},question)).not.toBe(digest);
    }
    for(const q of ["Salary for this role","Work authorization","Consent","This employer","Program experience"]){
      const record={...run,questions:[q],choice_reports:[{question:q,choices:["Yes","No"]}]};
      expect(questionGroupKey(record,q)).not.toBe(questionGroupKey({...record,id:"peer"},q));
    }
  });
  const fact:CandidateApplicationFact={id:"f",revision:3,candidateId:"c",jobId:null,section:"Screening",question,
    disposition:"known",valueKind:"option",value:"Day",sourceKind:"candidate_attested",sourceRef:"evidence",
    expiresAt:null,reviewedBy:"ae",reviewedAt:"2026-12-15T00:00:00Z",reviewState:"approved"};
  const link={request_id:run.id,fact_id:fact.id,fact_revision:fact.revision,scope_digest:digest};
  it("requires this exact current fact revision and keeps explicit blocks",()=>{
    const pending=new Set<string>();
    requireDecisionLinks(run,pending,[question],{},[fact],[link]);
    expect(pending.size).toBe(0);
    for(const wrong of [{...link,request_id:"other"},{...link,fact_id:"other"},{...link,fact_revision:2},
      {...link,scope_digest:"changed"}]){
      const result=new Set<string>();
      requireDecisionLinks(run,result,[question],{},[fact],[wrong]);
      expect(result.has(question)).toBe(true);
    }
    pending.add(question);
    requireDecisionLinks(run,pending,[question],{},[fact],[link]);
    expect(pending.has(question)).toBe(true);
  });
});
