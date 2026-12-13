import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  execute: vi.fn(), query: vi.fn(), queryOne: vi.fn(), sql: vi.fn(),
  currentQuestions: vi.fn(), currentEntries: vi.fn(), runParser: vi.fn(), emitEvent: vi.fn(),
}));
vi.mock("@/server/db/neon", () => ({ execute: mocks.execute, query: mocks.query,
  queryOne: mocks.queryOne, sql: mocks.sql }));
vi.mock("@/server/services/aiApplyAgents/ticketContext", () => ({
  buildTicketContext: vi.fn(), getCurrentWorkerResultQuestions: mocks.currentQuestions,
  getCurrentWorkerResultQuestionEntries: mocks.currentEntries, getCurrentWorkerResultQuestionDetails: vi.fn(),
  getWorkerResultQuestions: vi.fn(),
}));
vi.mock("@/server/services/aiApplyAgents/factReplyParserService", () => ({ runFactReplyParser: mocks.runParser }));
vi.mock("@/server/services/aiApplyAgents/ticketEvents", () => ({ emitTicketEvent: mocks.emitEvent }));

import { AI_APPLY_OUTBOX_HANDLERS, type AiApplyOutboxItem } from "@/server/services/aiApplyAgents/aiApplyOutboxDispatcher";

const item: AiApplyOutboxItem = {
  id: "outbox-1", event_id: "event-1", automation_id: "ai_apply_fact_reply_parser", attempts: 1,
  application_id: "11111111-1111-4111-8111-111111111111",
  candidate_id: "22222222-2222-4222-8222-222222222222",
  request_id: "33333333-3333-4333-8333-333333333333",
  stage: "candidate_reply", event_type: "candidate_reply_ingested", actor_type: "candidate",
  payload: { questionRequestId: "44444444-4444-4444-8444-444444444444", questionIndices: [0],
    threadMatchedBySystem: true, candidateMatchedBySystem: true },
};

describe("candidate reply parser dispatcher current-request guard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queryOne.mockResolvedValueOnce({ body: "I live in Houston.", sender: "candidate@example.test",
      email: "candidate@example.test", threadId: "gmail-thread-1" }).mockResolvedValueOnce({
      result: { missingQuestions: ["What city?"], missingQuestionChoices: [] },
    });
    mocks.currentEntries.mockResolvedValue([]);
  });

  it("does not send a reply to AI when its worker request is no longer the latest eligible attempt", async () => {
    const handler = AI_APPLY_OUTBOX_HANDLERS.ai_apply_fact_reply_parser;
    expect(handler).toBeTypeOf("function");
    await expect(handler!(item)).rejects.toThrow("Bound candidate question request is no longer the current eligible worker attempt.");
    expect(mocks.queryOne.mock.calls[0][0]).toContain("t.active=true AND t.application_id=$3::uuid");
    expect(mocks.currentEntries).toHaveBeenCalledWith({ requestId: item.payload.questionRequestId,
      applicationId: item.application_id, candidateId: item.candidate_id });
    expect(mocks.runParser).not.toHaveBeenCalled();
  });
});
