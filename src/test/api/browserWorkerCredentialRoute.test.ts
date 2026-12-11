import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/browser-worker/v3/jobs/[id]/credential/route";

const service = vi.hoisted(() => ({
  getBrowserWorkerCredential: vi.fn(), saveBrowserWorkerCredential: vi.fn(),
}));
vi.mock("@/server/services/browserWorkerQueueService", () => ({
  assertBrowserWorkerQueueEnabled: () => {
    if (process.env.BROWSER_WORKER_QUEUE_ENABLED !== "true") throw Object.assign(new Error("disabled"), { status: 404 });
  },
  BrowserWorkerQueueError: class extends Error { constructor(public status: number, message: string) { super(message); } },
  getBrowserWorkerCredential: service.getBrowserWorkerCredential,
  saveBrowserWorkerCredential: service.saveBrowserWorkerCredential,
}));

const origin = "https://talentos.test";
const params = { params: { id: "10000000-0000-4000-8000-000000000001" } };
const workerHeaders = { Authorization: `Bearer tbwq_${"a".repeat(64)}`, "X-Browser-Worker-Lease": `tblq_${"b".repeat(64)}` };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("worker credential route", () => {
  it("returns a no-store credential response through the worker lease service", async () => {
    service.getBrowserWorkerCredential.mockResolvedValue({ credential: { state: "pending" }, accountState: null });
    const response = await GET(new Request(`${origin}/credential?portalOrigin=https%3A%2F%2Fjobs.example.test`, { headers: workerHeaders }), params);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual({ credential: { state: "pending" }, accountState: null });
    expect(service.getBrowserWorkerCredential).toHaveBeenCalledWith(expect.any(Request), params.params.id, "https://jobs.example.test");
  });

  it("preserves prior account state when no password has been saved", async () => {
    service.getBrowserWorkerCredential.mockResolvedValue({ credential: null, accountState: "signup_submitted" });
    const response = await GET(new Request(`${origin}/credential?portalOrigin=https%3A%2F%2Fjobs.example.test`, { headers: workerHeaders }), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ credential: null, accountState: "signup_submitted" });
  });

  it("saves a pre-signup credential without marking the account created", async () => {
    service.saveBrowserWorkerCredential.mockResolvedValue({ saved: true, state: "pending", accountCreated: false });
    const response = await POST(new Request(`${origin}/credential`, {
      method: "POST", headers: { ...workerHeaders, "content-type": "application/json" },
      body: JSON.stringify({ portalOrigin: "https://jobs.example.test", loginEmail: "candidate@example.test", password: "synthetic-secret", signupConfirmed: false }),
    }), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ saved: true, state: "pending", accountCreated: false });
    expect(service.saveBrowserWorkerCredential).toHaveBeenCalledWith(expect.any(Request), params.params.id,
      expect.objectContaining({ signupConfirmed: false }));
  });

  it("rejects oversized or malformed payloads before calling the service", async () => {
    const oversized = await POST(new Request(`${origin}/credential`, { method: "POST", body: "x".repeat(9000) }), params);
    expect(oversized.status).toBe(413);
    const malformed = await POST(new Request(`${origin}/credential`, { method: "POST", body: "{" }), params);
    expect(malformed.status).toBe(400);
    expect(service.saveBrowserWorkerCredential).not.toHaveBeenCalled();
  });
});
