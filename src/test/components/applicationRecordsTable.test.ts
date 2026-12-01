import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ApplicationRecordsTable, { type CandidateApplicationRow } from "@/components/candidates/shared/ApplicationRecordsTable";

const row: CandidateApplicationRow = {
  application_id: "app-one", candidate_id: "candidate-one", candidate_name: "Test Candidate",
  job_id: "job-one", job_title: "Engineer", company_name: "Company", status_group: "Withdrawn",
  source_type: "custom_interview", job_source: "manual", source_url: null, location: null,
  applied_at: null, next_action: "Public next action",
  tailored_resume_version_id: null, sharepoint_resume_url: null,
  application_resume_url: null, application_resume_filename: null,
  interview_stages: [{ round_number: 1 }, { round_number: 2 }], has_preparation: true,
};
function render(overrides = {}) {
  return renderToStaticMarkup(createElement(ApplicationRecordsTable, {
    applications: [row], total: 1, page: 1, pageSize: 25, sort: "applied_at", order: "desc",
    onSort: () => {}, onPageChange: () => {}, ...overrides,
  }));
}
describe("shared application records table", () => {
  it("shows the same complete record columns and the next action", () => {
    const html = render();
    for (const label of ["Company", "Job role", "Job ID", "Source", "Location", "Resume", "Status", "Interview", "Prep docs", "Applied", "Next action", "Actions"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain("2 stages");
    expect(html).toContain("Custom interview");
    expect(html).toContain("Public next action");
    expect(html).toContain('/candidates/candidate-one/applications/app-one');
  });
  it("identifies the candidate on the all-candidate dashboard", () => {
    expect(render({ showCandidate: true })).toContain("Test Candidate");
    expect(render()).not.toContain("Test Candidate");
  });
  it("shows Screening and Interview round counts separately in a mixed record", () => {
    const html = render({ applications: [{ ...row, interview_stages: [
      { round_number: 1, round_type: "screening" }, { round_number: 2, round_type: "interview" },
      { round_number: 3, round_type: "screening" },
    ] }] });
    expect(html).toContain("3 stages");
    expect(html).toContain("Screening 2 · Interview 1");
    expect(html).not.toContain("Stage 3");
  });
  it("never renders staff notes in records, even if a row includes them", () => {
    const html = render({ applications: [{ ...row, notes: "Private first line\nSecond line" }] });
    expect(html).toContain("Public next action");
    expect(html).not.toContain("Staff notes · Private");
    expect(html).not.toContain("Private first line");
  });
  it("shows empty results and shared pagination", () => {
    expect(render({ applications: [] })).toContain("No applications match these filters.");
    expect(render({ total: 51 })).toContain("Page 1 of 3");
  });
});
