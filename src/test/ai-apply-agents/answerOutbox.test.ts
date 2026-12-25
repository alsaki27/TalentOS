import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  history: vi.fn(),
  ticket: vi.fn(), context: vi.fn(), snapshot: vi.fn(), matcher: vi.fn(), draft: vi.fn(), plan: vi.fn(),
}));

vi.mock("@/server/db/neon", () => ({ query: mocks.history }));

vi.mock("@/server/services/aiApplyAgents/answerDraftPlan", () => ({ planAnswerDrafts: mocks.plan }));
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
import { normalizeApplicationQuestion } from "@/lib/candidateApplicationFacts";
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
  it("matches a long worker report in bounded pages and sends only the unmatched worker index to drafting", async () => {
    const questions = [...Array.from({ length: 42 }, (_, i) => "Framework skill " + i), question];
    mocks.ticket.mockResolvedValue({ ...ticket, questions, questionIndices: questions.map((_, i) => i + 3) });
    mocks.matcher.mockImplementation(async ({ questions: pending }: { questions: { question: string }[] }) => ({
      outcome: "ok", output: { matches: pending.slice().reverse().map(entry => ({
        question: entry.question, sameMeaning: entry.question !== question, confidence: 0.97,
      })) },
    }));
    const matched = await matcher(item);
    expect(mocks.matcher.mock.calls.map(([input]) => input.questions.length)).toEqual([20, 20, 3]);
    expect(mocks.matcher.mock.calls[2][0].questions[2]).toEqual({ question, options: ["React", "Vue"] });
    expect(mocks.context.mock.calls[2][2]).toEqual(questions.slice(40));
    const payload = sanitizeTicketEventPayload(matched.payload);
    expect(payload).toMatchObject({ questionCount: 43, matchedCount: 42, unmatchedIndexes: [45], confidence: 0.97 });
    expect(JSON.stringify(payload)).not.toContain("Framework");
    await drafter({ ...draftItem, payload });
    expect(mocks.draft.mock.calls.map(([, context]) => context.questionIndex)).toEqual([45]);
  });

  it("stops at provider failure instead of handing a partial result to drafting", async () => {
    const questions = Array.from({ length: 48 }, (_, i) => "Framework skill " + i);
    mocks.ticket.mockResolvedValue({ ...ticket, questions, questionIndices: questions.map((_, i) => i) });
    mocks.matcher.mockResolvedValueOnce({ outcome: "ok", output: { matches: [] } })
      .mockResolvedValueOnce({ outcome: "route_error" });
    await expect(matcher(item)).rejects.toThrow("provider route failed");
    expect(mocks.matcher).toHaveBeenCalledTimes(2);
    expect(mocks.draft).not.toHaveBeenCalled();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.plan.mockResolvedValue({ attempts: 10, waiting: new Map() });
    mocks.ticket.mockResolvedValue(ticket);
    mocks.context.mockResolvedValue({ candidateId: "candidate", jobId: "job" });
    mocks.snapshot.mockResolvedValue(snapshot);
    mocks.matcher.mockResolvedValue({ outcome: "ok", output: { matches: [
      { question, sameMeaning: false, confidence: 0.99 },
      { question: "Other question", sameMeaning: true, confidence: 0.99 },
    ] } });
    mocks.draft.mockResolvedValue({ outcome: "ok", output: { needsCandidate: false }, suggestionId: "draft" });
  });

  it("requests only personal references on grouped tickets and excludes stray shared results", async () => {
    mocks.ticket.mockResolvedValue({...ticket,candidateOnly:true});
    mocks.context.mockResolvedValue({candidateId:"candidate",jobId:"job",globalAnswers:[
      {id:"shared",question,value:"Yes",valueKind:"text",revision:1},
    ]});
    await matcher(item);
    expect(mocks.context).toHaveBeenCalledWith("app",["candidateFacts"],["Other question",question]);
    expect(mocks.matcher.mock.calls[0][0].globalAnswers).toEqual([]);
  });

  it("persists only raw indices and uses the same choices when model results arrive out of order", async () => {
    const matched = await matcher(item);
    expect(mocks.context).toHaveBeenCalledWith("app", ["candidateFacts", "globalAnswers"], ["Other question", question]);
    expect(mocks.matcher.mock.calls[0][0].questions[1]).toEqual({ question, options: ["React", "Vue"] });
    const payload = sanitizeTicketEventPayload(matched.payload);
    expect(payload).toMatchObject({ indexBasis: "worker_result", unmatchedIndexes: [7] });
    expect(JSON.stringify(payload)).not.toContain("React");
    const drafted = await drafter({ ...draftItem, payload });
    expect(mocks.snapshot).toHaveBeenCalledWith("request", "app", "candidate", "job", "needs_human");
    expect(mocks.draft).toHaveBeenCalledWith({
      question, options: ["React", "Vue"], resumeSummary: "",
      approvedFacts: [
        { id: "skills", question: "Skills", value: "React" },
      ], submissionHistory: [],
    }, { candidateId: "candidate", applicationId: "app", requestId: "request", questionIndex: 7, signal: expect.any(AbortSignal) });
    expect(drafted.payload).toEqual({ outcome: "suggested", draftCount: 1 });
  });

  it("retrieves a current reviewed submission beyond the first hundred facts without leaking unrelated answers", async () => {
    const candidate = "20000000-0000-4000-8000-000000000005";
    const id = "20000000-0000-4000-8000-000000000006";
    const prompt = "Which software did you use for the drainage redesign?";
    const source = "Software used on engineering projects";
    const answer = "Drainage redesign used OpenRoads. Terrain modeling used Civil 3D.";
    const ref = "history:" + id + ":3";
    const extra = Array.from({ length: 120 }, (_, i) => "Work experience with other system " + i);
    mocks.context.mockResolvedValue({ candidateId: candidate, jobId: "job" });
    mocks.ticket.mockResolvedValue({ ...ticket, candidateId: candidate, questions: [prompt], questionIndices: [7] });
    mocks.snapshot.mockResolvedValue({
      answers: { ...Object.fromEntries(extra.map(k => [k, "Private unrelated details"])), [source]: answer },
      evidence: { ...Object.fromEntries(extra.map(k => [k, { factId: k, revision: 1, sourceRef: "document:verified" }])),
        [source]: { factId: id, revision: 3, sourceRef: "document:submission-record:" + id } },
      blocked: [],
    });
    mocks.history.mockResolvedValueOnce([{ ref }]).mockResolvedValueOnce([{ ref: ref.slice(0, -1) + "2" }]);
    const event = { ...draftItem, candidate_id: candidate };
    await drafter(event);
    expect(mocks.history).toHaveBeenCalledWith(expect.any(String), [candidate, [id]]);
    expect(mocks.draft.mock.calls[0][0]).toEqual({ question: prompt, options: [], approvedFacts: [],
      resumeSummary: "", submissionHistory: [{ id: ref, question: source, answer }] });
    expect((await drafter(event)).payload).toMatchObject({ draftCount: 0 });
    expect(mocks.draft).toHaveBeenCalledTimes(1);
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

  // Only words the Skills fact covers, so each one has evidence.
  const skillQuestions = ["Which", "What", "List the"].flatMap(start =>
    ["software", "tools", "technologies", "languages", "frameworks"].map(noun => `${start} ${noun} do you use?`));
  const longForm = (count: number) => {
    const questions = ["Which telescope?", "What is your salary?",
      ...skillQuestions.slice(0, count)];
    const indices = questions.map((_, i) => i);
    mocks.ticket.mockResolvedValue({ candidateId: "candidate", runId: "request", questions, questionIndices: indices });
    mocks.snapshot.mockResolvedValue({ answers: { Skills: "React" }, blocked: [], evidence: { Skills: snapshot.evidence.Skills } });
    return { ...draftItem, payload: { ...draftItem.payload, unmatchedIndexes: indices } };
  };
  const drafted = () => mocks.draft.mock.calls.map(([, context]) => context.questionIndex).sort((a, b) => a - b);

  it("drafts ten of a long report, skipping sensitive questions and those without evidence", async () => {
    const result = await drafter(longForm(13));
    expect(drafted()).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(result.payload).toEqual({ outcome: "suggested", draftCount: 10 });
  });

  it("drafts the questions most tickets wait on first, within what is left of the hourly limit", async () => {
    mocks.plan.mockResolvedValue({ attempts: 2, waiting: new Map([
      [normalizeApplicationQuestion(skillQuestions[7]), 4],
      [normalizeApplicationQuestion(skillQuestions[9]), 2],
    ]) });
    await drafter(longForm(13));
    expect(mocks.plan).toHaveBeenCalledWith("candidate");
    expect(drafted()).toEqual([9, 11]);
  });

  it("keeps the drafts it made when the provider fails part way", async () => {
    const event = longForm(6);
    mocks.draft.mockResolvedValueOnce({ outcome: "ok", output: { needsCandidate: false }, suggestionId: "draft" })
      .mockResolvedValue({ outcome: "route_error" });
    expect((await drafter(event)).payload).toEqual({ outcome: "suggested", draftCount: 1 });
    mocks.draft.mockReset().mockResolvedValue({ outcome: "route_error" });
    await expect(drafter(event)).rejects.toThrow("provider route failed");
    expect(mocks.draft).toHaveBeenCalledTimes(2);
  });

  it("does not count a shadow result or a request for human input as a proposed answer", async () => {
    mocks.draft.mockResolvedValueOnce({ outcome: "ok", mode: "shadow", output: { needsCandidate: false } })
      .mockResolvedValueOnce({ outcome: "ok", suggestionId: "draft", output: { needsCandidate: true } });
    for (let i = 0; i < 2; i++) expect((await drafter(draftItem)).payload).toMatchObject({ draftCount: 0 });
  });
});
