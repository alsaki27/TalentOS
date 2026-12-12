import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/applications/[id]/ai-apply-answer/route";

const mocks = vi.hoisted(() => ({
  requireCurrentUser: vi.fn(), queryOne: vi.fn(), execute: vi.fn(), getQuestions: vi.fn(), approve: vi.fn(),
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

const applicationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const assignedAe = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const otherAe = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const manager = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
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
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it("limits question reads to the assigned AE or a manager and exposes global permission", async () => {
  const assigned = await get();
  expect(assigned.status).toBe(200);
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
    { question: "Can work onsite?", valueType: "boolean", answer: true, applyGlobally: false });

  mocks.requireCurrentUser.mockResolvedValueOnce(userContext(assignedAe, "application_engineer"));
  expect((await post({ question: "Can work onsite?", valueType: "boolean", answer: true, applyGlobally: true })).status).toBe(403);
  expect(mocks.approve).toHaveBeenCalledTimes(1);

  mocks.requireCurrentUser.mockResolvedValueOnce(userContext(manager, "manager"));
  mocks.queryOne.mockResolvedValueOnce({ assigned_to_user_id: assignedAe });
  expect((await post({ question: "Can work onsite?", valueType: "boolean", answer: true, applyGlobally: true })).status).toBe(200);
  expect(mocks.approve).toHaveBeenCalledTimes(2);
});

it("accepts a matched-answer click only when its suggestion belongs to the same application, candidate, and matcher run", async () => {
  const runId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const matcherRunId = "99999999-9999-4999-8999-999999999999";
  const suggestionId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  mocks.getQuestions.mockResolvedValue({ candidateId: "candidate", questions: ["Can work onsite?"], runId });
  mocks.queryOne.mockResolvedValueOnce({ assigned_to_user_id: assignedAe }).mockResolvedValueOnce({
    id: suggestionId, run_id: matcherRunId, status: "proposed", decided_by: null,
  });
  const response = await post({ question: "Can work onsite?", valueType: "boolean", answer: true,
    runId, answerMatchRunId: matcherRunId, applyGlobally: false, answerMatchSuggestionId: suggestionId });

  expect(response.status).toBe(200);
  expect(mocks.queryOne).toHaveBeenNthCalledWith(2, expect.stringContaining("a.candidate_id=s.candidate_id"),
    [suggestionId, applicationId, matcherRunId]);
  expect(mocks.approve).toHaveBeenCalledWith(applicationId, assignedAe,
    { question: "Can work onsite?", valueType: "boolean", answer: true, runId, applyGlobally: false });
  expect(mocks.execute).toHaveBeenCalledWith(expect.stringContaining("status='accepted'"),
    [suggestionId, applicationId, matcherRunId, assignedAe]);
});

it("allows the matcher agent run ID to differ from the worker run ID used to approve the answer", async () => {
  const runId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const suggestionId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  mocks.getQuestions.mockResolvedValue({ candidateId: "candidate", questions: ["Can work onsite?"], runId });
  mocks.queryOne.mockResolvedValueOnce({ assigned_to_user_id: assignedAe }).mockResolvedValueOnce({
    id: suggestionId, run_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", status: "proposed", decided_by: null,
  });
  const response = await post({ question: "Can work onsite?", valueType: "boolean", answer: true,
    runId, answerMatchRunId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", applyGlobally: false, answerMatchSuggestionId: suggestionId });
  expect(response.status).toBe(200);
  expect(mocks.approve).toHaveBeenCalledWith(applicationId, assignedAe,
    { question: "Can work onsite?", valueType: "boolean", answer: true, runId, applyGlobally: false });
  expect(mocks.execute).toHaveBeenCalledWith(expect.stringContaining("status='accepted'"),
    [suggestionId, applicationId, "dddddddd-dddd-4ddd-8ddd-dddddddddddd", assignedAe]);
});

it("treats a repeated accepted-match click as idempotent for the same AE", async () => {
  const runId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const suggestionId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  mocks.getQuestions.mockResolvedValue({ candidateId: "candidate", questions: ["Can work onsite?"], runId });
  mocks.queryOne.mockResolvedValueOnce({ assigned_to_user_id: assignedAe }).mockResolvedValueOnce({
    id: suggestionId, run_id: runId, status: "accepted", decided_by: assignedAe,
  });
  const response = await post({ question: "Can work onsite?", valueType: "boolean", answer: true,
    runId, answerMatchRunId: runId, applyGlobally: false, answerMatchSuggestionId: suggestionId });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ approved: true, idempotent: true });
  expect(mocks.approve).not.toHaveBeenCalled();
  expect(mocks.execute).not.toHaveBeenCalled();
});

it("does not treat another AE's accepted-match click as idempotent", async () => {
  const runId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const suggestionId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  mocks.getQuestions.mockResolvedValue({ candidateId: "candidate", questions: ["Can work onsite?"], runId });
  mocks.queryOne.mockResolvedValueOnce({ assigned_to_user_id: assignedAe }).mockResolvedValueOnce({
    id: suggestionId, run_id: runId, status: "accepted", decided_by: otherAe,
  });
  const response = await post({ question: "Can work onsite?", valueType: "boolean", answer: true,
    runId, answerMatchRunId: runId, applyGlobally: false, answerMatchSuggestionId: suggestionId });
  expect(response.status).toBe(409);
  expect(mocks.approve).not.toHaveBeenCalled();
});
it("rejects stale matcher suggestions before saving the answer", async () => {
  mocks.queryOne.mockResolvedValueOnce({ assigned_to_user_id: assignedAe }).mockResolvedValueOnce(null);
  const response = await post({ question: "Can work onsite?", valueType: "boolean", answer: true,
    runId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", applyGlobally: false,
    answerMatchRunId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    answerMatchSuggestionId: "ffffffff-ffff-4fff-8fff-ffffffffffff" });
  expect(response.status).toBe(409);
  expect(mocks.approve).not.toHaveBeenCalled();
});
