import { afterEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/ai-apply-queue/application-sites/route";

const auth = vi.hoisted(() => ({ staff: ["admin","manager","application_engineer"], current: vi.fn() }));
const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ APPLICATION_WORKER_ROLES: auth.staff, requireCurrentUser: auth.current }));
vi.mock("@/server/services/aiApplySiteSummary", () => ({ readAiApplySiteSummary: read }));
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it("requires authorized queue staff and both feature flags before querying", async () => {
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true"); vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","false");
  expect((await GET()).status).toBe(404);
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
  for (const status of [401,403]) {
    auth.current.mockResolvedValueOnce({ response: new Response(null,{status}) });
    expect((await GET()).status).toBe(status);
    expect(auth.current).toHaveBeenLastCalledWith(auth.staff);
  }
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED","false");
  auth.current.mockResolvedValue({ response: null });
  expect((await GET()).status).toBe(404);
  expect(read).not.toHaveBeenCalled();
});

it("serves a private, read-only aggregate to eligible staff", async () => {
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true"); vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
  auth.current.mockResolvedValue({ response:null });
  const data={sites:[{host:"jobs.example.com",tickets:1,fromApply:1,fromPosting:0}],eligibleTickets:1,unknownTickets:0,siteCount:1};
  read.mockResolvedValue(data);
  const response=await GET();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store, private");
  expect(await response.json()).toEqual(data);
});
