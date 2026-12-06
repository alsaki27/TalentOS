import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/ai-apply-queue/reset-all/route";

const auth = vi.hoisted(() => vi.fn());
const reset = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({
  APPLICATION_WORKER_ROLES: ["admin", "manager", "application_engineer"],
  requireCurrentUser: auth,
}));
vi.mock("@/server/services/aiApplyRoutingService", () => ({ resetAllAiApplyActivities: reset }));

const cursor = "2026-12-01T10:30:00.123456+00:00/de49f65c-9a17-4fd4-8e95-d6efbe3f3bf4";
const post = (origin = "http://localhost", continuation?: string) => POST(new Request(
  "http://localhost/api/ai-apply-queue/reset-all" + (continuation ? `?cursor=${encodeURIComponent(continuation)}` : ""),
  { method: "POST", headers: { Origin: origin } },
));

beforeEach(() => {
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
  auth.mockResolvedValue({ context: { user: { id: "staff-user" } }, response: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it("restricts bulk reset to authenticated same-origin queue operators", async () => {
  auth.mockResolvedValueOnce({ response: new Response(null, { status: 403 }) });
  expect((await post()).status).toBe(403);
  expect(auth).toHaveBeenCalledWith(["admin", "manager", "application_engineer"]);
  expect((await post("https://outside.example")).status).toBe(403);
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "false");
  expect((await post()).status).toBe(404);
  expect(reset).not.toHaveBeenCalled();
});

it("returns the recorded counts and passes a snapshot continuation back unchanged", async () => {
  reset.mockResolvedValueOnce({ resetCount: 23, skippedCount: 1, failedCount: 1, nextCursor: cursor });
  reset.mockResolvedValueOnce({ resetCount: 1, skippedCount: 0, failedCount: 0, nextCursor: null });
  const first = await post();
  expect(first.status).toBe(200);
  expect(first.headers.get("cache-control")).toContain("no-store");
  expect(await first.json()).toEqual({ resetCount: 23, skippedCount: 1, failedCount: 1, nextCursor: cursor });
  expect(reset).toHaveBeenNthCalledWith(1, "staff-user", null);
  expect(await (await post("http://localhost", cursor)).json()).toEqual({ resetCount: 1, skippedCount: 0, failedCount: 0, nextCursor: null });
  expect(reset).toHaveBeenNthCalledWith(2, "staff-user", cursor);
});
