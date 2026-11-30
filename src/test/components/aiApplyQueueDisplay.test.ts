import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RunDetails } from "@/app/ai-apply-queue/AiApplyActivity";
import { aiApplyAnswerHref, aiApplyReason, aiApplyResolutionLink, aiApplyState, canRetryAiApply, type AiApplyActivity } from "@/lib/aiApplyQueueDisplay";

const run: AiApplyActivity = {
  requestId: "request-1", status: "needs_human", workerId: "pc-1", workerLabel: "Recruiting PC",
  workerLastSeenAt: "2026-11-24T12:03:00Z", requestedBy: "staff-id", requestedByName: "Staff One",
  createdAt: "2026-11-24T11:00:00Z", startedAt: "2026-11-24T12:00:00Z", completedAt: "2026-11-24T12:02:00Z",
  attempt: 2, reason: "missing_required_answers", missingQuestions: ["Work on A&B / evenings?"],
};

it("gives staff a next action for LinkedIn's employer redirects", () => {
  expect(aiApplyReason("external_apply_link")).toContain("application URL");
  for (const [code,label] of [["workday","Workday"],["actalent","Actalent"],["glassdoor","Glassdoor"],["handshake","Handshake"]]) {
    expect(aiApplyReason("external_apply_"+code)).toContain(label);
    expect(aiApplyReason("external_apply_"+code)).toContain("qualify that destination");
  }
});

describe("AI queue staff details", () => {
  it.each([
    ["external_apply_lever", "/jobs/job"],
    ["external_apply_handshake_sign_in_required", "/jobs/job"],
    ["apply_controls_ambiguous", "/jobs/job"],
    ["apply_control_missing", "/jobs/job"],
    ["posting_scope_unverified", "/jobs/job"],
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
    ["external_apply_handshake_sign_in_required", "Handshake showed “Log in or sign up to apply”"],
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
      run.workerLastSeenAt!, "Worker attempts", "Work on A&amp;B / evenings?"]) expect(html).toContain(value);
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
    for (const state of ["submission_unknown", "submitted", "receipt_sync_pending", "leased", "new_status"]) {
      expect(canRetryAiApply(state)).toBe(false);
    }
    expect(canRetryAiApply("needs_human")).toBe(true);
  });
});
