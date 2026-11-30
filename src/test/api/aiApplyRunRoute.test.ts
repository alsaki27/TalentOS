import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/ai-apply-queue/runs/[runId]/route";

const current = vi.hoisted(() => vi.fn());
const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ APPLICATION_WORKER_ROLES:["admin","manager","application_engineer"], requireCurrentUser:current }));
vi.mock("@/server/repositories/aiApplyRun", () => ({ getAiApplyRun:read }));
const run = "c2a53481-f2d3-4a64-84f5-f6cf05aa99f0";
const get = (runId=run) => GET(new Request("http://localhost/api/ai-apply-queue/runs/"+runId),{params:{runId}});
beforeEach(() => {
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true"); vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
  current.mockResolvedValue({response:null});
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it("gates exact run access by staff role, queue state and a valid identifier", async () => {
  current.mockResolvedValueOnce({response:new Response(null,{status:403})});
  expect((await get()).status).toBe(403);
  expect(current).toHaveBeenCalledWith(["admin","manager","application_engineer"]);
  expect((await get("bad")).status).toBe(400);
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED","false");
  expect((await get()).status).toBe(404);
  expect(read).not.toHaveBeenCalled();
});

it("returns the exact activity privately and does not substitute another ticket for a deleted run", async () => {
  read.mockResolvedValueOnce(null);
  expect((await get()).status).toBe(404);
  const ticket={id:"ticket",current:false,ai_apply:{reason:"missing_required_answers"}};
  read.mockResolvedValueOnce(ticket);
  const response=await get();
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toEqual(ticket);
  expect(read).toHaveBeenLastCalledWith(run);
});
