import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ current: vi.fn(), queryOne: vi.fn(), execute: vi.fn(), currentQuestions: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  APPLICATION_WORKER_ROLES: ["admin", "manager", "application_engineer"],
  DESTRUCTIVE_MANAGER_ROLES: ["admin", "manager"],
  hasRole: (profile: { role: string }, roles: string[]) => roles.includes(profile.role),
  requireCurrentUser: mocks.current,
}));
vi.mock("@/server/db/neon", () => ({ queryOne: mocks.queryOne, execute: mocks.execute }));
vi.mock("@/server/services/aiApplyAgents/ticketContext", () => ({
  getCurrentWorkerResultQuestionEntries: mocks.currentQuestions,
}));

import { POST } from "@/app/api/applications/[id]/ai-apply-question-thread/route";

const applicationId = "11111111-1111-4111-8111-111111111111";
const candidateId = "22222222-2222-4222-8222-222222222222";
const requestId = "33333333-3333-4333-8333-333333333333";
const actorId = "44444444-4444-4444-8444-444444444444";
const origin = "https://talentos.example.test";

function requestWithQuestionIndex(questionIndex = 0) {
  return new Request(`${origin}/api/applications/${applicationId}/ai-apply-question-thread`, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ requestId, questionIndex, gmailMessageId: "gmail-message-1" }),
  });
}

describe("candidate question thread binding route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("TALENTOS_BASE_URL", origin);
    mocks.current.mockResolvedValue({ context: { user: { id: actorId }, profile: { role: "application_engineer" } }, response: null });
    mocks.queryOne.mockResolvedValueOnce({ candidateId, assignedTo: actorId });
    mocks.execute.mockResolvedValue({ rowCount: 1 });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("refuses to bind a Gmail thread when the worker request is stale", async () => {
    mocks.currentQuestions.mockResolvedValue([]);
    const response = await POST(requestWithQuestionIndex(), { params: { id: applicationId } });
    expect(response.status).toBe(409);
    expect(mocks.queryOne).toHaveBeenCalledOnce();
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("binds only a thread that matches the current request's question", async () => {
    mocks.currentQuestions.mockResolvedValue([{ rawIndex: 0, question: "What city?" }]);
    mocks.queryOne.mockResolvedValueOnce({ threadId: "gmail-thread-1" });
    const response = await POST(requestWithQuestionIndex(), { params: { id: applicationId } });
    expect(response.status).toBe(200);
    expect(mocks.queryOne).toHaveBeenCalledTimes(2);
    expect(mocks.currentQuestions).toHaveBeenCalledWith({ requestId, applicationId, candidateId });
    expect(mocks.execute).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO ai_apply_candidate_question_threads"),
      [applicationId, candidateId, requestId, "gmail-thread-1", 0, actorId]);
  });

  it("uses the raw worker-result index after earlier questions were filtered", async () => {
    mocks.currentQuestions.mockResolvedValue([{ rawIndex: 1, question: "What city?" }]);
    mocks.queryOne.mockResolvedValueOnce({ threadId: "gmail-thread-1" });
    const response = await POST(requestWithQuestionIndex(1), { params: { id: applicationId } });
    expect(response.status).toBe(200);
    expect(mocks.queryOne).toHaveBeenCalledWith(expect.stringContaining("position($3 in COALESCE(e.body_text,''))>0"),
      ["gmail-message-1", candidateId, "What city?"]);
    expect(mocks.execute).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO ai_apply_candidate_question_threads"),
      [applicationId, candidateId, requestId, "gmail-thread-1", 1, actorId]);
  });
});
