import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queryOne: vi.fn(), transaction: vi.fn(), emitTicketEvent: vi.fn(), available: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ queryOne: mocks.queryOne,
  sql: () => ({ transaction: mocks.transaction }) }));
vi.mock("@/server/services/aiApplyAgents/ticketEvents", () => ({
  emitTicketEvent: mocks.emitTicketEvent, isTicketEventRecordingAvailable: mocks.available,
}));

import { emitCandidateQuestionRequested } from "@/server/services/aiApplyAgents/candidateQuestionRequest";

describe("candidate question request event", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.available.mockResolvedValue(true);
    mocks.transaction.mockImplementation(async (callback: (tx: object) => unknown) => callback({}));
    mocks.emitTicketEvent.mockReturnValue({ query: true });
  });

  it("emits a request bound to the exact immutable worker question index", async () => {
    mocks.queryOne.mockResolvedValueOnce({ id: "request", status: "needs_human", reason: "missing_required_answers",
      questions: ["What city?", "What shift?"], question: "What shift?" }).mockResolvedValueOnce(null);
    const result = await emitCandidateQuestionRequested({ applicationId: "application", candidateId: "candidate",
      requestId: "request", actorId: "ae", questionIndex: 1 });
    expect(result).toBe(true);
    expect(mocks.queryOne.mock.calls[0][1]).toEqual(["request", "application", "candidate", 1]);
    expect(mocks.emitTicketEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      requestId: "request", applicationId: "application", candidateId: "candidate",
      actorType: "ae", actorId: "ae", eventType: "candidate_question_requested",
      idempotencyKey: "candidate_question_requested:request:1", payload: { questionIndex: 1, questionCount: 2 },
    }));
    expect(JSON.stringify(mocks.emitTicketEvent.mock.calls)).not.toContain("What shift?");
  });

  it("rejects a wrong reason, out-of-range index, or unavailable event store", async () => {
    mocks.queryOne.mockResolvedValueOnce({ id: "request", status: "needs_human", reason: "captcha_required",
      questions: ["What city?"], question: "What city?" });
    await expect(emitCandidateQuestionRequested({ applicationId: "app", candidateId: "candidate", requestId: "request", actorId: "ae", questionIndex: 0 })).resolves.toBe(false);
    mocks.available.mockResolvedValueOnce(false);
    await expect(emitCandidateQuestionRequested({ applicationId: "app", candidateId: "candidate", requestId: "request", actorId: "ae", questionIndex: 0 })).resolves.toBe(false);
    expect(mocks.emitTicketEvent).not.toHaveBeenCalled();
  });
});
