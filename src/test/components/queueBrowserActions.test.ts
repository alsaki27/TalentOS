import { createElement } from "react";
import { ManualPacketSummary } from "@/app/application-queue/components/ManualPacket";
import { PreparationChecks } from "@/app/application-queue/components/PreparationExplanation";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import { QueueBrowserActions, type BrowserActionTicket } from "@/app/application-queue/components/QueueBrowserActions";
import type { AiApplyActivity } from "@/lib/aiApplyQueueDisplay";

const ticket: BrowserActionTicket = {
  id:"ticket", ai_apply_enrolled:true, ai_apply_manual_handoff_enabled:true,
  candidates:{ id:"candidate", status:"active",pipeline_stage:"applying" },
  jobs:{title:"Developer",is_active:true,source_url:"https://careers.example.org/jobs/123"},
  applied_at:null, ae_applied_at:null, review_status:"approved",source_type:"manual",
  status:"assigned", ae_stage:"ready_for_application",
};
const render = (changes: Partial<BrowserActionTicket> = {}, aiEnabled = true) =>
  renderToStaticMarkup(createElement(QueueBrowserActions, { item:{...ticket,...changes}, aiEnabled, workers:null,
    onQueued() {}, onReconciled() {}, onHandoffChange() {} }));

describe("Application Queue browser action", () => {
  it("says on the row why AI Apply will not pick a Ready ticket up, from fields the row already has",()=>{
    const note="AI Apply will not pick this up: ";
    expect(render()).not.toContain(note);
    expect(render({ai_apply_enrolled:undefined})).not.toContain(note);
    expect(render({ai_apply_enrolled:false})).toContain(note+"not in the AI Apply pilot.");
    expect(render({ai_apply_enrolled:false},false)).not.toContain(note);
    expect(render({review_status:"pending"})).toContain(note+"review is not recorded.");
    expect(render({status:"on_hold"})).toContain(note+"ticket status is not eligible.");
    expect(render({candidates:{id:"candidate",status:"paused",pipeline_stage:"applying"}})).toContain(note+"candidate is not active and Applying.");
    expect(render({jobs:{title:"Developer",is_active:false}})).toContain(note+"job is closed.");
    expect(render({ai_apply_enrolled:false,applied_at:"2026-12-20T00:00:00Z"})).not.toContain(note);
    expect(render({ai_apply_enrolled:false,ae_stage:"ready_for_review"})).not.toContain(note);
  });

  it("shows the opt-in packet only on eligible tickets and separates candidate work from proof",()=>{
    expect(render({})).not.toContain("Manual assistance");
    expect(render({ai_apply_manual_packet_enabled:true})).toContain("Manual assistance");
    expect(render({ai_apply_manual_packet_enabled:true,review_status:"pending"})).not.toContain("Manual assistance");
    const packet={state:"candidate_action" as const,canChange:true,owner:"Fixture staff",source:"https://www.linkedin.com/jobs/view/12345/",
      destination:null,routeKind:"board_native",revision:"a".repeat(64),problem:null,resumeVersion:"approved-version",
      answers:[{question:"Schedule?",value:"Yes",expiresAt:null}],unresolved:[{question:"Start date?",reason:"unknown" as const}]};
    const html=renderToStaticMarkup(createElement(ManualPacketSummary,{packet,busy:false,change() {}}));
    expect(html).toContain("Candidate must act");
    expect(html).toContain("Fixture staff");
    expect(html).toContain("approved-version");
    expect(html).toContain("Start date?");
    expect(html).not.toMatch(/<a |<img|<iframe|type="submit"/);
    const proof=renderToStaticMarkup(createElement(ManualPacketSummary,{
      packet:{...packet,state:"proof_pending",canChange:false},busy:false,change() {}}));
    expect(proof).toContain("Proof pending");
    expect(proof).not.toContain("<button");
  });

  it("keeps LinkedIn native work in the guarded human path even for an enrolled ticket",()=>{
    const html=render({ai_apply_scoped_routes:true,ai_apply_manual_packet_enabled:true,
      jobs:{title:"Engineer",is_active:true,source_url:"https://www.linkedin.com/jobs/view/12345/",
        application_routes_enabled:true,application_route:{routeKind:"board_native",destinationStatus:"verified",routeNeedsReview:false}}});
    expect(html).toContain("Human action needed");
    expect(html).toContain("Manual assistance");
    expect(html).not.toMatch(/Send to AI Auto Apply|Prepare LinkedIn/);
  });

  it("keeps an Indeed form hosted for a Glassdoor listing off the guarded worker path",()=>{
    const destination="https://apply.indeed.com/job/12345";
    const html=render({ai_apply_scoped_routes:true,ai_apply_manual_packet_enabled:true,
      jobs:{title:"Engineer",is_active:true,source_url:"https://www.glassdoor.ca/job-listing/engineer.htm?jl=123456789",
        application_routes_enabled:true,application_route:{routeKind:"external",destinationStatus:"verified",
          postingKey:"glassdoor:123456789",destinationUrl:destination,effectiveApplicationUrl:destination,routeNeedsReview:false}}});
    expect(html).toContain("Human action needed");
    expect(html).not.toContain("Send to AI Auto Apply");
  });

  it("renders the blocker, responsible team and supporting checks without a dispatch action", () => {
    const html = renderToStaticMarkup(createElement(PreparationChecks,{data:{
      questionPreflight:{expected:3,approved:2,needsReview:1},
      reason:"approved_pdf_unavailable",owner:"AE",source:"www.linkedin.com",destination:"example.org",
      checks:{pdf:false,stage:true,candidate:true,review:true,reviewer:true,job:true,policy:true,enrolled:true,
        workers:1,availability:"worker_busy",paused:false},
    }}));
    expect(html).toContain("Next owner — AE");
    expect(html).toContain("2 of 3 likely questions have approved answers");
    expect(html).toContain("Predictions never block pickup");
    expect(html).toContain("Approved PDF storage record — No");
    expect(html).toContain("example.org");
    expect(html).toContain("busy");
    expect(html).not.toContain("<button");
  });

  it("offers a read-only explanation even when a Ready ticket cannot be dispatched", () => {
    expect(render({ review_status:"pending" })).toContain("Why isn");
    expect(render({},false)).not.toContain("Why isn");
    expect(render({ae_stage:"ready_for_review"})).not.toContain("Why isn");
  });

  it("offers AI preparation for a reviewed enrolled job on an unregistered portal origin", () => {
    const html = render({ jobs:{title:"Engineer",is_active:true,source_url:"https://jobs.unlisted-portal.example/jobs/123",
      application_routes_enabled:true, application_route:{routeKind:"unknown",destinationStatus:"unresolved",routeNeedsReview:true}} });
    expect(html).toContain("Send to AI Auto Apply");
    expect(html).not.toMatch(/Submit LinkedIn application|Prepare LinkedIn/);
  });

  it("offers preparation for a LinkedIn URL without enabling final submission", () => {
    const html = render({ jobs:{title:"Engineer",is_active:true,source_url:"https://www.linkedin.com/jobs/view/12345/"} });
    expect(html).toContain("Send to AI Auto Apply");
    expect(html).not.toContain("Submit LinkedIn application");
  });

  it("offers preparation when the ticket status itself is ready_for_application", () => {
    const html = render({ status:"ready_for_application", jobs:{title:"Engineer",is_active:true,
      source_url:"https://jobs.ashbyhq.com/resurgent-industries/example"} });
    expect(html).toContain("Send to AI Auto Apply");
  });

  it("keeps existing activity visible and withholds a duplicate handoff", () => {
    const html = render({ai_apply:{status:"queued"} as AiApplyActivity});
    expect(html).toContain("AI run details");
    expect(html).not.toContain("Send to AI Auto Apply");
  });

  it("offers an explicit staff retry for an unenrolled ticket blocked before worker assignment", () => {
    const html = render({ai_apply_enrolled:false, ai_apply:{status:"routing_blocked", reason:"employer_worker_unavailable",
      requestId:null} as AiApplyActivity});
    expect(html).toContain("Retry AI Auto Apply");
  });

  it("preserves ticket, candidate, review, and HTTPS URL gates", () => {
    for (const changes of [
      {ai_apply_enrolled:false, ai_apply_manual_handoff_enabled:false},
      {review_status:"pending"},
      {review_status:"not_required",ae_reviewed_at:null},
      {ae_applied_at:"2026-01-01"},
      {candidates:{id:"candidate",status:"inactive"}},
      {source_type:"custom_interview"},
      {jobs:{title:"Job",is_active:true,source_url:"http://careers.example.org/jobs/1"}},
      {jobs:{title:"Job",is_active:true,source_url:"https://127.0.0.1/jobs/1"}},
      {jobs:{title:"Job",is_active:false,source_url:"https://careers.example.org/jobs/1"}},
    ] as Partial<BrowserActionTicket>[]) {
      expect(render(changes)).not.toContain("Send to AI Auto Apply");
    }
    expect(render({}, false)).not.toContain("Send to AI Auto Apply");
  });
});
