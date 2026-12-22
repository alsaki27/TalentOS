import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AiApplyHandoff, RunBadge, RunDetails } from "@/app/ai-apply-queue/AiApplyActivity";
import { SubmissionProofForm } from "@/app/ai-apply-queue/SubmissionProof";
import { aiApplyAnswerHref, aiApplyReason, aiApplyResolutionLink, aiApplyResetUnavailable, aiApplyState, type AiApplyActivity, type AiApplyQueueTicket } from "@/lib/aiApplyQueueDisplay";
import { aiApplyStaffHandoff, canTakeOverAiWorkerBlock } from "@/lib/aiApplyStaffHandoff";
import * as queueDisplay from "@/lib/aiApplyQueueDisplay";

it("shows the approved priority state only while waiting for an eligible pickup",()=>{
  const badge=(status:string,answerPriority=true,applied=false)=>renderToStaticMarkup(createElement(RunBadge,{status,answerPriority,applied}));
  expect(badge("queued")).toContain("Priority · Answers approved");
  expect(badge("scheduled")).toContain("Priority · Waiting for working hours");
  expect(badge("queued",false)).not.toContain("Priority");
  expect(badge("leased")).not.toContain("Priority");
  expect(badge("queued",true,true)).toContain(">Applied<");
});

it.each([
  ["step_controls_changed", "current draft"],
  ["posting_scope_unverified", "full job ID"],
  ["portal_discovery_only", "without loading candidate answers"],
  ["unsupported_question_control", "ambiguous menu"],
  ["employer_consent_required", "consent"],
  ["employer_chat_required", "chat application"],
  ["employer_handoff_unverified", "confirm the employer destination"],
  ["employer_handoff_entry_required", "open the form"],
  ["employer_site_verification_required", "needs verification"],
])("gives staff the next step for %s", (reason, hint) => {
  expect(aiApplyReason(reason)).toContain(hint);
});

it("routes inspection-only attempts to the exact ticket and preserves manual handling",()=>{
  const reason="portal_discovery_only";
  expect(aiApplyStaffHandoff(reason)).toBe("manual");
  expect(aiApplyResolutionLink({...run,reason,missingQuestions:[]},"candidate","ticket","job")?.href).toBe("/application-queue?applicationId=ticket");
});

it("preserves denied posting access as a staff handoff", () => {
  const reason = "posting_access_denied";
  const activity = { ...run, reason, missingQuestions: [] };
  const html = renderToStaticMarkup(createElement(RunDetails, {activity, candidateId:"candidate", applicationId:"ticket"}));
  expect(aiApplyStaffHandoff(reason)).toBe("manual");
  expect(aiApplyResolutionLink(activity,"candidate","ticket")).toEqual({
    label:"Check site access",href:"/application-queue?applicationId=ticket",
  });
  expect(html).toContain("blocked or limited access");
  expect(html).toContain("Take over manually");
  expect(html).not.toContain("Worker is ready");
  expect(html).not.toContain("Retry AI Auto Apply");
});

it("explains a restored PDF hold and links back to its own ticket", () => {
  const reason = "approved_pdf_restored_hold";
  expect(aiApplyReason(reason)).toContain("Worker pickup is on hold");
  const link = aiApplyResolutionLink({ ...run, reason, status: "routing_blocked", missingQuestions: [] }, "candidate", "ticket-id");
  expect(link?.href).toContain("ticket-id");
  expect(link?.label).toContain("restored");
});

it("shows pending checks without prompting an AE for answers or approval", () => {
  const activity = { ...run, status: "checking_answers", reason: "checking_answers", missingQuestions: [] };
  const html = renderToStaticMarkup(createElement(RunDetails, { activity, candidateId: "candidate", applicationId: "app" }));
  expect(html).toContain("AI checking answers");
  expect(html).toContain("within two minutes");
  expect(html).not.toContain("Questions to answer");
  expect(aiApplyResolutionLink(activity, "candidate", "app")).toBeNull();
});

it("recognizes an unavailable employer worker as an AI Apply attention handoff", () => {
  const classify = (queueDisplay as unknown as {
    isAiApplyAttentionHandoffReason?: (reason: string | null) => boolean;
  }).isAiApplyAttentionHandoffReason;
  expect(typeof classify === "function" && classify("employer_worker_unavailable")).toBe(true);
  expect(typeof classify === "function" && classify("application_route_worker_unavailable")).toBe(true);
  expect(typeof classify === "function" && classify("missing_required_answers")).toBe(false);
});

it("excludes reference-required roles and offers manual CAPTCHA completion", () => {
  const props = { candidateId:"candidate", applicationId:"ticket" };
  const reference = { ...run, reason:"references_required", missingQuestions:[] };
  const referenceHtml = renderToStaticMarkup(createElement(RunDetails, { ...props, activity:reference }));
  expect(aiApplyReason("references_required")).toContain("Exclude this ticket");
  expect(aiApplyStaffHandoff("references_required")).toBeNull();
  expect(canTakeOverAiWorkerBlock("needs_human", "references_required")).toBe(false);
  expect(referenceHtml).toContain("Open ticket and exclude this role");
  expect(referenceHtml).not.toContain("Take over manually");
  const challenge = renderToStaticMarkup(createElement(RunDetails, {
    ...props, activity:{ ...run, reason:"captcha_required", missingQuestions:[] },
  }));
  expect(aiApplyStaffHandoff("captcha_required")).toBe("prerequisite");
  expect(challenge).toContain("Complete the site challenge");
  expect(challenge).toContain("Challenge completed");
});

it.each(["challenge_tab_closed_retry_required", "challenge_handoff_reset_retry_required"])(
  "requires an explicit fresh attempt after %s", (reason) => {
    expect(aiApplyStaffHandoff(reason)).toBe("prerequisite");
    expect(aiApplyReason(reason)).toContain("fresh preparation attempt");
    expect(aiApplyResolutionLink({ ...run, reason, missingQuestions: [] }, "candidate", "ticket", "job")?.href)
      .toBe("/application-queue?applicationId=ticket#worker-setup");
    const html = renderToStaticMarkup(createElement(RunDetails, {
      activity: { ...run, reason, missingQuestions: [] }, candidateId: "candidate", applicationId: "ticket",
    }));
    expect(html).toContain("Confirm a new check");
    expect(html).toContain("Start a fresh ticket check");
  },
);

const run: AiApplyActivity = {
  requestId: "request-1", status: "needs_human", workerId: "pc-1", workerLabel: "Recruiting PC",
  workerLastSeenAt: "2026-11-24T12:03:00Z", requestedBy: "staff-id", requestedByName: "Staff One",
  createdAt: "2026-11-24T11:00:00Z", startedAt: "2026-11-24T12:00:00Z", completedAt: "2026-11-24T12:02:00Z",
  attempt: 2, reason: "missing_required_answers", missingQuestions: ["Work on A&B / evenings?"],
};

const handoff = {stage:"review_ready",owner:"Staff Two",caseOwner:null,caseId:null,round:2,outcome:"verified",questions:0,
  packetHeld:false,profileCode:"a1b2c3d4",reviewAt:"2026-12-01T12:01:00Z",reviewUntil:"2099-12-01T12:05:00Z",reviewFields:4};
function renderHandoff(activity:AiApplyActivity,current=true){
  return renderToStaticMarkup(createElement(RunDetails,{activity,current,candidateId:"candidate",applicationId:"ticket"}));
}

it("only offers new answer shortcuts when the current ticket is free for staff",()=>{
  const question={...run,pendingQuestions:["Confirmed question"]};
  const action=(stage:string,packetHeld=false)=>queueDisplay.aiApplyRowAction(
    {...question,handoff:{...handoff,stage,packetHeld}},"candidate","ticket","/details");
  for(const stage of ["expired","reconcile","proof_pending","review_ready","candidate_action"])
    expect(action(stage)).toBeNull();
  expect(action("waiting_facts",true)).toBeNull();
  expect(action("waiting_facts")?.label).toBe("Answer question");
});

it("shows current handoff evidence for the correct profile, separately from a receipt",()=>{
  const activity={...run,reason:"manual_final_review_ready",handoff,missingQuestions:[]};
  const html=renderHandoff(activity);
  for(const part of ["Review ready","Staff Two","Profile version ending a1b2c3d4","4 fields","2099-12-01","Only the AE","Recovery step 2 verified"])
    expect(html).toContain(part);
  expect(html).not.toMatch(/AE Applied|Delivery confirmed|Verify submission evidence|Confirm takeover/);
  expect(renderHandoff(activity,false)).not.toMatch(/Profile version ending|Staff Two|Only the AE/);
  expect(renderHandoff({...activity,handoff:undefined})).not.toMatch(/Profile version ending|Staff Two|Only the AE/);
});

it("links only permitted staff to the exact portal case",()=>{
  const id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const show=(canOpenCase:boolean,caseId:string)=>renderHandoff({...run,reason:"portal_discovery_needed",missingQuestions:[],
    handoff:{...handoff,caseId,stage:"portal_review",canOpenCase,caseOwner:"Portal Operations"}});
  expect(show(true,id)).toContain("/automation/portal-cases/"+id);
  expect(show(false,id)).not.toContain("/automation/portal-cases/");
  expect(show(true,"../bad")).not.toContain("/automation/portal-cases/");
  expect(show(false,id)).toContain("Portal Operations");
});

it("expires a previously ready handoff even when the server snapshot has not refreshed",()=>{
  const activity={...run,reason:"manual_final_review_ready",missingQuestions:[],
    handoff:{...handoff,reviewUntil:"2026-01-01T00:00:00Z"}};
  expect(queueDisplay.handoffStage(activity,Date.parse("2026-01-01T00:00:00Z"))).toBe("expired");
  const html=renderHandoff({...activity,handoff:{...handoff,reviewUntil:"invalid"}});
  expect(html).toContain("Worker session expired");
  expect(html).not.toMatch(/Only the AE|before you click Apply|Recovery step 2 verified/);
});

it("removes stale review guidance and retry links from expired and uncertain handoffs",()=>{
  for(const stage of ["expired","reconcile","proof_pending","candidate_action"]){
    const activity={...run,reason:"manual_final_review_ready",handoff:{...handoff,stage},missingQuestions:[]};
    const html=renderHandoff(activity);
    expect(html).not.toMatch(/before you click Apply|finish the reviewed application|Confirm takeover|Profile version ending|Recovery step 2 verified/);
    expect(html).toContain(stage==="expired"?"Recheck the tab":"Keep");
    if(stage!=="expired") expect(aiApplyResetUnavailable({id:"ticket",app_number:null,candidates:null,jobs:null,
      ai_apply:activity,effective_application_stage:"ready_for_application"})).toBeTruthy();
  }
});

it("separates staff decisions from unverified recovery and handles missing owners",()=>{
  const html=renderHandoff({...run,handoff:{...handoff,stage:"waiting_facts",questions:1,owner:null,outcome:"observed"}});
  expect(html).toContain("1 open question");
  expect(html).toContain("No staff owner assigned");
  expect(html).not.toMatch(/step 2 verified|Only the AE/);
});

it("offers an explicit reset in the retry dialog only for a confirmed pending answer handoff", () => {
  const handoff: AiApplyActivity = {
    ...run, requestId: null, routingEventId: null, status: "routing_blocked", reason: "review_handoff_pending",
    canResetAnswerHandoff: true, createdAt: "2026-12-17T18:11:00.123456+00:00", missingQuestions: [],
  };
  const render = (changes: Partial<AiApplyActivity> = {}, retry = true, linkedInSubmit = false) =>
    renderToStaticMarkup(createElement(AiApplyHandoff, {
      applicationId: "ticket", activity: { ...handoff, ...changes }, retry, linkedInSubmit, onQueued() {},
    }));
  for (const routingEventId of [null, "routing-event"]) {
    const html = render({ routingEventId });
    expect(html).toContain(">Reset</button>");
    expect(html).toContain("first eligible PC");
    expect(html).not.toContain("Retry AI Auto Apply");
  }
  for (const changes of [
    { canResetAnswerHandoff: undefined }, { canResetAnswerHandoff: false }, { requestId: "worker-request" },
    { status: "queued" }, { reason: "employer_worker_unavailable" }, { createdAt: "" },
    { submissionStartedAt: run.startedAt },
  ]) {
    expect(render(changes)).not.toContain(">Reset</button>");
  }
  expect(render({ reason: "employer_worker_unavailable" })).toContain("Retry AI Auto Apply");
  expect(render({}, false)).toContain("Send to AI Auto Apply");
  expect(render({}, true, true)).toContain("Submit LinkedIn application");
});

it("separates a manager's reprint request from normal retry and submission", () => {
  const activity: AiApplyActivity = {...run, requestId:null, status:"routing_blocked", reason:"approved_pdf_unavailable"};
  const render = (changes:Partial<AiApplyActivity>={}, allowReprint=true, linkedInSubmit=false) =>
    renderToStaticMarkup(createElement(AiApplyHandoff, {
      applicationId:"ticket", activity:{...activity,...changes}, retry:true, allowReprint, linkedInSubmit, onQueued() {},
    }));
  const label = "Reprint approved version and retry";
  expect(render()).toContain(label);
  expect(render()).toContain("Retry AI Auto Apply");
  expect(render({},false)).not.toContain(label);
  expect(render({},true,true)).not.toContain(label);
  for (const changes of [{requestId:"run"}, {reason:"review_handoff_pending"}, {receiptReference:"receipt"},
    {submissionStartedAt:run.startedAt}, {status:"queued"}]) expect(render(changes)).not.toContain(label);
});

it("offers reset only for stopped, unapplied ready tickets and identifies staff resets in history", () => {
  const ticket: AiApplyQueueTicket = {
    id: "ticket", app_number: 12345, candidates: { id: "candidate", name: "Candidate" },
    jobs: { id: "job", title: "Engineer", company: "Employer" },
    effective_application_stage: "ready_for_application", ai_apply: run,
  };
  for (const status of ["needs_human", "failed", "routing_blocked"]) {
    expect(aiApplyResetUnavailable({ ...ticket, ai_apply: { ...run, status } })).toBeNull();
  }
  for (const status of ["queued", "scheduled", "leased", "prepared", "submitting", "submission_unknown", "receipt_sync_pending", "submitted"]) {
    expect(aiApplyResetUnavailable({ ...ticket, ai_apply: { ...run, status } })).toBeTruthy();
  }
  expect(aiApplyResetUnavailable({ ...ticket, ae_applied_at: "2026-12-01T10:00:00Z" })).toContain("already applied");
  expect(aiApplyResetUnavailable({ ...ticket, effective_application_stage: "applied" })).toContain("already applied");
  expect(aiApplyResetUnavailable({ ...ticket, effective_application_stage: "ready_for_review" })).toContain("Ready for AE Application");
  expect(aiApplyResetUnavailable({ ...ticket, ai_apply: { ...run, submissionStartedAt: "2026-12-01T10:00:00Z" } })).toBeTruthy();
  expect(aiApplyResetUnavailable({ ...ticket, ai_apply: { ...run, reason: "review_handoff_pending" } })).toBeTruthy();
  expect(aiApplyResetUnavailable({ ...ticket, ai_apply_enrolled: false })).toContain("outside the current AI Apply enrollment");
  expect(aiApplyState("staff_reset")[0]).toBe("Reset by staff");
  expect(aiApplyReason("staff_reset")).toContain("fresh worker check");
});

it("gives staff a next action for LinkedIn's employer redirects", () => {
  expect(aiApplyReason("external_apply_link")).toContain("application URL");
  for (const [code,label] of [["workday","Workday"],["actalent","Actalent"],["glassdoor","Glassdoor"],["handshake","Handshake"]]) {
    expect(aiApplyReason("external_apply_"+code)).toContain(label);
    expect(aiApplyReason("external_apply_"+code)).toContain("qualify that destination");
  }
});

it("shows an approved account email mismatch as an informational note on successful Review", () => {
  const html = renderToStaticMarkup(createElement(RunDetails, {
    activity: { ...run, status: "prepared", reason: "final_review_ready", missingQuestions: [],
      informationReason: "account_email_differs_from_answers" },
    candidateId: "candidate", applicationId: "ticket",
  }));
  expect(html).toContain("The candidate profile email was used for the employer account.");
  expect(html).toContain("Review the approved email answer in the candidate profile.");
  expect(html).toContain("final Review");
  expect(html).not.toContain("@example.test");
});

describe("AI queue staff details", () => {
  it("takes multiple pending questions directly to the first outstanding answer, scoped to this ticket", () => {
    const pendingQuestions = ["Availability? A/B & C", "Location?"];
    const activity = { ...run, missingQuestions:[...run.missingQuestions,...pendingQuestions],pendingQuestions };
    const action = queueDisplay.aiApplyRowAction(activity,"candidate", "ticket", "/details","job");
    expect(action).toEqual({label:"Answer questions",href:aiApplyAnswerHref("candidate","ticket",pendingQuestions[0])});
    const html = renderToStaticMarkup(createElement(RunDetails, {activity,candidateId:"candidate",applicationId:"ticket",
      job:{id:"job",source_url:"https://example.org/description",apply_url:"https://example.org/apply"}}));
    expect(html).toContain("2 answers needed");
    expect(html).toContain("Location?");
    expect(html).toContain("Questions reported in this attempt");
    expect(html).toContain("<li>Work on A&amp;B / evenings?</li>");
    expect(html.match(/aiApplyTicket=ticket/g)).toHaveLength(2);
    expect(html).not.toContain("#question=Work+on");
    expect(html).not.toContain("/jobs/job");
    expect(html).not.toContain("https://example.org");
    for (const changes of [{pendingQuestions:[]},{pendingQuestions:null},{submissionStartedAt:run.createdAt},{status:"checking_answers"},{status:"submitted"}]) {
      expect(queueDisplay.aiApplyRowAction({...activity,...changes},"candidate","ticket","/details")?.href ?? "").not.toContain("aiApplyTicket=");
    }
  });
  it("keeps resolved question labels visible without reopening the editor or claiming the field was filled", () => {
    const activity = { ...run, missingQuestions:["Location (City)", "First Name"], pendingQuestions:[] };
    expect(queueDisplay.aiApplyActivityReason(activity)).toBe("Worker reported · Location (City) (+1 more)");
    expect(queueDisplay.aiApplyRowAction(activity, "candidate", "ticket", "/details")).toEqual({
      label:"Review ticket status", href:"/details",
    });
    const html = renderToStaticMarkup(createElement(RunDetails, {activity, candidateId:"candidate", applicationId:"ticket"}));
    for (const label of ["No answers pending", "Questions reported in this attempt", "<li>Location (City)</li>", "<li>First Name</li>"]) {
      expect(html).toContain(label);
    }
    expect(html).not.toContain("aiApplyTicket=");
    expect(html).not.toContain("Questions to answer");
    expect(html).not.toContain("this ticket gets priority");
  });
  it("respects an unavailable answer check and preserves read-only history", () => {
    const activity = { ...run, missingQuestions:["Location (City)"], pendingQuestions:null };
    for (const staffActionsAllowed of [true, false]) {
      const hidden = renderToStaticMarkup(createElement(RunDetails, {
        activity, candidateId:"candidate", applicationId:"ticket", staffActionsAllowed,
      }));
      expect(hidden).not.toContain("Location (City)");
      expect(hidden).not.toContain("aiApplyTicket=");
    }
    const history = renderToStaticMarkup(createElement(RunDetails, {
      activity:{...activity,pendingQuestions:undefined}, current:false, candidateId:"candidate", applicationId:"ticket",
    }));
    expect(history).toContain("<li>Location (City)</li>");
    expect(history).not.toContain("aiApplyTicket=");
    expect(history).not.toContain("no longer need answers");
  });
  it.each([
    ["step_controls_changed","Form fields changed","Check form changes"],
    ["captcha_required","Site challenge","Review verification steps"],
    ["posting_access_denied","Site access denied","Check site access"],
    ["challenge_tab_closed_retry_required","Verification tab closed","Review restart options"],
    ["account_creation_required","Account needed","Check employer account"],
  ])("identifies %s and opens the right run, preserving queue filters",(reason,badge,label)=>{
    const activity = {...run,reason,missingQuestions:[]};
    const href = "/ai-apply-queue?tab=needs-attention&run=req";
    expect(queueDisplay.aiApplyStopLabel(activity.status,reason)).toBe(badge);
    expect(queueDisplay.aiApplyRowAction(activity,"candidate","ticket",href)).toEqual({label,href});
  });
  it.each([
    ["external_apply_lever", "/application-queue?applicationId=ticket"],
    ["external_apply_handshake_sign_in_required", "/application-queue?applicationId=ticket"],
    ["external_apply_handshake_account_page", "/application-queue?applicationId=ticket"],
    ["apply_controls_ambiguous", "/application-queue?applicationId=ticket"],
    ["apply_control_missing", "/application-queue?applicationId=ticket"],
    ["posting_scope_unverified", "/application-queue?applicationId=ticket"],
    ["posting_access_denied", "/application-queue?applicationId=ticket"],
    ["approved_pdf_unavailable", "/application-queue?applicationId=ticket"],
    ["worker_not_polling", "/application-queue?applicationId=ticket#worker-setup"],
    ["approved_answers_load_failed", "/candidates/candidate?tab=Profile+Overview#application-readiness"],
    ["review_incomplete", "/application-queue?applicationId=ticket"],
    ["candidate_not_applying", "/candidates/candidate"],
  ])("provides a relevant destination for %s without changing ticket state", (reason, href) => {
    expect(aiApplyResolutionLink({...run,reason,missingQuestions:[]}, "candidate","ticket","job")?.href).toEqual(href);
  });

  it("shows recorded questions as context once a newer attempt supersedes them", () => {
    const html = renderToStaticMarkup(createElement(RunDetails, { activity:run, candidateId:"candidate", applicationId:"ticket", current:false }));
    expect(html).toContain("earlier attempt");
    expect(html).toContain("Work on A&amp;B / evenings?");
    expect(html).not.toContain("aiApplyTicket=");
  });
  it.each([
    ["external_apply_jobsync_directapply", "LinkedIn directs applicants to JobSync DirectApply. Verify the employer’s application URL"],
    ["unsupported_open_control", "Open the job in the candidate’s signed-in browser and check where Apply leads"],
    ["application_popup_blocked", "The worker could not safely close a popup."],
    ["external_apply_handshake_sign_in_required", "Handshake showed “Log in or sign up to apply”"],
    ["external_apply_handshake_account_page", "Brave opened Handshake’s “Log in or sign up” page."],
    ["apply_control_disabled", "Apply control was disabled"],
    ["apply_controls_ambiguous", "competing Apply controls"],
    ["apply_control_unverified", "could not verify its action or destination"],
    ["apply_control_unstable", "changed during the attempt"],
    ["submission_endpoint_not_configured", "This worker PC has no validated submission endpoint"],
    ["submission_endpoint_mismatch", "The worker PC and TalentOS point to different submission endpoints"],
    ["submission_worker_update_required", "The worker PC did not confirm a compatible submission connection"],
  ])("explains %s alongside the recorded code", (reason, message) => {
    const html = renderToStaticMarkup(createElement(RunDetails, {
      activity: { ...run, reason, missingQuestions: [] }, candidateId: "candidate", applicationId: "ticket",
    }));
    expect(html).toContain(message);
    expect(html).toContain(reason);
  });

  it("shows the observed reason, worker PC, operator, times, and candidate-scoped question link", () => {
    const html = renderToStaticMarkup(createElement(RunDetails, { activity: run, candidateId: "candidate", applicationId: "ticket" }));
    for (const value of ["Recruiting PC", "Staff One", "missing_required_answers", run.startedAt!, run.completedAt!,
      run.workerLastSeenAt!, "Worker attempts", "Work on A&amp;B / evenings?", "this ticket gets priority", "No reset is needed"]) expect(html).toContain(value);
    const target = new URL(aiApplyAnswerHref("candidate", "ticket", run.missingQuestions[0]), "https://talentos.test");
    expect(target.pathname).toBe("/candidates/candidate");
    expect(target.searchParams.get("tab")).toBe("Profile Overview");
    expect(target.searchParams.get("aiApplyTicket")).toBe("ticket");
    expect(target.searchParams.has("question")).toBe(false);
    expect(new URLSearchParams(target.hash.slice(1)).get("question")).toBe(run.missingQuestions[0]);
  });

  it("distinguishes confirmed application, pending AE sync and ambiguous delivery", () => {
    expect(aiApplyState("submitted")[0]).toBe("AE Applied · AI Auto Apply");
    expect(aiApplyState("receipt_sync_pending")[0]).toContain("stage update pending");
    const confirmed = renderToStaticMarkup(createElement(RunDetails, {
      activity: { ...run, status: "submitted", reason: "submitted", missingQuestions: [], receiptReference: "employer-123",
        submissionStartedAt: "2026-11-24T12:04:00Z", receiptConfirmedAt: "2026-11-24T12:05:00Z" },
      candidateId: "candidate", applicationId: "ticket",
    }));
    expect(confirmed).toContain("employer-123");
    expect(confirmed).toContain("Delivery confirmed");
    expect(confirmed).toContain("2026-11-24T12:05:00Z");
    const html = renderToStaticMarkup(createElement(RunDetails, {
      activity: { ...run, status: "submission_unknown", reason: "submit_unconfirmed", missingQuestions: [] },
      candidateId: "candidate", applicationId: "ticket",
    }));
    expect(html).toContain("Submission unconfirmed");
    expect(html).toContain("Automatic retry is on hold");
    expect(html).not.toContain("Take over manually");
  });

  it("offers proof verification for a current expired worker submission only", () => {
    const props = {applicationId:"application", candidateId:"candidate", activity:{...run, status:"submission_unknown",
      attemptId:"attempt", receiptEvidenceType:"worker_browser", submissionStartedAt:run.startedAt,
      submissionExpiresAt:"2020-01-01T00:00:00Z", missingQuestions:[]}};
    const html = (overrides: Partial<Parameters<typeof RunDetails>[0]> = {}) =>
      renderToStaticMarkup(createElement(RunDetails, {...props, ...overrides}));
    expect(html()).toContain("Verify submission evidence");
    expect(html()).not.toContain("Take over manually");
    for (const overrides of [{current:false}, {staffActionsAllowed:false}, {applied:true},
      {activity:{...props.activity, status:"submitted"}}, {activity:{...props.activity, receiptEvidenceType:"signed_provider"}},
      {activity:{...props.activity, attemptId:null}}, {activity:{...props.activity, receiptConfirmedAt:run.startedAt}},
      {activity:{...props.activity, submissionExpiresAt:"2099-01-01T00:00:00Z"}}]) {
      expect(html(overrides)).not.toContain("Verify submission evidence");
    }
    const form = renderToStaticMarkup(createElement(SubmissionProofForm,{applicationId:"application",runId:"run",
      attemptId:"attempt", startedAt:run.startedAt!, onRecorded:()=>{}}));
    expect(form).toContain('type="file"'); expect(form).toContain('type="checkbox"');
    expect(form).toContain('accept="image/png,image/jpeg,image/webp"'); expect(form).toContain("up to 10 MB");
    expect(form).not.toMatch(/application\/pdf|type="date"|type="time"/);
    expect(form).toMatch(/<button[^>]*disabled/);
  });

  it("distinguishes posting confirmation and staff verification from employer receipt numbers", () => {
    const render = (evidence: Partial<AiApplyActivity>) => renderToStaticMarkup(createElement(RunDetails, {
      candidateId:"candidate", applicationId:"application", applied:true, activity:{...run, status:"submitted", reason:"submitted",
        receiptConfirmedAt:run.completedAt, receiptEvidenceType:"worker_browser", ...evidence},
    }));
    const staff = render({staffVerifiedReceipt:true, receiptVerifiedByName:"Team Member", receiptProofId:"proof",
      receiptReference:"talentos-proof/internal"});
    expect(staff).toContain("Team Member"); expect(staff).toContain("Staff verification time");
    expect(staff).toContain("View ticket proof"); expect(staff).not.toContain("talentos-proof/internal");
    const posting = render({receiptPostingUrl:"https://www.linkedin.com/jobs/view/12345", receiptReference:"linkedin-posting/internal"});
    expect(posting).toContain("LinkedIn confirmed on the posting");
    expect(posting).toContain('href="https://www.linkedin.com/jobs/view/12345"');
    expect(posting).not.toContain("linkedin-posting/internal");
    const email = render({emailVerifiedReceipt:true, receiptProviderSentAt:"2026-12-08T16:36:50Z",
      receiptReference:"linkedin-email/private-id"});
    expect(email).toContain("Confirmed by LinkedIn email");
    expect(email).toContain("2026-12-08T16:36:50Z");
    expect(email).not.toContain("linkedin-email/private-id");
    expect(email).not.toContain("View worker confirmation screenshot");
    const screenshot = render({workerConfirmationImage:true});
    expect(screenshot).toContain('href="/api/ai-apply-queue/runs/request-1/confirmation-image"');
    expect(screenshot).toContain("View worker confirmation screenshot");
    expect(render({workerConfirmationImage:true, receiptConfirmedAt:null})).not.toContain("confirmation-image");
  });

  it("offers the audited proof fallback only for expired LinkedIn browser confirmation failures", () => {
    const recent = new Date(Date.now() - 120_000).toISOString();
    const base = {...run, nativeLinkedInAttempt:true, receiptEvidenceType:"worker_browser", status:"submission_unknown",
      reason:"browser_confirmation_mismatch", attemptId:"attempt", submissionStartedAt:recent, submissionExpiresAt:recent, missingQuestions:[]};
    const render = (activity: AiApplyActivity) => renderToStaticMarkup(createElement(RunDetails, {
      candidateId:"candidate", applicationId:"application", activity,
    }));
    const oldMismatch = {...base,submissionStartedAt:"2020-12-01T00:00:00Z",submissionExpiresAt:"2020-12-01T00:01:00Z"};
    for (const activity of [base, {...base,reason:"browser_receipt_unavailable"}, oldMismatch]) {
      if (activity === base || activity.reason === "browser_receipt_unavailable") {
        expect(render(activity)).toContain("Awaiting automatic confirmation");
      }
      expect(render(activity)).toContain("Verify submission evidence");
      expect(aiApplyResolutionLink(activity, "candidate", "application")).toMatchObject({label:"Verify submission evidence"});
    }
    for (const activity of [
      {...base,reason:"browser_submit_unconfirmed"}, {...base,submissionExpiresAt:new Date(Date.now() + 60_000).toISOString()},
      {...base,receiptConfirmedAt:recent}, {...base,receiptReference:"already-recorded"}, {...base,receiptEvidenceType:"signed_provider"},
    ]) {
      expect(render(activity)).not.toMatch(/Verify submission evidence|Upload confirmation image|What staff should do|Take over manually/);
      expect(aiApplyResolutionLink(activity, "candidate", "application")).toBeNull();
    }
  });

  it.each([
    ["linkedin_sign_in_required", "Sign-in completed"], ["employer_sign_in_required", "Sign-in completed"],
    ["chrome_connection_required", "Browser reconnected"], ["chrome_profile_not_active", "Candidate profile reopened"],
    ["candidate_profile_not_registered", "Candidate profile registered"],
    ["candidate_profile_busy", "Candidate profile is available"], ["employer_worker_unavailable", "Worker is ready"],
  ])("shows a specific staff completion signal for current %s", (reason, label) => {
    const props = { activity: {...run, reason, missingQuestions: []}, candidateId:"candidate", applicationId:"ticket" };
    const render = (current: boolean) => renderToStaticMarkup(createElement(RunDetails, {...props,current}));
    expect(render(true)).toContain(label);
    expect(render(false)).not.toMatch(/Sign-in completed|Take over manually|Browser reconnected|Approved PDF is ready/);
    expect(renderToStaticMarkup(createElement(RunDetails, { ...props, activity:{...props.activity, submissionStartedAt:run.startedAt} }))).not.toContain("Take over manually");
  });

  it("shows the queue PDF retry for a completed résumé blocker", () => {
    const activity = { ...run, reason: "resume_not_verified", missingQuestions: [] };
    const html = renderToStaticMarkup(createElement(RunDetails, {activity, candidateId:"candidate", applicationId:"ticket"}));
    expect(html).toContain("Retry AI Auto Apply");
    expect(html).toContain("same approved PDF");
  });

  it("offers a browser retry only for a current, completed, pre-submission window failure", () => {
    const activity = { ...run, reason: "chrome_window_not_ready", missingQuestions: [] };
    const render = (changes: Partial<AiApplyActivity> = {}, current = true, applied = false) =>
      renderToStaticMarkup(createElement(RunDetails, { activity: { ...activity, ...changes }, current,
        candidateId: "candidate", applicationId: "ticket", applied }));
    expect(aiApplyStaffHandoff(activity.reason)).toBe("prerequisite");
    expect(aiApplyReason(activity.reason)).toContain("browser window");
    for (const status of ["needs_human", "failed"]) {
      expect(render({status})).toContain("Retry AI Auto Apply");
    }
    expect(render({}, false)).not.toContain("Retry AI Auto Apply");
    expect(render({}, true, true)).not.toContain("Retry AI Auto Apply");
    for (const changes of [{completedAt:null}, {requestId:null}, {status:"submission_unknown"},
      {submissionStartedAt:run.startedAt}, {receiptReference:"receipt"}, {status:"queued"}]) {
      expect(render(changes)).not.toContain("Retry AI Auto Apply");
    }
  });

  it("gives staff the manual ticket for a Handshake account page without a sign-in retry", () => {
    const html = renderToStaticMarkup(createElement(RunDetails, { activity:{...run,reason:"external_apply_handshake_account_page",missingQuestions:[]},
      candidateId:"candidate", applicationId:"ticket", jobId:"job" }));
    expect(html).not.toContain('href="/jobs/job"');
    expect(html).toContain("Open the manual application ticket");
    expect(html).toContain("Take over manually");
    expect(html).not.toContain("Sign-in completed");
    expect(aiApplyStaffHandoff("unsupported_open_control")).toBe("manual");
    expect(aiApplyStaffHandoff("application_popup_blocked")).toBe("manual");
    expect(aiApplyStaffHandoff("unclassified_reason")).toBeNull();
  });

  it("uses the routing-event identity for an actionable block and attributes a completed takeover to its recorded operator", () => {
    const props = {candidateId:"candidate",applicationId:"ticket"};
    const activity = {...run, status:"routing_blocked", reason:"approved_pdf_unavailable", missingQuestions:[], requestId:null};
    expect(renderToStaticMarkup(createElement(RunDetails, {...props,activity}))).not.toContain("Take over manually");
    const waitingForPdf = renderToStaticMarkup(createElement(RunDetails, {...props,activity:{...activity,routingEventId:"event"}}));
    expect(waitingForPdf).toContain("TalentOS checks this ticket again automatically");
    expect(waitingForPdf).toContain("Take over manually");
    expect(waitingForPdf).not.toContain("Approved PDF is ready");
    const html = renderToStaticMarkup(createElement(RunDetails, {...props,activity:{...activity,reason:"manual_takeover"}}));
    expect(html).toContain("Taken over by");
    expect(html).toContain("Staff One");
    expect(html).toContain("Open the manual application ticket");
    expect(html).not.toContain("Take over manually");
  });

  it.each(["step_did_not_advance", "future_form_blocker"])("offers only manual takeover for the current terminal worker result %s", reason => {
    const activity = {...run, reason, missingQuestions: []};
    const render = (overrides: Partial<AiApplyActivity> = {}, current = true) => renderToStaticMarkup(createElement(RunDetails, {
      activity:{...activity,...overrides}, candidateId:"candidate", applicationId:"ticket", current,
    }));
    for (const status of ["needs_human", "failed"]) {
      const html = render({status});
      expect(html).toContain("Take over manually");
      expect(html).toContain("Open the manual application ticket");
      expect(html).not.toMatch(/Sign-in completed|Request recorded|Send to AI Auto Apply|Submit LinkedIn application/);
    }
    expect(render({},false)).not.toContain("Take over manually");
    for (const overrides of [{status:"submitted"}, {status:"submission_unknown"}, {status:"receipt_sync_pending"},
      {submissionStartedAt:run.startedAt}, {receiptReference:"receipt"}, {reason:"worker_lease_expired"},
      {reason:"unknown_receipt_format"}, {reason:"browser_delivery_unknown"}]) {
      expect(render(overrides)).not.toContain("Take over manually");
    }
    if (reason === "future_form_blocker") {
      expect(render({requestId:null,routingEventId:"routing-event",status:"routing_blocked"})).not.toContain("Take over manually");
      expect(render({completedAt:null})).not.toContain("Take over manually");
    }
  });
});
