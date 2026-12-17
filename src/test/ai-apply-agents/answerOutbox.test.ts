import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  ticket: vi.fn(), context: vi.fn(), snapshot: vi.fn(), matcher: vi.fn(), draft: vi.fn(),
}));

vi.mock("@/server/services/aiApplyTicketAnswers", () => ({ getAiTicketQuestions: mocks.ticket }));
vi.mock("@/server/services/aiApplyAgents/ticketContext", () => ({ buildTicketContext: mocks.context }));
vi.mock("@/server/services/browserWorkerQueueService", () => ({
  BrowserWorkerQueueError: class extends Error {}, getBoundPreparationAnswers: mocks.snapshot,
}));
vi.mock("@/lib/ai/ai-apply-agents/answerMatcher", () => ({ runAnswerMatcher: mocks.matcher }));
vi.mock("@/lib/ai/ai-apply-agents/answerDrafter", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ai/ai-apply-agents/answerDrafter")>(), runAnswerDrafterAgent: mocks.draft,
}));

import { AI_APPLY_OUTBOX_HANDLERS, type AiApplyOutboxItem } from "@/server/services/aiApplyAgents/aiApplyOutboxDispatcher";
import { sanitizeTicketEventPayload } from "@/server/services/aiApplyAgents/ticketEvents";

const matcher = AI_APPLY_OUTBOX_HANDLERS.ai_apply_answer_matcher!;
const drafter = AI_APPLY_OUTBOX_HANDLERS.ai_apply_answer_drafter!;
const item: AiApplyOutboxItem = {
  id: "outbox", event_id: "event", automation_id: "ai_apply_answer_matcher", attempts: 1,
  application_id: "app", candidate_id: "candidate", request_id: "request", stage: "worker",
  event_type: "worker_result_stored", actor_type: "worker", payload: {},
};
const question = "Which framework is listed in your résumé?";
const ticket = {
  candidateId: item.candidate_id, runId: item.request_id,
  questions: ["Other question", question], questionIndices: [1, 7],
  missingQuestionChoices: [{ question, choices: ["React", "Vue"] }],
};
const draftItem = { ...item, automation_id: "ai_apply_answer_drafter", event_type: "agent_answer_matched",
  payload: { outcome: "ok", indexBasis: "worker_result", unmatchedIndexes: [7] } };
const snapshot = {
  answers: { Skills: "React", School: "Example University", "Professional summary": "Private résumé prose",
    "Work experience": "4 years", "Email address": "private@example.test", Salary: "private salary" },
  evidence: {
    Skills: { sourceRef: "profile:overview.verified_skills", factId: "skills" },
    School: { sourceRef: "document:tailored.school", factId: "school" },
    "Professional summary": { sourceRef: "document:tailored.summary", factId: "summary" },
    "Work experience": { sourceRef: "candidate_attested:verified", factId: "duration" },
    "Email address": { sourceRef: "profile:email", factId: "email" },
    Salary: { sourceRef: "candidate_attested:verified", factId: "pay" },
  },
  blocked: [],
};

describe("AI Apply pending-answer outbox", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.ticket.mockResolvedValue(ticket);
    mocks.context.mockResolvedValue({ candidateId: "candidate", jobId: "job" });
    mocks.snapshot.mockResolvedValue(snapshot);
    mocks.matcher.mockResolvedValue({ outcome: "ok", output: { matches: [
      { question, sameMeaning: false, confidence: 0.99 },
      { question: "Other question", sameMeaning: true, confidence: 0.99 },
    ] } });
    mocks.draft.mockResolvedValue({ outcome: "ok", output: { needsCandidate: false }, suggestionId: "draft" });
  });

  it("persists only raw indices and uses the same choices when model results arrive out of order", async () => {
    const matched = await matcher(item);
    expect(mocks.matcher.mock.calls[0][0].questions[1]).toEqual({ question, options: ["React", "Vue"] });
    const payload = sanitizeTicketEventPayload(matched.payload);
    expect(payload).toMatchObject({ indexBasis: "worker_result", unmatchedIndexes: [7] });
    expect(JSON.stringify(payload)).not.toContain("React");
    const drafted = await drafter({ ...draftItem, payload });
    expect(mocks.snapshot).toHaveBeenCalledWith("request", "app", "candidate", "job", "needs_human");
    expect(mocks.draft).toHaveBeenCalledWith({
      question, options: ["React", "Vue"], resumeSummary: "School: Example University",
      approvedFacts: [
        { id: "skills", question: "Skills", value: "React" },
        { id: "duration", question: "Work experience", value: "4 years" },
      ], submissionHistory: [],
    }, { candidateId: "candidate", applicationId: "app", requestId: "request", questionIndex: 7, signal: expect.any(AbortSignal) });
    expect(drafted.payload).toEqual({ outcome: "suggested", draftCount: 1 });
  });

  it.each([
    { ...ticket, candidateId: "different" }, { ...ticket, runId: "newer" },
    { ...ticket, questions: [], questionIndices: [] },
    { ...ticket, questions: ["What is your salary?"], questionIndices: [7] },
    { ...ticket, missingQuestionChoices: [{ question, choices: ["React", "Vue"], ambiguousChoices: ["Vue"] }] },
  ])("does not draft for stale, sensitive, closed or ambiguous questions", async data => {
    mocks.ticket.mockResolvedValue(data);
    await expect(drafter(draftItem)).rejects.toThrow();
    expect(mocks.draft).not.toHaveBeenCalled();
  });

  it("rejects a stale selected résumé and preserves blocked answers", async () => {
    mocks.snapshot.mockRejectedValueOnce(new Error("Changed approval"));
    await expect(drafter(draftItem)).rejects.toThrow("Changed approval");
    mocks.snapshot.mockResolvedValueOnce({ ...snapshot, blocked: [{ question, reason: "conflict" }] });
    await expect(drafter(draftItem)).rejects.toThrow();
    expect(mocks.draft).not.toHaveBeenCalled();
  });

  it("does not count a shadow result or a request for human input as a proposed answer", async () => {
    mocks.draft.mockResolvedValueOnce({ outcome: "ok", mode: "shadow", output: { needsCandidate: false } })
      .mockResolvedValueOnce({ outcome: "ok", suggestionId: "draft", output: { needsCandidate: true } });
    for (let i = 0; i < 2; i++) expect((await drafter(draftItem)).payload).toMatchObject({ draftCount: 0 });
  });
});
