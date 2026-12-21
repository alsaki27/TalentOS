import { describe, expect, it, vi } from "vitest";
import type { CandidateApplicationFact } from "@/lib/candidateApplicationFacts";
import { forecastQuestions, questionPreflight } from "@/server/services/aiApplyQuestionPreflight";

const access=vi.hoisted(()=>vi.fn());
const db=vi.hoisted(()=>vi.fn());
vi.mock("@/server/db/neon",()=>({query:db}));
vi.mock("@/server/services/portalPermission",()=>({portalPermission:access}));
vi.mock("@/server/services/candidateApplicationFactsService",()=>({
  listCandidateApplicationFacts:async()=>[], loadApplicationFactProfile:async()=>({}),
}));

const now=Date.parse("2026-12-21T00:00:00Z");
const question="Preferred shift";
const history={candidateId:"a",jobId:"previous",requestId:"r",question,choices:{question,choices:["Day","Night"]}};
const fact:CandidateApplicationFact={candidateId:"a",id:"f",jobId:null,section:"Screening",question,reviewedBy:"ae",
  reviewState:"approved",reviewedAt:new Date(now-1).toISOString(),valueKind:"option",disposition:"known",value:"Night",
  sourceKind:"candidate_attested",sourceRef:"example",revision:2,expiresAt:null};

describe("Scoped question predictions",()=>{
  it("counts repeated observations once without exposing candidate answers",()=>{
    expect(forecastQuestions("a","current",[history,{...history,requestId:"again"}],[fact],{},now))
      .toEqual({expected:1,approved:1,needsReview:0});
    expect(forecastQuestions("b","current",[history],[fact],{},now)).toEqual({expected:0,approved:0,needsReview:0});
  });
  it.each<[string, CandidateApplicationFact[]]>([
    ["other person",[{...fact,candidateId:"b"}]],
    ["job-specific",[{...fact,jobId:"previous"}]],
    ["conflict",[fact,{...fact,id:"other",value:"Day"}]],
    ["revocation",[fact,{...fact,revision:3,reviewState:"revoked"}]],
    ["new draft",[fact,{...fact,revision:3,reviewState:"draft"}]],
    ["declined",[{...fact,disposition:"declined",value:null}]],
    ["expired",[{...fact,expiresAt:new Date(now).toISOString()}]],
    ["staff-only suggestion",[{...fact,sourceKind:"document",sourceRef:"staff-review:personal"}]],
    ["wrong type",[{...fact,valueKind:"text"}]],
    ["unoffered choice",[{...fact,value:"Evening"}]],
  ])("holds %s for review",(_,facts)=>{
    expect(forecastQuestions("a","current",[history],facts,{},now)).toEqual({expected:1,approved:0,needsReview:1});
  });
  it("requires unambiguous choices and avoids cross-job sensitive forecasts",()=>{
    const ambiguous={...history,choices:{...history.choices,ambiguousChoices:["Night"]}};
    expect(forecastQuestions("a","current",[ambiguous],[fact],{},now).approved).toBe(0);
    const q="Expected salary for this position";
    expect(forecastQuestions("a","current",[{...history,question:q,choices:null}],
      [{...fact,question:q,valueKind:"integer",value:100}],{},now).approved).toBe(0);
  });
  it("checks permissions before and after history, stays advisory when unavailable",async()=>{
    const old=process.env.AI_APPLY_QUESTION_PREFLIGHT_V1;
    try {
      vi.stubEnv("AI_APPLY_QUESTION_PREFLIGHT_V1","false");
      expect(await questionPreflight("app","g")).toBeUndefined();
      expect(access).not.toHaveBeenCalled();
      vi.stubEnv("AI_APPLY_QUESTION_PREFLIGHT_V1","true");
      access.mockResolvedValueOnce(null);
      expect(await questionPreflight("app","g")).toBeUndefined();
      expect(db).not.toHaveBeenCalled();
      access.mockResolvedValueOnce({id:"g"}).mockResolvedValueOnce(null).mockResolvedValueOnce({id:"g"});
      db.mockResolvedValueOnce([{...history,currentJob:"current"}]).mockRejectedValueOnce(new Error("unavailable"));
      expect(await questionPreflight("app","g")).toBeUndefined();
      expect(await questionPreflight("app","g")).toBeUndefined();
      expect(db).toHaveBeenCalledTimes(2);
    } finally { vi.stubEnv("AI_APPLY_QUESTION_PREFLIGHT_V1",old); }
  });
});
