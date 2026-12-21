import { beforeEach, expect, it, vi } from "vitest";

const fixtures = vi.hoisted(() => ({
  query: vi.fn(),
  queryOne: vi.fn(),
  sql: vi.fn(),
  profiles: vi.fn(),
  facts: vi.fn(),
  globalAnswers: vi.fn(),
  pending: vi.fn(),
  matcher: vi.fn(),
}));

vi.mock("@/server/db/neon", () => ({ query: fixtures.query, queryOne: fixtures.queryOne, sql: fixtures.sql }));
vi.mock("@/server/services/aiApplyAgents/answerMatcherBatch", () => ({ getAnswerMatcherSuggestionsForBatch: fixtures.matcher }));
vi.mock("@/server/services/candidateApplicationFactsService", () => ({
  listCandidateApplicationFacts: vi.fn(),
  listCandidateApplicationFactsForCandidates: fixtures.facts,
  listGlobalApplicationAnswers: fixtures.globalAnswers,
  loadApplicationFactProfile: vi.fn(),
  loadApplicationFactProfiles: fixtures.profiles,
  pendingReportedQuestions: fixtures.pending,
}));

import { getAiTicketQuestionsForApplications } from "@/server/services/aiApplyTicketAnswers";

const app1 = "10000000-0000-4000-8000-000000000001";
const app2 = "10000000-0000-4000-8000-000000000002";
const candidate1 = "20000000-0000-4000-8000-000000000001";
const candidate2 = "20000000-0000-4000-8000-000000000002";
const run1 = "30000000-0000-4000-8000-000000000001";
const run2 = "30000000-0000-4000-8000-000000000002";
const choiceQuestion = "Which shift can you work?";
const plainQuestion = "Can you work onsite?";

beforeEach(() => {
  vi.resetAllMocks();
  fixtures.query.mockResolvedValue([
    { application_id: app1, candidate_id: candidate1, job_id: "job1", id: run1,
      completed_at: "2026-12-11T12:00:00Z", questions: [choiceQuestion],
      choice_reports: [{ question: choiceQuestion, choices: ["Morning", "Evening"], ambiguousChoices: ["Evening"] }],
      screening_reported_at: "2026-12-11T12:00:00Z", reason: "missing_required_answers" },
    { application_id: app2, candidate_id: candidate2, job_id: "job2", id: run2,
      completed_at: "2026-12-11T12:05:00Z", questions: [plainQuestion], choice_reports: null,
      screening_reported_at: "2026-12-11T12:05:00Z", reason: "missing_verified_contact" },
  ]);
  fixtures.profiles.mockResolvedValue(new Map([[candidate1, {}], [candidate2, {}]]));
  fixtures.facts.mockResolvedValue(new Map([[candidate1, []], [candidate2, []]]));
  fixtures.globalAnswers.mockResolvedValue([{ id: "global-1" }]);
  fixtures.pending.mockImplementation(async (_candidate, _profile, _facts, questions) => new Set(questions));
});

it("keeps shared suggestions out of a candidate-only decision in a mixed batch", async () => {
  const common = { completed_at: "2026-12-11T12:00:00Z", questions: [plainQuestion],
    choice_reports: null, screening_reported_at: null, reason: "missing_required_answers" };
  fixtures.query.mockResolvedValueOnce([
    { ...common, application_id: app1, candidate_id: candidate1, job_id: "job1", id: run1,
      scope: {host:"example.test",tenant:"tenant",grant:"local"} },
    { ...common, application_id: app2, candidate_id: candidate2, job_id: "job2", id: run2 },
  ]).mockResolvedValueOnce([]);
  fixtures.globalAnswers.mockResolvedValue([{ id: "global-1", question: "Which tool did you use?", value: "SQL",
    valueKind: "text", revision: 1, state: "active" }]);
  fixtures.matcher.mockResolvedValue(new Map());
  const results=await getAiTicketQuestionsForApplications([app1,app2]);
  expect(results.get(app1)?.questions).toEqual([plainQuestion]);
  expect(fixtures.pending.mock.calls[0][6]).toEqual([]);
  expect(fixtures.matcher.mock.calls[0][0].map((task:{applicationId:string})=>task.applicationId)).toEqual([app2]);
});

it("batches current runs, profiles, facts, and global answers while preserving question choices", async () => {
  const result = await getAiTicketQuestionsForApplications([app1, app2, app1]);

  expect(result.get(app1)).toEqual({ candidateId: candidate1, questions: [choiceQuestion], runId: run1,
    questionIndices: [0],
    missingQuestionChoices: [{ question: choiceQuestion, choices: ["Morning", "Evening"], ambiguousChoices: ["Evening"] }] });
  expect(result.get(app2)).toEqual({ candidateId: candidate2, questions: [plainQuestion], questionIndices: [0], runId: run2 });
  expect(fixtures.query).toHaveBeenCalledTimes(1);
  expect(fixtures.query.mock.calls[0][0]).toContain("a.id = ANY($1::uuid[])");
  expect(fixtures.query.mock.calls[0][0]).toContain("q.status = 'needs_human'");
  expect(fixtures.profiles).toHaveBeenCalledWith([candidate1, candidate2]);
  expect(fixtures.facts).toHaveBeenCalledWith([candidate1, candidate2]);
  expect(fixtures.globalAnswers).toHaveBeenCalledTimes(1);
  expect(fixtures.pending).toHaveBeenCalledTimes(2);
  expect(fixtures.pending.mock.calls[0][6]).toEqual([{ id: "global-1" }]);
  expect(fixtures.matcher).not.toHaveBeenCalled();
});

it.each(["provider error", "abstention", "timeout"])("keeps assigned AE questions and choices during %s", async failure => {
  const ae = "40000000-0000-4000-8000-000000000001";
  fixtures.globalAnswers.mockResolvedValue([{ id: "global-1", question: "A different question", value: "Yes",
    valueKind: "text", revision: 1, state: "active" }]);
  if (failure === "provider error") fixtures.matcher.mockRejectedValue(new Error("provider unavailable"));
  else if (failure === "abstention") fixtures.matcher.mockResolvedValue(new Map());
  else fixtures.matcher.mockReturnValue(new Promise(() => undefined));
  vi.useFakeTimers();
  try {
    const result = getAiTicketQuestionsForApplications([app1, app2], ae);
    await vi.advanceTimersByTimeAsync(1500);
    const answers = await result;
    expect(fixtures.query.mock.calls[0][0]).toContain("a.assigned_to_user_id = $2::uuid");
    expect(fixtures.query.mock.calls[0][1]).toEqual([[app1, app2], ae]);
    expect(fixtures.matcher).toHaveBeenCalledOnce();
    expect(answers.get(app1)).toMatchObject({ candidateId: candidate1, questions: [choiceQuestion],
      missingQuestionChoices: [{ question: choiceQuestion, choices: ["Morning", "Evening"] }] });
    expect(answers.get(app2)).toMatchObject({ candidateId: candidate2, questions: [plainQuestion] });
    expect(answers.get(app1)).not.toHaveProperty("answerMatches");
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});

it("keeps the original worker-result index after an earlier question is satisfied by an approved fact", async () => {
  const approvedQuestion = "What is your preferred name?";
  const pendingQuestion = "What city can you commute from?";
  fixtures.query.mockResolvedValueOnce([{
    application_id: app1, candidate_id: candidate1, job_id: "job1", id: run1,
    completed_at: "2026-12-11T12:00:00Z", questions: [approvedQuestion, pendingQuestion, pendingQuestion],
    choice_reports: null, screening_reported_at: null, reason: "missing_required_answers",
  }]);
  fixtures.pending.mockImplementation(async (_candidate, _profile, _facts, questions) => new Set([questions[1]]));

  const result = await getAiTicketQuestionsForApplications([app1]);
  expect(result.get(app1)).toEqual({ candidateId: candidate1, questions: [pendingQuestion], questionIndices: [1], runId: run1 });
});

it("ranks exact candidate answers over the first 200 and resolves conflicts and refusals before truncating", async () => {
  const fact = {
    candidateId: candidate1, jobId: null, id: "saved", question: choiceQuestion, value: "Morning",
    valueKind: "text", revision: 1, disposition: "known", reviewState: "approved", reviewedBy: "staff",
    reviewedAt: "2026-01-01T00:00:00Z", sourceKind: "candidate_attested", sourceRef: "verified",
  };
  const unrelated = Array.from({ length: 210 }, (_, i) => ({ ...fact, id: "other-" + i, question: "Other " + i }));
  fixtures.facts.mockResolvedValue(new Map([[candidate1, [
    { ...fact, id: "conflict", question: "Tool" },
    { ...fact, id: "old", question: "Former answer" },
    { ...fact, id: "stale-profile", question: "Name", sourceKind: "profile", sourceRef: "name" },
    { ...fact, id: "wrong-candidate", candidateId: candidate2 },
    { ...fact, id: "different-job", jobId: "job2", question: "Legacy question" },
    ...unrelated,
    { ...fact, id: "disagrees", question: "Tool", value: "Other" },
    { ...fact, id: "old", question: "Former answer", revision: 2, disposition: "declined", value: null },
    { ...fact, id: "similar", question: "What shift would you prefer to work?" },
    { ...fact, id: "variant", question: "Which shift can you work (required)" }, fact,
  ]]]));
  fixtures.globalAnswers.mockResolvedValue([{ id: "global", question: "Former answer", state: "active", value: "Yes" }]);
  fixtures.matcher.mockResolvedValue(new Map());
  await getAiTicketQuestionsForApplications([app1, app2]);
  const tasks = fixtures.matcher.mock.calls[0][0];
  const task = tasks.find((row: { applicationId: string }) => row.applicationId === app1);
  expect(task.input.facts).toHaveLength(200);
  expect(task.input.facts.slice(0, 3)).toMatchObject([{ id: "saved", value: "Morning" }, { id: "variant" }, { id: "similar" }]);
  expect(task.input.globalAnswers).toEqual([]);
  for (const id of ["wrong-candidate", "different-job", "old", "conflict", "disagrees", "stale-profile", "global"]) {
    expect(task.answerValues.has(id)).toBe(false);
  }
  const second = tasks.find((row: { applicationId: string }) => row.applicationId === app2);
  expect(second.input.facts).toEqual([]);
  expect(second.input.globalAnswers).toMatchObject([{ id: "global" }]);
});

it("returns no work without touching the database for an empty application list", async () => {
  expect(await getAiTicketQuestionsForApplications([])).toEqual(new Map());
  expect(fixtures.query).not.toHaveBeenCalled();
  expect(fixtures.profiles).not.toHaveBeenCalled();
});
