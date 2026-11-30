import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import { QueueBrowserActions, type BrowserActionTicket } from "@/app/application-queue/components/QueueBrowserActions";
import type { AiApplyActivity } from "@/lib/aiApplyQueueDisplay";

const ticket: BrowserActionTicket = {
  id:"ticket", ai_apply_enrolled:true, candidates:{ id:"candidate", status:"active",pipeline_stage:"applying" },
  jobs:{title:"Developer",is_active:true,source_url:"https://www.linkedin.com/jobs/view/12345/"},
  applied_at:null, ae_applied_at:null, review_status:"approved",source_type:"manual",
  status:"assigned", ae_stage:"ready_for_application",
};
const options = { aiEnabled:true, linkedInSubmitEnabled:true, employerOrigins:["https://careers.example.test"], workers:[{id:"pc",label:"PC"}],
  onQueued() {}, onReconciled() {}, onHandoffChange() {} };
const render = (changes: Partial<BrowserActionTicket> = {}, flags: Partial<typeof options> = {}) =>
  renderToStaticMarkup(createElement(QueueBrowserActions, { ...options, ...flags, item:{...ticket,...changes} }));

describe("Application Queue browser action", () => {
  it("offers one direct submit action for an eligible enrolled ticket", () => {
    const html = render();
    expect(html).toContain("Submit LinkedIn application");
    expect(html.match(/<button\b/g)).toHaveLength(1);
    expect(html).not.toMatch(/disabled|Prepare LinkedIn|Send to AI Auto Apply/);
  });
  it("does not silently turn an enrolled submit action into preparation when the switch is paused", () => {
    const html = render({}, { linkedInSubmitEnabled:false });
    expect(html).toContain("Submit LinkedIn application");
    expect(html).toContain("disabled");
    expect(html).toContain("LinkedIn submission is paused");
    expect(html).not.toContain("Prepare LinkedIn");
  });
  it("keeps existing draft preparation for other candidates and the queue-off deployment", () => {
    for (const html of [render({ ai_apply_enrolled:false }), render({}, {aiEnabled:false})]) {
      expect(html).toContain("Prepare LinkedIn");
      expect(html).not.toContain("Submit LinkedIn application");
    }
  });
  it("allows title-slug links only for enrolled submit actions", () => {
    const jobs = { title:"Engineer",is_active:true,source_url:"https://www.linkedin.com/jobs/view/engineer-at-example-123" };
    expect(render({jobs})).toContain("Submit LinkedIn application");
    expect(render({jobs,ai_apply_enrolled:false})).not.toMatch(/Prepare LinkedIn|Submit LinkedIn application/);
    expect(render({jobs},{aiEnabled:false})).not.toMatch(/Prepare LinkedIn|Submit LinkedIn application/);
  });
  it("keeps active, uncertain and completed tickets in details without a resubmit action", () => {
    for (const status of ["queued","leased","submitting","submission_unknown","receipt_sync_pending","submitted","pilot_paused"]) {
      const activity = {status} as AiApplyActivity;
      const html = render({ai_apply:activity});
      expect(html).toContain("AI run details");
      expect(html).not.toMatch(/Submit LinkedIn application|Prepare LinkedIn/);
      expect(render({ai_apply:activity,ai_apply_enrolled:false})).not.toMatch(/Submit LinkedIn application|Prepare LinkedIn/);
    }
    for (const reason of ["missing_required_answers","linkedin_sign_in_required","unsupported_open_control",
      "external_apply_handshake_account_page","external_apply_lever","manual_takeover","unclassified_reason"]) {
      const blocked = {ai_apply:{status:"needs_human",reason} as AiApplyActivity};
      expect(render(blocked)).toContain("AI run details");
      expect(render(blocked)).not.toMatch(/Submit LinkedIn application|Prepare LinkedIn|Send to AI Auto Apply/);
      expect(render({...blocked,jobs:{title:"Employer job",is_active:true,source_url:"https://careers.example.test/jobs/1"}}))
        .not.toMatch(/Submit LinkedIn application|Prepare LinkedIn|Send to AI Auto Apply/);
    }
  });
  it("withholds submit from unreviewed, inactive, applied and external jobs", () => {
    for (const html of [render({review_status:"pending"}),render({review_status:"not_required",ae_reviewed_at:null}),
      render({ae_applied_at:"2026-01-01"}),render({candidates:{id:"candidate",status:"inactive"}}),
      render({source_type:"custom_interview"}),render({jobs:{title:"Job",is_active:true,source_url:"https://indeed.com/jobs/123"}})]) {
      expect(html).not.toMatch(/Submit LinkedIn application|Send to AI Auto Apply/);
    }
    expect(render({jobs:{title:"Job",is_active:true,source_url:"https://careers.example.test/jobs/1"}})).toContain("Send to AI Auto Apply");
  });
});
