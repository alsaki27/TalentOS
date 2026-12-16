import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/browser-worker/v3/jobs/[id]/account-context/route";

const service = vi.hoisted(() => ({ getBrowserWorkerAccountContext: vi.fn() }));
vi.mock("@/server/services/browserWorkerAccountContext", () => service);

const params = { params: { id: "10000000-0000-4000-8000-000000000001" } };
const headers = { Authorization: `Bearer tbwq_${"a".repeat(64)}`, "X-Browser-Worker-Lease": `tblq_${"b".repeat(64)}` };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
  service.getBrowserWorkerAccountContext.mockResolvedValue({ accountState: "unknown", credentialAvailable: false });
});
afterEach(() => vi.unstubAllEnvs());

describe("worker account-context route", () => {
  it("returns a no-store read through the leased context service", async () => {
    const response = await GET(new Request("https://talentos.test/context?portalOrigin=https%3A%2F%2Fjobs.example.test", { headers }), params);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual({ accountState: "unknown", credentialAvailable: false });
    expect(service.getBrowserWorkerAccountContext).toHaveBeenCalledWith(expect.any(Request), params.params.id, "https://jobs.example.test");
  });
});
