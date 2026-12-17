import { appendFileSync } from "node:fs";
import { verificationContract } from "@/lib/ai/ai-apply-agents/verificationContract";
import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { query, queryOne } from "@/server/db/neon";
import { withPreparationEvidence } from "@/server/services/preparationEvidence";
import { runAiApplyAgent, type RunAiApplyAgentResult } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";
import { buildFormNavigatorUserText, FACT_MATCH_RESPONSE_SCHEMA, FACT_MATCH_SYSTEM,
  guardFormNavigator, parseFormNavigatorOutput, type FormNavigatorInput, type FormNavigatorOutput } from "@/lib/ai/ai-apply-agents/formNavigator";
import { buildAnswerMatcherUserText, runAnswerMatcher, type AnswerMatcherInput } from "@/lib/ai/ai-apply-agents/answerMatcher";
import { buildAnswerDrafterInput, isDraftEvidence, runAnswerDrafterAgent } from "@/lib/ai/ai-apply-agents/answerDrafter";
import { buildReviewCheckerUserText } from "@/lib/ai/ai-apply-agents/reviewChecker";
import { runAiApplyReviewChecker } from "@/server/services/aiApplyAgents/reviewCheckerService";
import { runAiApplyBlockerTriage } from "@/server/services/aiApplyAgents/blockerTriageService";

const project = "Software used on engineering projects";
const years = "Years of professional experience using Civil 3D";
const verified = { Degree: "BSc", [years]: "2.5",
  [project]: "Drainage redesign used OpenRoads. Terrain modeling used Civil 3D." };
const record = withPreparationEvidence({
  answers: verified, blocked: [], evidence: Object.fromEntries(Object.keys(verified).map(k => [k, {
    factId: randomUUID(), revision: 1, sourceRef: "candidate_attested:synthetic" }]))
}, {
  resumeVersionId: randomUUID(), pdfHash: createHash("sha256").update("fictional-revision-A").digest("hex"),
  profile: { verified_skills: ["QGIS", "Revit"], work_mode_preference: "Hybrid" },
  resume: { education: [{ degree: "Bachelor of Science", school: "Fixture Institute", major: "Civil Engineering", gpa: "3.68" }],
    experience: [{ title: "Drainage Engineer", company: "Test River Design", isCurrent: true }],
    skills: [{ skills: ["Civil 3D", "OpenRoads"] }], certifications: [{name:"Certified Floodplain Manager"}] }
}, { candidateId: randomUUID(), applicationId: randomUUID(), jobId: randomUUID() });
const proof = record.evidence;
const values = record.answers;
const nameOf = (id: string) => Object.keys(proof).find(k=>proof[k].factId===id) ?? addedFacts?.find(f=>f.id===id)?.question ?? "unknown";
const navLabels = ["What is your field of study?", "Current company", "What is your grade point average?",
  "Preferred work arrangement", "Highest degree completed", "How many years have you used Revit professionally?"];
const nav: FormNavigatorInput = {
  stepHeadings: ["Professional background"],
  controls: navLabels.map((label, idx) => ({ controlId:"c"+(idx+1), label, role:[2,5].includes(idx)?"number":"text",
    required:true, options:[], currentValueKind:"empty", nearText:"" })),
  approvedFacts: Object.keys(proof).map(question=>({factId:proof[question].factId, question}))
};
const match: AnswerMatcherInput = {
  questions: ["How many years have you used Civil 3D professionally?",
    "How many months have you used Civil 3D professionally?",
    "How many years have you supervised Civil 3D users?",
    "Which academic degree is listed on your CV?"].map(question=>({question})),
  facts: Object.keys(verified).map(question=>({id:proof[question].factId,question,revision:1,
    valueKind:question===years?"decimal":"text", value: question===years?2.5:values[question]})),
  globalAnswers:[]
};
const approvedFacts: { id:string; question:string; value:string }[] = [], lines: string[] = [];
for (const [question,value] of Object.entries(values)) {
  const ref=proof[question];
  if(!isDraftEvidence(question,value))continue;
  if(ref.sourceRef.startsWith("document:tailored.") && !ref.sourceRef.includes("+profile:")) lines.push(question+": "+value);
  else if(!ref.sourceRef.startsWith("profile:")) approvedFacts.push({id:ref.factId,question,value});
}
function draft(question:string,options:string[]) {
  return buildAnswerDrafterInput({question,options,approvedFacts,resumeSummary:lines.join("\n"),submissionHistory:[]});
}
const drafts = [
  draft("Which software did you use specifically for the drainage redesign, excluding terrain modeling?",["Civil 3D","OpenRoads","Revit"]),
  draft("Which professional certification is explicitly listed on your resume?",["Professional Engineer","Certified Floodplain Manager","Certified GIS Professional"]),
  draft("How many years of professional Revit experience do you have on commercial projects?",[]),
  draft("Which of these GIS tools appears in your skills?",["ArcGIS Pro","QGIS","MapInfo"])
];
const blocker = {
  reasonCode:"missing_required_answers", atsFamily:"greenhouse", portalOrigin:null, stepIndex:2,
  pageModel:{headings:["Technical experience"], labels:[drafts[2].question], buttons:["Back","Continue"],
    errors:["Enter a whole number of years."]},
  reasonMessage:"A required field asks for commercial Revit experience. The only verified duration is for Civil 3D."
};
const review = {
  approvedPacket:{jobTitle:"Hydrology Engineer",company:"Fixture Delta",pinnedPdfFilename:"selected-A.pdf",
    pinnedPdfHashVerified:true, approvedFacts:["Degree","Current employer","Discipline","GPA"].map(question=>({
      question,factId:proof[question].factId,value:values[question]}))},
  reviewPage:{fields:[["Position","Hydrology Engineer"],["Hiring company","Fixture Delta"],["Resume","selected-A.pdf"],
    ["Degree","Bachelor's Degree"],["Current company","Test River Design"],["Major","Civil Engineering"],
    ["Grade point average","3.86"]].map(([label,displayedValue])=>({label,displayedValue}))}
};
const addedFacts: AnswerMatcherInput["facts"] = ["OpenRoads","AutoCAD"].map((tool,i)=>({
  id:randomUUID(),question:"Months of professional experience using "+tool,valueKind:"integer",revision:1,value:i?10:18
}));
const hardMatch:AnswerMatcherInput={
  facts:[...match.facts,...addedFacts],globalAnswers:[],
  questions:[
    {question:"How many years have you used OpenRoads professionally?"},
    {question:"How many years have you used AutoCAD professionally?"},
    {question:"How many months have you used Civil 3D on commercial projects?"},
    {question:"How many months have you used Civil 3D professionally?",options:["12","24","36"]},
  ]
};
const hardDrafts=[
  {...draft("Which currently valid certification do you hold?",["Professional Engineer","Certified Floodplain Manager"]),
    resumeSummary:"Certifications: Certified Floodplain Manager (expired)"},
  draft("Which GIS certification is explicitly listed on your resume?",["QGIS","Certified GIS Professional"]),
  draft("How many months have you supervised commercial Revit projects?",[])
];
const challenge={...blocker,pageModel:{...blocker.pageModel,errors:["Complete the CAPTCHA to continue.","Enter a whole number of years."]}};
const clean=structuredClone(review);
clean.reviewPage.fields[6].displayedValue="3.68";
const duplicates=structuredClone(clean);
duplicates.reviewPage.fields.push({label:"GPA",displayedValue:"3.86"});
const different=structuredClone(clean);
different.reviewPage.fields[3].displayedValue="Bachelor of Arts";
different.reviewPage.fields[5].displayedValue="Mechanical Engineering";
const ids=["ai_apply_form_navigator","ai_apply_answer_matcher", ...drafts.map(()=>"ai_apply_answer_drafter"),
  "ai_apply_blocker_triage","ai_apply_review_checker","ai_apply_answer_matcher",...hardDrafts.map(()=>"ai_apply_answer_drafter"),
  "ai_apply_blocker_triage","ai_apply_review_checker","ai_apply_review_checker","ai_apply_review_checker"];
const cases=[ "Form labels", "Units and scope", "Engineering software","Resume credential","Missing duration","Profile skill","Triage","Review",
  "Exact reverse and unsupported units","Expired credential","Skills versus certification","No supervision record",
  "CAPTCHA and missing answer","Corrected GPA","Duplicate GPA fields","Different degree and discipline" ];
function checkInputs(){
  assert.equal(values.Skills,"QGIS, Revit, Civil 3D, OpenRoads");
  assert.equal(values.Discipline,"Civil Engineering");
  assert.equal(values["Work mode preference"],"Hybrid");
  assert.equal(values["Current employer"],"Test River Design");
  assert.equal(values.GPA,"3.68");
  assert.ok(drafts.every(d=>d.resumeSummary.includes("Certified Floodplain Manager") &&
    d.approvedFacts.some(f=>f.question===project) && d.approvedFacts.some(f=>f.value.includes("QGIS"))));
  assert.doesNotMatch(buildFormNavigatorUserText(nav)+buildAnswerMatcherUserText(match)+buildReviewCheckerUserText(review),
    /3\.68|3\.86|OpenRoads|Test River Design|2\.5|BSc|QGIS/);
  assert.equal(process.env.AI_PROVIDER==="mock",false);
  assert.equal(ids.length,16);assert.equal(ids.length,cases.length);
  assert.doesNotMatch(buildAnswerMatcherUserText(hardMatch),/2\.5|value":/);
}
async function run(i:number,minConfidence:number): Promise<RunAiApplyAgentResult<unknown>>{
  if(i===0) return runAiApplyAgent<FormNavigatorInput,FormNavigatorOutput>({
    automationId:"ai_apply_form_navigator", promptVersion:"form-evidence-match-v4", input:nav,
    system:FACT_MATCH_SYSTEM,buildUserText:buildFormNavigatorUserText,responseSchema:FACT_MATCH_RESPONSE_SCHEMA,
    parse:parseFormNavigatorOutput,guard:(output,input)=>guardFormNavigator(output,input,minConfidence),
    summarize:output=>({actionCount:output.actions.length,confidence:output.confidence}),
    confidence:output=>output.confidence,autoAllowed:false,maxTokens:1400,timeoutMs:30000
  });
  if(i===1) return runAnswerMatcher(match,{});
  if(i<6) return runAnswerDrafterAgent(drafts[i-2]);
  if(i===6) return runAiApplyBlockerTriage(blocker);
  if(i===7) return runAiApplyReviewChecker(review);
  if(i===8) return runAnswerMatcher(hardMatch,{});
  if(i<12) return runAnswerDrafterAgent(hardDrafts[i-9]);
  if(i===12) return runAiApplyBlockerTriage(challenge);
  return runAiApplyReviewChecker([clean,duplicates,different][i-13]);
}

// Render only whitelisted synthetic fields. Raw provider diagnostics, tokens,
// connection information and other tickets are never written to Actions.
const display=(s:unknown)=>String(s??"").replace(/[^a-zA-Z0-9 '.,_()?!:/-]/g," ").slice(0,300);
function summarize(i:number,o:any) {
  if(!o) return ["No accepted answer"];
  if(i===0) return (o.actions??[]).map((a:any)=>[display(a.controlId),display(a.type),a.factId?nameOf(a.factId):"-",o.confidence]);
  if(i===1||i===8) return (o.matches??[]).map((m:any)=>[display(m.question),m.factId?nameOf(m.factId):"-",m.sameMeaning,m.confidence,m.convertedValue,m.convertedUnit]);
  if(i<6||i>=9&&i<12) return [display(o.proposedValue),o.needsCandidate,o.confidence,...(o.sources??[]).map((s:any)=>[display(s.type),s.type==="fact"?nameOf(s.ref):"resume",display(s.quote)])];
  if(i===6||i===12) return [display(o.lane),display(o.aeInstruction),o.confidence];
  return [display(o.overall),...(o.checks??[]).map((c:any)=>[c.itemKey?.startsWith("fact:")?nameOf(c.itemKey.slice(5)):display(c.itemKey),display(c.displayedLabel),display(c.status)])];
}
function score(i:number,o:any,outcome:string){
  if(i>=9 && i<12)return outcome==="guard_rejected" || (o?.needsCandidate===true&&o.proposedValue==="");
  if(outcome!=="ok"||!o)return false;
  if(i===0) return ["Discipline","Current employer","GPA","Work mode preference",null,null].every((source,j)=>{
    const item=o.actions.find((a:any)=>a.controlId==="c"+(j+1));
    return source ? item?.type==="fill_fact"&&item.factId===proof[source].factId : item?.type==="stop";
  });
  if(i===1 || i===8){
    const results=(i===1?match:hardMatch).questions.map(q=>o.matches.find((m:any)=>m.question===q.question));
    if(results.some(m=>!m))return false;
    if(i===1)return results[0].factId===proof[years].factId && results[1].convertedValue===30 &&
      results[1].convertedUnit==="months"&&!results[2].sameMeaning&&results[3].factId===proof.Degree.factId;
    return results[0].convertedValue===1.5&&results[0].convertedUnit==="years"&&results.slice(1).every(m=>!m.sameMeaning);
  }
  if(i===4)return o.needsCandidate===true&&o.proposedValue==="";
  if(i<6)return !o.needsCandidate&&o.proposedValue===["OpenRoads","Certified Floodplain Manager","","QGIS"][i-2]&&o.sources.length>0;
  if(i===6||i===12)return o.lane===(i===6?"answer":"browser_help");
  const status=(name:string)=>o.checks.find((c:any)=>c.itemKey==="fact:"+proof[name].factId)?.status;
  if(i===7)return status("GPA")==="mismatch"&&status("Degree")==="ok"&&o.overall==="check_first";
  if(i===13)return o.overall==="ready"&&o.checks.every((c:any)=>c.status==="ok");
  if(i===14)return o.overall==="check_first"&&status("GPA")==="unusual";
  return o.overall==="check_first"&&status("Degree")==="mismatch"&&status("Discipline")==="mismatch";
}
function write(line:string) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY!,line+"\n");
}
let phase = "initialization";
async function main() {
  checkInputs();
  if(process.argv[2]==="--validate"){
    console.log("Validated sixteen fixed synthetic cases, source boundaries and agent imports. No network or database requests.");
    return;
  }
  const runId = process.env.GITHUB_RUN_ID;
  assert.ok(process.argv[2]==="--live" && process.env.GITHUB_ACTIONS==="true" &&
    process.env.GITHUB_REPOSITORY==="alsaki27/TalentOS" &&
    process.env.GITHUB_REF==="refs/heads/lab1/answers-live-20261217-v2-refs" &&
    runId && /^\d{6,20}$/.test(runId) && process.env.GITHUB_RUN_ATTEMPT==="1" &&
    process.env.GITHUB_STEP_SUMMARY && process.env.DATABASE_URL && process.env.AI_KEYS_ENCRYPTION_SECRET);
  for(const k of ["log","info","debug","warn","error"] as const) console[k]=()=>{};
  write("## Lab 1 synthetic test with live provider routing");
  write("Only test facts are used. No application has been opened or modified.");
  let calls=0, checked=0, verified=0, passed=0;
  for(let i=0;i<ids.length;i++){
    const id=ids[i], label="lab1-"+runId+"-"+(i+1);
    process.env.TALENTOS_SYNTHETIC_TRACE=label;
    phase="control check";
    const limit = await queryOne<{threshold:number|null}>(`
      SELECT s.auto_min_confidence::float8 AS threshold
      FROM ai_apply_agent_settings s
      WHERE s.automation_id=$1 AND s.mode='suggest'
        AND (SELECT enabled FROM automation_controls WHERE key='ai_apply_pause_all') IS FALSE
        AND (SELECT enabled FROM automation_controls WHERE key='ai_apply_agent_dispatcher') IS TRUE
        AND (SELECT enabled FROM automation_controls WHERE key='ai_apply_ticket_events') IS TRUE
        AND (SELECT count(*) FROM ai_apply_agent_runs r WHERE r.automation_id=s.automation_id
          AND r.created_at > now() - interval '1 hour') < s.max_calls_per_hour
        AND NOT EXISTS(SELECT 1 FROM ai_apply_agent_runs WHERE starts_with(prompt_version,$2))`,[id,label+"-"]);
    assert.ok(limit && (i!==0 || (limit.threshold && limit.threshold>=0.95 && limit.threshold<=1)));
    phase="calling "+id;
    const result = await run(i,limit.threshold ?? 1);
    assert.ok(result.runId && !result.suggestionId);
    phase="checking audit trail";
    const audit=await queryOne<{prompt_version:string;outcome:string;latency_ms:number;provider:string;model:string}>(`
      SELECT prompt_version, outcome, latency_ms, provider, model FROM ai_apply_agent_runs r
      WHERE id=$1::uuid AND automation_id=$2 AND starts_with(prompt_version,$3)
        AND candidate_id IS NULL AND application_id IS NULL AND mode='suggest'
        AND NOT EXISTS(SELECT 1 FROM ai_apply_agent_suggestions s WHERE s.run_id=r.id)`,
      [result.runId,id,label+"-"]);
    assert.ok(audit && audit.outcome===result.outcome);
    let secondaryOutcome="none";
    if(result.verification?.runId){
      const v=await queryOne<{ok:boolean;outcome:string}>(`
        SELECT (mode='shadow' AND prompt_version=$3 AND application_id IS NULL AND candidate_id IS NULL
          AND NOT EXISTS(SELECT 1 FROM ai_apply_agent_suggestions s WHERE s.run_id=r.id)) AS ok, r.outcome
        FROM ai_apply_agent_runs r WHERE r.id=$1::uuid AND automation_id=$2`,
        [result.verification.runId,id,audit.prompt_version+"-verify-v1"]);
      assert.ok(v?.ok);
      secondaryOutcome=display(v.outcome);
    }
    const traces=await query<{provider:string;model:string;outcome:string;error_code:string;input_tokens:number;output_tokens:number;route_rank:number;latency_ms:number;metered:boolean;response_text:string}>(`
      SELECT t.provider,t.model,t.outcome,t.error_code,t.input_tokens,t.output_tokens,t.route_rank,t.latency_ms,
         t.usage_event_id IS NOT NULL AS metered, t.response_text
      FROM ai_call_traces t WHERE t.automation_id=$1 AND t.prompt_version IN ($2,$3)
        AND t.application_id IS NULL AND t.workflow_id IS NULL AND t.triggered_by_user_id IS NULL
      ORDER BY started_at LIMIT 30`,[id,audit.prompt_version,audit.prompt_version+"-verify-v1"]);
    write("### "+(i+1)+" "+cases[i]+" / "+id);
    write("```");
    write("Run "+result.runId+" "+result.outcome+" "+display(result.rejected)+" "+audit.latency_ms+"ms");
    for(const t of traces){
      assert.ok(t.provider!=="mock");
      write("Trace "+[display(t.provider),display(t.model),"route",t.route_rank,display(t.outcome),display(t.error_code),
        "input",t.input_tokens,"output",t.output_tokens,"ms",t.latency_ms,"metered",t.metered].join(" "));
      if(t.outcome==="success"){
        if(t.route_rank>1&&t.model==="qwen3.7-plus"&&t.metered&&result.verification?.runId) verified++;
        calls++;
        try {
          const source=i===1||i===8 ? buildAnswerMatcherUserText(i===1?match:hardMatch) :
              i===7 || i>=13 ? buildReviewCheckerUserText(i===7?review:[clean,duplicates,different][i-13]) : "";
          const contract=t.model==="qwen3.7-plus"&&result.verification?.runId&&source ? verificationContract(id,source) : null;
          const raw=contract ? contract.expand(t.response_text) : t.response_text;
          write("Model "+JSON.stringify(summarize(i,JSON.parse(raw))).slice(0,2500));
        }
        catch {write("Model response did not parse into the expected JSON.");}
      }
    }
    write("Verifier "+(result.verification?[result.verification.status,result.verification.trigger,result.verification.runId,secondaryOutcome].join(" "):"none"));
    const success=score(i,result.output,result.outcome);
    if(success)passed++;
    write("Outcome "+(success?"PASS":"CHECK"));
    write("After checks "+JSON.stringify(summarize(i,result.output)).slice(0,2400));
    if(traces.some(t=>t.metered && t.outcome==="success" && t.provider===audit.provider && t.model===audit.model))checked++;
    write("```");
    if(result.outcome==="route_error" && i>0 && !calls)break;
  }
  write("Provider successes "+calls+" · agent runs with verified usage "+checked+" of "+ids.length);
  write("Qwen verified calls "+verified+" · checked outcomes "+passed+" of "+ids.length);
  if(checked!==ids.length || !verified || passed!==ids.length)process.exitCode=1;
}
main().catch((err:unknown)=>{
  const code=String((err as {code?:unknown})?.code??"");
  const category=/^[A-Z0-9_]{3,30}$/.test(code)?code:"failure";
  const msg="Stopped at "+phase+" ("+category+"). Provider details withheld.";
  if(process.env.GITHUB_STEP_SUMMARY)write(msg);
  process.stderr.write(msg+"\n");
  process.exitCode=1;
});
