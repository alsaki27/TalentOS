import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  query: vi.fn(),
  queryOne: vi.fn(),
  sql: vi.fn(),
  runReview: vi.fn(),
  approved: vi.fn(),
}));

vi.mock("@/server/db/neon", () => ({
  execute: mocks.execute,
  query: mocks.query,
  queryOne: mocks.queryOne,
  sql: mocks.sql,
}));
vi.mock("@/server/services/aiApplyAgents/reviewCheckerService", () => ({
  runAiApplyReviewChecker: mocks.runReview,
}));
vi.mock("@/server/services/candidateApplicationFactsService", () => ({
  getApprovedApplicationAnswers: mocks.approved,
}));

import { AI_APPLY_OUTBOX_HANDLERS, type AiApplyOutboxItem } from "@/server/services/aiApplyAgents/aiApplyOutboxDispatcher";

const reviewItem: AiApplyOutboxItem = {
  id: "outbox-review",
  event_id: "event-review",
  automation_id: "ai_apply_review_checker",
  attempts: 1,
  application_id: "10000000-0000-4000-8000-000000000001",
  candidate_id: "10000000-0000-4000-8000-000000000002",
  request_id: "10000000-0000-4000-8000-000000000003",
  stage: "worker",
  event_type: "worker_result_stored",
  actor_type: "worker",
  payload: { finalReviewReady: true, resultStatus: "prepared", reasonCode: "final_review_ready", manualReview: true },
};

const storedPacket = {
  result: { reviewSnapshot: [
    { label: "Position", displayedValue: "Product Designer" },
    { label: "Resume", displayedValue: "Nujhat_Product_Designer.pdf" },
  ] },
  jobId: "10000000-0000-4000-8000-000000000004",
  jobTitle: "Product Designer",
  company: "Northstar Labs",
  pdfFilename: "Nujhat_Product_Designer.pdf",
  pdfHash: "a".repeat(64),
  atsPreparation: false,
};

describe("AI Apply manual review checker outbox handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queryOne.mockResolvedValue(storedPacket);
    mocks.approved.mockResolvedValue({answers:{}, evidence:{}, blocked:[]});
    mocks.query.mockResolvedValue([{
      factId: "10000000-0000-4000-8000-000000000005",
      question: "Work authorization",
      valueKind: "boolean",
      value: true,
    }]);
    mocks.runReview.mockResolvedValue({ outcome: "ok", output: { checks: [], overall: "ready" } });
  });

  it("checks a bound immutable manual review against the pinned approved PDF and approved facts", async () => {
    const handler = AI_APPLY_OUTBOX_HANDLERS.ai_apply_review_checker;
    expect(handler).toBeTypeOf("function");
    const completion = await handler!(reviewItem);

    expect(mocks.queryOne).toHaveBeenCalledWith(expect.stringContaining("q.result @> '{\"status\":\"prepared\",\"reason\":\"final_review_ready\",\"manualReview\":true}'::jsonb"), [
      reviewItem.request_id, reviewItem.application_id, reviewItem.candidate_id,
    ]);
    expect(mocks.queryOne.mock.calls[0][0]).toContain("x.content_sha256=q.content_sha256");
    expect(mocks.queryOne.mock.calls[0][0]).toContain("q.resume_revision=encode(sha256");
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("review_state='approved'"), [
      reviewItem.candidate_id, storedPacket.jobId,
    ]);
    expect(mocks.runReview).toHaveBeenCalledWith({
      reviewPage: { fields: storedPacket.result.reviewSnapshot },
      approvedPacket: {
        jobTitle: storedPacket.jobTitle,
        company: storedPacket.company,
        pinnedPdfFilename: storedPacket.pdfFilename,
        pinnedPdfHashVerified: true,
        approvedFacts: [{ factId: "10000000-0000-4000-8000-000000000005", question: "Work authorization", value: "Yes" }],
      },
    }, { applicationId: reviewItem.application_id, candidateId: reviewItem.candidate_id });
    expect(completion).toEqual({ eventType: "agent_review_checked", payload: {
      outcome: "ok", checkCount: 0, flaggedCount: 0, overall: "ready",
    } });
  });

  it("skips missing or malformed manual review packets without invoking the checker", async () => {
    const handler = AI_APPLY_OUTBOX_HANDLERS.ai_apply_review_checker!;
    mocks.queryOne.mockResolvedValueOnce(null);
    await expect(handler(reviewItem)).rejects.toThrow("Trusted manual Review fields are unavailable.");
    expect(mocks.runReview).not.toHaveBeenCalled();

    mocks.queryOne.mockResolvedValueOnce({ ...storedPacket,
      result: { reviewSnapshot: [{ label: "Resume", displayedValue: "resume.pdf", extra: "untrusted" }] },
    });
    await expect(handler(reviewItem)).rejects.toThrow("Manual Review packet or approved PDF pin is malformed.");
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.runReview).not.toHaveBeenCalled();
  });

  it("rechecks the latest prepared ticket and includes only its reviewed labels from the bound sources", async () => {
    const snapshot = [...storedPacket.result.reviewSnapshot, {label:"Degree",displayedValue:"Bachelor's Degree"},
      {label:"Grade point average",displayedValue:"3.86"}, {label:"Preferred work arrangement",displayedValue:"Hybrid"}];
    mocks.queryOne.mockResolvedValueOnce({...storedPacket,atsPreparation:true,result:{reviewSnapshot:snapshot}})
      .mockResolvedValueOnce({resumeVersionId:"10000000-0000-4000-8000-000000000009",pdfHash:storedPacket.pdfHash,
        profile:{work_mode_preference:"Hybrid",timezone:"UTC"},
        resume:{education:[{degree:"Bachelor of Science",school:"Test University",gpa:"3.68"}]}});
    mocks.approved.mockResolvedValueOnce({
      answers:{Degree:"BSc","Unrelated answer":"private"},
      evidence:{Degree:{factId:"fact1",sourceRef:"candidate_attested:demo"},"Unrelated answer":{factId:"fact2",sourceRef:"profile:demo"}},
      blocked:[],
    });
    await AI_APPLY_OUTBOX_HANDLERS.ai_apply_review_checker!(reviewItem);
    expect(mocks.queryOne.mock.calls[0][0]).toContain("latest.application_id = q.application_id");
    const [sql,params]=mocks.queryOne.mock.calls[1];
    expect(params).toEqual([reviewItem.request_id,reviewItem.application_id,reviewItem.candidate_id,storedPacket.jobId]);
    for (const clause of ["q.status = 'prepared'","final_review_ready","manualReview","reviewSnapshot",
      "latest.application_id = q.application_id ORDER BY latest.created_at DESC, latest.id DESC",
      "v.id = a.tailored_resume_version_id","v.id = q.resume_version_id","v.status = 'approved'","x.id = q.export_id",
      "x.content_sha256 = q.content_sha256","= q.resume_revision","q.browser_policy->>'portal' <> 'linkedin'"]) expect(sql).toContain(clause);
    expect(mocks.approved).toHaveBeenCalledWith(reviewItem.candidate_id,storedPacket.jobId);
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.runReview.mock.calls[0][0].approvedPacket.approvedFacts).toEqual([
      {question:"Degree", value:"BSc",factId:"fact1"},
      {question:"GPA",value:"3.68",factId:expect.any(String)},
      {question:"Work mode preference",value:"Hybrid",factId:expect.any(String)},
    ]);
  });

  it("never falls back to legacy facts when the approved file or latest ticket no longer matches", async () => {
    mocks.queryOne.mockResolvedValueOnce({...storedPacket,atsPreparation:true}).mockResolvedValueOnce(null);
    await expect(AI_APPLY_OUTBOX_HANDLERS.ai_apply_review_checker!(reviewItem)).rejects.toThrow("no longer current");
    expect(mocks.runReview).not.toHaveBeenCalled();
    expect(mocks.query).not.toHaveBeenCalled();
  });
});
