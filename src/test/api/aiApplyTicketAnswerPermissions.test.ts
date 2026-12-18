import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/applications/[id]/ai-apply-answer/route";

const mocks = vi.hoisted(() => ({
  requireCurrentUser: vi.fn(), queryOne: vi.fn(), execute: vi.fn(), getQuestions: vi.fn(), approve: vi.fn(),
  getMatcherSource: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  APPLICATION_WORKER_ROLES: ["admin", "manager", "application_engineer"],
  DESTRUCTIVE_MANAGER_ROLES: ["admin", "manager"],
  hasRole: (profile: { role: string }, roles: string[]) => roles.includes(profile.role),
  requireCurrentUser: mocks.requireCurrentUser,
}));
vi.mock("@/server/db/neon", () => ({ queryOne: mocks.queryOne, execute: mocks.execute }));
vi.mock("@/server/services/aiApplyTicketAnswers", () => ({
  getAiTicketQuestions: mocks.getQuestions, approveAiTicketAnswer: mocks.approve,
}));
vi.mock("@/server/services/candidateApplicationFactsService", () => ({
  getCurrentApprovedAnswerMatcherSource: mocks.getMatcherSource,
}));

const applicationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const assignedAe = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const otherAe = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const manager = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const workerRun = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const matcherRun = "99999999-9999-4999-8999-999999999999";
const suggestion = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const sourceFact = "88888888-8888-4888-8888-888888888888";
const jobId = "77777777-7777-4777-8777-777777777777";
const params = { params: { id: applicationId } };
const userContext = (id: string, role: string) => ({
  context: { user: { id }, profile: { user_id: id, role, role_variant: null, is_active: true } }, response: null,
});
const get = () => GET(new Request(`http://localhost/api/applications/${applicationId}/ai-apply-answer`), params);
const post = (body: object) => POST(new Request(
  `http://localhost/api/applications/${applicationId}/ai-apply-answer`, {
    method: "POST", headers: { Origin: "http://localhost", "Content-Type": "application/json" }, body: JSON.stringify(body),
  }), params);

beforeEach(() => {
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
  mocks.requireCurrentUser.mockResolvedValue(userContext(assignedAe, "application_engineer"));
  mocks.queryOne.mockResolvedValue({ assigned_to_user_id: assignedAe });
  mocks.execute.mockResolvedValue({ rowCount: 1 });
  mocks.getQuestions.mockResolvedValue({ candidateId: "candidate", questions: ["Can work onsite?"] });
  mocks.approve.mockResolvedValue({ approved: true });
  mocks.getMatcherSource.mockResolvedValue({ question: "Can work onsite?", revision: 2, value: true, valueKind: "boolean" });
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

function setupMatchedProposal(options: { suggestionStatus?: string; decidedBy?: string | null; payload?: unknown } = {}) {
  mocks.getQuestions.mockResolvedValue({ candidateId: "candidate", questions: ["Can work onsite?"], runId: workerRun });
  mocks.queryOne.mockReset();
  mocks.queryOne.mockResolvedValueOnce({ assigned_to_user_id: assignedAe }).mockResolvedValueOnce({
    id: suggestion, status: options.suggestionStatus ?? "proposed",
    payload: options.payload ?? { matches: [`0|${sourceFact}||1|0.99`] },
  }).mockResolvedValueOnce(options.decidedBy ? { decided_by: options.decidedBy } : null)
    .mockResolvedValueOnce({ job_id: jobId }).mockResolvedValueOnce({ count: 1 });
  mocks.getMatcherSource.mockResolvedValue({ question: "Can work onsite?", revision: 2, value: true, valueKind: "boolean" });
}

function matchedRequest(overrides: Record<string, unknown> = {}) {
  return post({ question: "Can work onsite?", valueType: "boolean", answer: true, runId: workerRun,
    applyGlobally: false, answerMatchSuggestionId: suggestion, answerMatchRunId: matcherRun,
    answerMatchIndex: 0, answerMatchSourceType: "candidate_fact", answerMatchSourceId: sourceFact, ...overrides });
}

it("limits question reads to the assigned AE or a manager and exposes global permission", async () => {
  const assigned = await get();
  expect(assigned.status).toBe(200);
  expect(mocks.getQuestions).toHaveBeenCalledWith(applicationId, assignedAe);
  expect(await assigned.json()).toMatchObject({ questions: ["Can work onsite?"], canApplyGlobally: false });

  mocks.requireCurrentUser.mockResolvedValueOnce(userContext(otherAe, "application_engineer"));
  expect((await get()).status).toBe(403);
  expect(mocks.getQuestions).toHaveBeenCalledTimes(1);

  mocks.requireCurrentUser.mockResolvedValueOnce(userContext(manager, "manager"));
  mocks.queryOne.mockResolvedValueOnce({ assigned_to_user_id: null });
  expect(await (await get()).json()).toMatchObject({ canApplyGlobally: true });
});

it("blocks an unassigned or other AE's write before saving an answer", async () => {
  mocks.requireCurrentUser.mockResolvedValueOnce(userContext(otherAe, "application_engineer"));
  expect((await post({ question: "Can work onsite?", valueType: "boolean", answer: true })).status).toBe(403);
  expect(mocks.approve).not.toHaveBeenCalled();

  mocks.requireCurrentUser.mockResolvedValueOnce(userContext(assignedAe, "application_engineer"));
  mocks.queryOne.mockResolvedValueOnce({ assigned_to_user_id: null });
  expect((await post({ question: "Can work onsite?", valueType: "boolean", answer: true })).status).toBe(403);
  expect(mocks.approve).not.toHaveBeenCalled();
});

it("allows candidate-scoped answers for the assigned AE and reserves global reuse for managers", async () => {
  const local = await post({ question: "Can work onsite?", valueType: "boolean", answer: true, applyGlobally: false });
  expect(local.status).toBe(200);
  expect(mocks.approve).toHaveBeenCalledWith(applicationId, assignedAe,
    { question: "Can work onsite?", valueType: "boolean", answer: true, applyGlobally: false }, undefined, undefined, true);

  mocks.requireCurrentUser.mockResolvedValueOnce(userContext(assignedAe, "application_engineer"));
  expect((await post({ question: "Can work onsite?", valueType: "boolean", answer: true, applyGlobally: true })).status).toBe(403);
  expect(mocks.approve).toHaveBeenCalledTimes(1);

  mocks.requireCurrentUser.mockResolvedValueOnce(userContext(manager, "manager"));
  mocks.queryOne.mockResolvedValueOnce({ assigned_to_user_id: assignedAe });
  expect((await post({ question: "Can work onsite?", valueType: "boolean", answer: true, applyGlobally: true })).status).toBe(200);
  expect(mocks.approve).toHaveBeenCalledTimes(2);
  expect(mocks.approve.mock.calls[1][5]).toBe(false);
});

it("accepts a matched-answer click only when its suggestion belongs to the same application, candidate, and matcher run", async () => {
  setupMatchedProposal();
  const response = await matchedRequest();

  expect(response.status).toBe(200);
  expect(mocks.queryOne).toHaveBeenNthCalledWith(2, expect.stringContaining("a.candidate_id=s.candidate_id"),
    [suggestion, applicationId, matcherRun]);
  expect(mocks.approve).toHaveBeenCalledWith(applicationId, assignedAe,
    { question: "Can work onsite?", valueType: "boolean", answer: true, runId: workerRun, applyGlobally: false },
    { suggestionId: suggestion, matchIndex: 0, sourceType: "candidate_fact", sourceId: sourceFact }, undefined, true);
  expect(mocks.execute).toHaveBeenCalledWith(expect.stringContaining("status='accepted'"),
    [suggestion, applicationId, matcherRun, assignedAe]);
});

it("allows the matcher agent run ID to differ from the worker run ID used to approve the answer", async () => {
  setupMatchedProposal();
  const response = await matchedRequest();
  expect(response.status).toBe(200);
  expect(mocks.queryOne).toHaveBeenNthCalledWith(2, expect.any(String), [suggestion, applicationId, matcherRun]);
  expect(mocks.approve).toHaveBeenCalledWith(applicationId, assignedAe,
    { question: "Can work onsite?", valueType: "boolean", answer: true, runId: workerRun, applyGlobally: false },
    { suggestionId: suggestion, matchIndex: 0, sourceType: "candidate_fact", sourceId: sourceFact }, undefined, true);
});

it.each([
  { answer: 30, valueType: "integer", revision: 2, status: 200 },
  { answer: 30, valueType: "decimal", revision: 2, status: 409 },
  { answer: 2.5, valueType: "decimal", revision: 2, status: 409 },
  { answer: 30, valueType: "integer", revision: 3, status: 409 },
  { answer: "30", valueType: "option", revision: 2, status: 200 },
])("recomputes a candidate-scoped conversion on approval ($answer $valueType revision $revision)", async ({ answer, valueType, revision, status }) => {
  const question = "How many months have you used Civil 3D professionally?";
  setupMatchedProposal({ payload: { matches: [`0|${sourceFact}||1|1|convert:months:2`] } });
  mocks.getQuestions.mockResolvedValue({ candidateId: "candidate", questions: [question], runId: workerRun,
    ...(valueType === "option" && { missingQuestionChoices: [{ question, choices: ["2.5", "30"] }] }) });
  mocks.getMatcherSource.mockResolvedValue({ question: "Years of professional experience using Civil 3D",
    revision, value: 2.5, valueKind: "decimal" });
  expect((await matchedRequest({ question, valueType, answer })).status).toBe(status);
  if (status === 409) expect(mocks.approve).not.toHaveBeenCalled();
  else expect(mocks.approve).toHaveBeenCalledWith(applicationId, assignedAe,
    { question, valueType, answer, runId: workerRun, applyGlobally: false },
    { suggestionId: suggestion, matchIndex: 0, sourceType: "candidate_fact", sourceId: sourceFact }, undefined, true);
});

it("rejects a client-substituted answer even when both matcher IDs are valid", async () => {
  setupMatchedProposal();
  const response = await matchedRequest({ answer: false });
  expect(response.status).toBe(409);
  expect(mocks.approve).not.toHaveBeenCalled();
  expect(mocks.execute).not.toHaveBeenCalled();
});

it("rejects a matcher index or source that does not match the stored proposal", async () => {
  setupMatchedProposal();
  const wrongIndex = await matchedRequest({ answerMatchIndex: 1 });
  expect(wrongIndex.status).toBe(409);
  expect(mocks.approve).not.toHaveBeenCalled();
});

it("treats a repeated accepted-match click as idempotent for the same AE", async () => {
  setupMatchedProposal({ decidedBy: assignedAe });
  const response = await matchedRequest();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ approved: true, idempotent: true });
  expect(mocks.approve).not.toHaveBeenCalled();
  expect(mocks.execute).not.toHaveBeenCalled();
});

it("does not treat another AE's accepted-match click as idempotent", async () => {
  setupMatchedProposal({ decidedBy: otherAe });
  const response = await matchedRequest();
  expect(response.status).toBe(409);
  expect(mocks.approve).not.toHaveBeenCalled();
});
it("rejects stale matcher suggestions before saving the answer", async () => {
  mocks.queryOne.mockResolvedValueOnce({ assigned_to_user_id: assignedAe }).mockResolvedValueOnce(null);
  const response = await post({ question: "Can work onsite?", valueType: "boolean", answer: true,
    runId: workerRun, applyGlobally: false, answerMatchRunId: matcherRun,
    answerMatchIndex: 0, answerMatchSourceId: sourceFact, answerMatchSourceType: "candidate_fact",
    answerMatchSuggestionId: suggestion });
  expect(response.status).toBe(409);
  expect(mocks.approve).not.toHaveBeenCalled();
});
