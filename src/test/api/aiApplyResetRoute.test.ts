import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/ai-apply-queue/[id]/reset/route";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";

const auth = vi.hoisted(() => vi.fn());
const reset = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({
  APPLICATION_WORKER_ROLES: ["admin", "manager", "application_engineer"],
  requireCurrentUser: auth,
}));
vi.mock("@/server/services/aiApplyRoutingService", () => ({ resetAiApplyActivity: reset }));

const application = "b3fc5190-f310-4903-bf52-82957037c89f";
const runId = "de49f65c-9a17-4fd4-8e95-d6efbe3f3bf4";
const createdAt = "2026-12-01T10:30:00.123456+00:00";
const post = (body: unknown, origin: string | null = "http://localhost", id = application) => POST(
  new Request("http://localhost/api/ai-apply-queue/" + id + "/reset", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(origin === null ? {} : { Origin: origin }) },
    body: JSON.stringify(body),
  }),
  { params: { id } },
);

beforeEach(() => {
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
  auth.mockResolvedValue({ context: { user: { id: "staff-user" } }, response: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it("limits reset to authenticated staff and same-origin requests", async () => {
  auth.mockResolvedValueOnce({ response: new Response(null, { status: 403 }) });
  expect((await post({ runId, createdAt })).status).toBe(403);
  expect(auth).toHaveBeenCalledWith(["admin", "manager", "application_engineer"]);
  expect((await post({ runId, createdAt }, null)).status).toBe(403);
  expect((await post({ runId, createdAt }, "https://outside.example")).status).toBe(403);
  expect(reset).not.toHaveBeenCalled();
});

it("rejects malformed IDs, extra fields, and missing or invalid activity timestamps", async () => {
  expect((await post({ runId, createdAt }, "http://localhost", "invalid")).status).toBe(400);
  for (const body of [
    null, [], {}, { runId, createdAt, workerId: "other" }, { runId, createdAt, extra: true }, { runId: "bad", createdAt },
    { runId }, { createdAt }, { runId, createdAt: "yesterday" },
    { runId, createdAt: "2026-13-40T10:30:00Z" }, { runId, createdAt: 1234 },
  ]) expect((await post(body)).status).toBe(400);
  expect(reset).not.toHaveBeenCalled();
});

it("preserves the exact displayed activity timestamp and supports a legacy handoff without a run ID", async () => {
  reset.mockResolvedValue({ status: "queued", requestId: "new-request", reason: null });
  const response = await post({ runId, createdAt });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(reset).toHaveBeenLastCalledWith(application, "staff-user", { runId, createdAt }, undefined);
  expect(await response.json()).toEqual({ status: "queued", requestId: "new-request", reason: null });
  expect((await post({ runId: null, createdAt })).status).toBe(200);
  expect(reset).toHaveBeenLastCalledWith(application, "staff-user", { runId: null, createdAt }, undefined);
  const workerId = "54d18694-dba4-4ef7-9ba8-ed58b5ec7206";
  expect((await post({ runId, createdAt, workerId })).status).toBe(200);
  expect(reset).toHaveBeenLastCalledWith(application, "staff-user", { runId, createdAt }, workerId);
  expect((await post({ runId, createdAt, workerId: null })).status).toBe(200);
  expect(reset).toHaveBeenLastCalledWith(application, "staff-user", { runId, createdAt }, null);
});

it("reports a fresh routing blocker and a stale-action conflict without claiming successful reset", async () => {
  reset.mockResolvedValueOnce({ status: "routing_blocked", requestId: null, reason: "approved_pdf_unavailable" });
  const blocker = await post({ runId, createdAt });
  expect(blocker.status).toBe(409);
  expect(await blocker.json()).toMatchObject({ reason: "approved_pdf_unavailable" });
  reset.mockRejectedValueOnce(new BrowserWorkerQueueError(409, "This activity has changed. Refresh it."));
  const stale = await post({ runId, createdAt });
  expect(stale.status).toBe(409);
  expect(await stale.json()).toEqual({ error: "This activity has changed. Refresh it." });
});

it("keeps reset unavailable while either queue flag is disabled", async () => {
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "false");
  // The reset service owns the AI lane flag. The shared HTTP guard owns worker queue access.
  reset.mockRejectedValueOnce(new BrowserWorkerQueueError(404, "AI Apply Queue is disabled"));
  expect((await post({ runId, createdAt })).status).toBe(404);
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "false");
  reset.mockClear();
  expect((await post({ runId, createdAt })).status).toBe(404);
  expect(reset).not.toHaveBeenCalled();
});
