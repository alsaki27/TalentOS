import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/ae-assist/answer-tickets/[id]/claim/route";

const mocks = vi.hoisted(() => ({ requireCurrentUser: vi.fn(), queryOne: vi.fn() }));
vi.mock("@/lib/auth", () => ({ APPLICATION_WORKER_ROLES: ["admin", "manager", "application_engineer"],
  requireCurrentUser: mocks.requireCurrentUser }));
vi.mock("@/server/db/neon", () => ({ queryOne: mocks.queryOne }));
vi.mock("@/app/api/browser-worker/v3/_http", () => ({
  assertQueueOperatorOrigin: vi.fn(), queueResponse: (action: () => Promise<Response>) => action(),
}));

const applicationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const aeId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const params = { params: { id: applicationId } };

beforeEach(() => {
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
  mocks.requireCurrentUser.mockResolvedValue({
    context: { user: { id: aeId }, profile: { display_name: "Assigned AE" } }, response: null,
  });
  mocks.queryOne.mockResolvedValue({ id: applicationId });
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it("atomically assigns an unassigned, current answer ticket to the claiming AE", async () => {
  const response = await POST(new Request(`http://localhost/api/ae-assist/answer-tickets/${applicationId}/claim`, {
    method: "POST", headers: { Origin: "http://localhost" },
  }), params);

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ applicationId, assignedToUserId: aeId });
  const [sql, args] = mocks.queryOne.mock.calls[0];
  expect(sql).toContain("a.assigned_to_user_id IS NULL");
  expect(sql).toContain("status='needs_human'");
  expect(sql).toContain("ORDER BY created_at DESC,id DESC LIMIT 1");
  expect(args).toEqual([applicationId, aeId]);
});

it("rejects stale or already claimed tickets without overwriting the assignment", async () => {
  mocks.queryOne.mockResolvedValue(null);
  await expect(POST(new Request(`http://localhost/api/ae-assist/answer-tickets/${applicationId}/claim`, {
    method: "POST", headers: { Origin: "http://localhost" },
  }), params)).rejects.toMatchObject({ status: 409 });
});
