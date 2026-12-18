import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ current: vi.fn(), queryOne: vi.fn(), currentEntries: vi.fn(), emitRequest: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  APPLICATION_WORKER_ROLES: ["admin", "manager", "application_engineer"],
  DESTRUCTIVE_MANAGER_ROLES: ["admin", "manager"],
  hasRole: (profile: { role: string }, roles: string[]) => roles.includes(profile.role),
  requireCurrentUser: mocks.current,
}));
vi.mock("@/server/db/neon", () => ({ queryOne: mocks.queryOne }));
vi.mock("@/server/services/aiApplyAgents/ticketContext", () => ({
  getCurrentWorkerResultQuestionEntries: mocks.currentEntries,
}));
vi.mock("@/server/services/aiApplyAgents/candidateQuestionRequest", () => ({
  emitCandidateQuestionRequested: mocks.emitRequest,
}));

import { POST } from "@/app/api/applications/[id]/ai-apply-question/route";

const applicationId = "11111111-1111-4111-8111-111111111111";
const candidateId = "22222222-2222-4222-8222-222222222222";
const requestId = "33333333-3333-4333-8333-333333333333";
const actorId = "44444444-4444-4444-8444-444444444444";
const origin = "https://talentos.example.test";

function request(questionIndex: number) {
  return new Request(`${origin}/api/applications/${applicationId}/ai-apply-question`, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ requestId, questionIndex }),
  });
}

describe("candidate question draft request route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("TALENTOS_BASE_URL", origin);
    mocks.current.mockResolvedValue({ context: { user: { id: actorId }, profile: { role: "application_engineer" } }, response: null });
    mocks.queryOne.mockResolvedValue({ candidateId, assignedTo: actorId });
    mocks.currentEntries.mockResolvedValue([{ question: "What city?", rawIndex: 1 }]);
    mocks.emitRequest.mockResolvedValue(true);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("passes the selected raw worker-result index to the request event", async () => {
    const response = await POST(request(1), { params: { id: applicationId } });
    expect(response.status).toBe(200);
    expect(mocks.currentEntries).toHaveBeenCalledWith({ requestId, applicationId, candidateId });
    expect(mocks.emitRequest).toHaveBeenCalledWith({ applicationId, candidateId, requestId, actorId, questionIndex: 1 });
    await expect(response.json()).resolves.toEqual({ requested: true, requestId, questionIndex: 1, question: "What city?" });
  });
});
