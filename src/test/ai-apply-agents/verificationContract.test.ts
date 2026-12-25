import { describe,it,expect } from "vitest";
import { verificationContract } from "@/lib/ai/ai-apply-agents/verificationContract";
import { buildAnswerMatcherUserText, guardAnswerMatches, parseAnswerMatcherOutput } from "@/lib/ai/ai-apply-agents/answerMatcher";
import { buildReviewCheckerUserText, guardReviewChecker, parseReviewCheckerOutput } from "@/lib/ai/ai-apply-agents/reviewChecker";

describe("independent reference contract",()=>{
  const answer={questions:[{question:"How many months have you used Civil 3D professionally?"},{question:"Which degree is on your CV?"}],
    facts:[{id:"duration-id",question:"Years of professional experience using Civil 3D",revision:2,value:2.5,valueKind:"decimal" as const},
      {id:"degree-id",question:"Degree",revision:1,value:"BSc",valueKind:"text" as const}],globalAnswers:[]};
  const match=verificationContract("ai_apply_answer_matcher",buildAnswerMatcherUserText(answer))!;
  const a={target:"Q1",ref:"NONE",confidence:.9}, b={target:"Q2",ref:"F2",confidence:1};
  it("binds reordered choices by target and permits only locally checked conversions",()=>{
    expect(match.text).not.toMatch(/duration-id|degree-id|2\.5|BSc/);
    const parsed=parseAnswerMatcherOutput(match.expand(JSON.stringify({matches:[b,a]})));
    if("error" in parsed) throw new Error(parsed.error);
    expect(guardAnswerMatches(parsed,answer)).toMatchObject({matches:[
      {question:answer.questions[0].question,factId:"duration-id",convertedValue:30,convertedUnit:"months"},
      {question:answer.questions[1].question,factId:"degree-id"}]});
  });
  it.each([a,{...b,ref:"F3"},{...b,ref:"G1"},{...b,target:"Q3"},{...b,confidence:1.5},{...b,sameMeaning:false},{...b,ref:null}])(
    "discards an invalid or contradictory map",invalid=>expect(match.expand(JSON.stringify({matches:[a,invalid]}))).toBe(""));
  const review={reviewPage:{fields:[{label:"Position",displayedValue:"Engineer"},{label:"Hiring company",displayedValue:"Fixture"},
    {label:"Resume",displayedValue:"a.pdf"},{label:"Grade point average",displayedValue:"3.86"}]},
    approvedPacket:{jobTitle:"Engineer",company:"Fixture",pinnedPdfFilename:"a.pdf",pinnedPdfHashVerified:true,approvedFacts:[
      {factId:"gpa-id",question:"GPA",value:"3.68"}]}};
  const checker=verificationContract("ai_apply_review_checker",buildReviewCheckerUserText(review))!;
  const checks=[1,2,3,4].map(n=>({target:"I"+n,field:"F"+n,status:"ok"}));
  it("applies the same local discrepancy check even when the verifier says OK",()=>{
    expect(checker.text).not.toMatch(/3\.68|3\.86|gpa-id|a\.pdf/);
    const parsed=parseReviewCheckerOutput(checker.expand(JSON.stringify({checks})));
    if("error" in parsed) throw new Error(parsed.error);
    expect(guardReviewChecker(parsed,review)).toMatchObject({overall:"check_first",checks:expect.arrayContaining([
      expect.objectContaining({itemKey:"fact:gpa-id",status:"mismatch"})])});
  });
  it.each(["F5","NONE","Grade point average"])("rejects invented review fields or a missing OK field",field=>{
    expect(checker.expand(JSON.stringify({checks:[...checks.slice(0,3),{...checks[3],field}]}))).toBe("");
  });
  it("reads the auditor's second opinion without letting one odd entry cost the rest",()=>{
    const input={answers:[{id:"a1"},{id:"a2"}],resumeFacts:[{id:"r1"}]};
    const audit=verificationContract("ai_apply_answer_auditor",JSON.stringify(input))!;
    const flag={answerId:"a1",code:"contradicts_answer",againstId:"a2",confidence:.9};
    const read=(value:unknown)=>JSON.parse(audit.expand(typeof value==="string"?value:JSON.stringify(value))).flags;
    expect(read({flags:[flag]})).toEqual([flag]);
    expect(read("```json\n"+JSON.stringify({flags:[{...flag,reason:"Extra words"}]})+"\n```")).toEqual([flag]);
    expect(read([flag])).toEqual([flag]);
    expect(read({flags:[{answerId:"a2",code:"not_an_answer",confidence:1},{...flag,answerId:"a9"},{...flag,code:"other"},
      {...flag,againstId:"r1"},{...flag,confidence:7},"text",null]})).toEqual([{answerId:"a2",code:"not_an_answer",againstId:null,confidence:1}]);
    // Nothing readable stays unreadable, never an empty list that looks like a clean check.
    for (const reply of ["No problems found.",'{"answer":"none"}']) expect(audit.expand(reply)).toBe(reply);
  });
});
