import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/ai-apply-queue/runs/[runId]/route";
import { POST } from "@/app/api/ai-apply-queue/runs/[runId]/handoff/route";

const current = vi.hoisted(() => vi.fn());
const read = vi.hoisted(() => vi.fn());
const complete = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ APPLICATION_WORKER_ROLES:["admin","manager","application_engineer"], requireCurrentUser:current }));
vi.mock("@/server/repositories/aiApplyRun", () => ({ getAiApplyRun:read }));
vi.mock("@/server/services/aiApplyStaffRecovery", () => ({ completeAiApplyHandoff:complete }));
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

it('accepts only a recognized same-origin staff action against one immutable activity', async () => {
  const origin = 'http://localhost';
  const post = (body: object, source = origin, runId = run) => POST(new Request(origin + '/api/ai-apply-queue/runs/' + runId + '/handoff',{
    method:'POST',headers:{Origin:source,'Content-Type':'application/json'},body:JSON.stringify(body),
  }),{params:{runId}});
  current.mockResolvedValueOnce({response:new Response(null,{status:403})});
  expect((await post({action:'sign_in_completed'})).status).toBe(403);
  current.mockResolvedValue({context:{user:{id:'staff'}},response:null});
  expect((await post({action:'take_over'},'https://outside.invalid')).status).toBe(403);
  expect((await post({action:'retry'})).status).toBe(400);
  expect((await post({action:'take_over',candidateId:'another'})).status).toBe(400);
  expect((await post({action:'take_over'},origin,'bad')).status).toBe(400);
  expect(complete).not.toHaveBeenCalled();
  complete.mockResolvedValue({status:'queued',requestId:'new-run'});
  const result = await post({action:'prerequisite_completed'});
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({status:'queued',requestId:'new-run'});
  expect(complete).toHaveBeenCalledWith(run,'staff','prerequisite_completed');
});
