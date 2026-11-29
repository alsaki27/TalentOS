import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/applications/[id]/ai-apply-reconcile/route";

const mocks = vi.hoisted(() => ({ current: vi.fn(), retry: vi.fn() }));
vi.mock("@/lib/auth", () => ({ APPLICATION_WORKER_ROLES: ["admin","manager","ae"], requireCurrentUser: mocks.current }));
vi.mock("@/server/services/browserWorkerSubmissionService", () => ({ retryStoredBrowserReceipt: mocks.retry }));
const id = "77777777-7777-4777-8777-777777777777";
const actor = "88888888-8888-4888-8888-888888888888";
const origin = "https://talentos.example.test";
const request = (from: string) => new Request(origin + "/api/applications/" + id + "/ai-apply-reconcile",
  { method: "POST", headers: { origin: from } });
describe("staff receipt synchronization", () => {
  beforeEach(() => {
    vi.resetAllMocks(); vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true"); vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true");
    vi.stubEnv("TALENTOS_BASE_URL", origin);
    mocks.current.mockResolvedValue({ context:{ user:{id:actor} }, response:null });
  });
  afterEach(() => vi.unstubAllEnvs());
  it("requires staff, same-origin and the enabled AI queue", async () => {
    mocks.current.mockResolvedValueOnce({response:new Response(null,{status:403})});
    expect((await POST(request(origin),{params:{id}})).status).toBe(403);
    expect((await POST(request("https://unrelated.example.test"),{params:{id}})).status).toBe(403);
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED","false");
    expect((await POST(request(origin),{params:{id}})).status).toBe(404);
    expect(mocks.retry).not.toHaveBeenCalled();
  });
  it("looks up the receipt on the server for the specific ticket and records the staff identity", async () => {
    mocks.retry.mockResolvedValue({status:"submitted",duplicate:false});
    const res=await POST(request(origin),{params:{id}});
    expect(res.status).toBe(200);
    expect(mocks.retry).toHaveBeenCalledWith(id,actor);
    expect(res.headers.get("cache-control")).toBe("no-store, private");
  });
});
