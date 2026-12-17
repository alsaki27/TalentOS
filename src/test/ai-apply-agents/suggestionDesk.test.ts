import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn(), execute: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query, queryOne: mocks.queryOne, execute: mocks.execute }));

import { applyAiApplyDestinationSuggestionForViewer, decideAiApplySuggestionForViewer, listAiApplySuggestionDesk } from "@/server/services/aiApplyAgents/aiApplySuggestionDesk";

describe("AE AI Apply suggestion desk", () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it("pins a verified aggregator proposal on the job and marks only that authorized proposal accepted", async () => {
    mocks.queryOne.mockResolvedValueOnce({
      id: "10000000-0000-4000-8000-000000000003",
      application_id: "10000000-0000-4000-8000-000000000004",
      job_id: "10000000-0000-4000-8000-000000000005",
      resolved_url: "https://boards.greenhouse.io/acme/jobs/123",
      host: "boards.greenhouse.io", ats_family: "greenhouse",
      source_url: "https://hiring.cafe/jobs/123", company_website: "https://acme.example",
    }).mockResolvedValueOnce({ application_id: "10000000-0000-4000-8000-000000000004",
      destination_url: "https://boards.greenhouse.io/acme/jobs/123" });

    await expect(applyAiApplyDestinationSuggestionForViewer({
      suggestionId: "10000000-0000-4000-8000-000000000003",
      viewerId: "10000000-0000-4000-8000-000000000001", canManage: false,
    })).resolves.toEqual({ applicationId: "10000000-0000-4000-8000-000000000004",
      destinationUrl: "https://boards.greenhouse.io/acme/jobs/123" });
    const writeSql = mocks.queryOne.mock.calls[1][0] as string;
    expect(writeSql).toContain("UPDATE jobs j SET apply_url=$4");
    expect(writeSql).toContain("status='accepted'");
    expect(writeSql).toContain("app.assigned_to_user_id=$2::uuid");
    expect(mocks.queryOne.mock.calls[1][1]).toEqual([
      "10000000-0000-4000-8000-000000000003", "10000000-0000-4000-8000-000000000001", false,
      "https://boards.greenhouse.io/acme/jobs/123", "boards.greenhouse.io", "greenhouse", "https://hiring.cafe/jobs/123",
    ]);
  });

  it("rejects LinkedIn and non-aggregator destination proposals without writing", async () => {
    mocks.queryOne.mockResolvedValueOnce({
      id: "10000000-0000-4000-8000-000000000003", application_id: "10000000-0000-4000-8000-000000000004",
      job_id: "10000000-0000-4000-8000-000000000005", resolved_url: "https://linkedin.com/jobs/view/123",
      host: "linkedin.com", ats_family: "greenhouse", source_url: "https://hiring.cafe/jobs/123", company_website: null,
    });
    await expect(applyAiApplyDestinationSuggestionForViewer({ suggestionId: "10000000-0000-4000-8000-000000000003",
      viewerId: "10000000-0000-4000-8000-000000000001", canManage: false })).rejects.toThrow("failed the employer and portal checks");
    expect(mocks.queryOne).toHaveBeenCalledTimes(1);
  });

  it("limits ordinary AEs to tickets assigned to them", async () => {
    mocks.query.mockResolvedValue([]);
    await listAiApplySuggestionDesk("10000000-0000-4000-8000-000000000001", false);
    expect(mocks.query.mock.calls[0][0]).toContain("app.assigned_to_user_id=$1::uuid");
    expect(mocks.query.mock.calls[0][1]).toEqual(["10000000-0000-4000-8000-000000000001", false]);
  });

  it("allows managers to review all proposed suggestions", async () => {
    mocks.query.mockResolvedValue([]);
    await listAiApplySuggestionDesk("10000000-0000-4000-8000-000000000002", true);
    expect(mocks.query.mock.calls[0][0]).toContain("$2::boolean OR app.assigned_to_user_id");
    expect(mocks.query.mock.calls[0][1][1]).toBe(true);
  });

  it("does not decide a stale or inaccessible suggestion", async () => {
    mocks.execute.mockResolvedValue({ rowCount: 0 });
    await expect(decideAiApplySuggestionForViewer({
      suggestionId: "10000000-0000-4000-8000-000000000003",
      viewerId: "10000000-0000-4000-8000-000000000001", canManage: false, decision: "accepted",
    })).resolves.toBe(false);
    expect(mocks.execute.mock.calls[0][0]).toContain("app.assigned_to_user_id=$2::uuid");
  });

  it("gates both reads and writes on the request, question and each linked history revision", async () => {
    mocks.query.mockResolvedValue([]);
    mocks.execute.mockResolvedValue({ rowCount: 0 });
    const viewerId = "10000000-0000-4000-8000-000000000001";
    await listAiApplySuggestionDesk(viewerId, false);
    await decideAiApplySuggestionForViewer({ viewerId, canManage: false, decision: "accepted",
      suggestionId: "10000000-0000-4000-8000-000000000003" });
    for (const sql of [mocks.query.mock.calls[0][0], mocks.execute.mock.calls[0][0]]) {
      expect(sql).toContain("s.source_request_id=(SELECT latest.id");
      expect(sql).toContain("q.result->'missingQuestions'->s.source_question_index");
      expect(sql).toContain("candidate_submission_records");
      expect(sql).toContain("eligible.ref=citation->>'ref'");
    }
  });

  it("binds a decision to the viewer and only the still-proposed row", async () => {
    mocks.execute.mockResolvedValue({ rowCount: 1 });
    await expect(decideAiApplySuggestionForViewer({
      suggestionId: "10000000-0000-4000-8000-000000000003",
      viewerId: "10000000-0000-4000-8000-000000000001", canManage: false, decision: "edited", payload: { note: "checked" },
    })).resolves.toBe(true);
    expect(mocks.execute.mock.calls[0][0]).toContain("s.status='proposed'");
    expect(mocks.execute.mock.calls[0][1]).toEqual(["10000000-0000-4000-8000-000000000003",
      "10000000-0000-4000-8000-000000000001", "edited", false, JSON.stringify({ note: "checked" })]);
  });
});
