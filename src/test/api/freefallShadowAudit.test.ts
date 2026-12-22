import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/ai-apply-queue/runs/[runId]/freefall-shadow/route";

const mocks=vi.hoisted(()=>({authorize:vi.fn(),read:vi.fn()}));
vi.mock("@/lib/auth",()=>({MASTER_DATA_MANAGER_ROLES:["admin","manager"],requireCurrentUser:mocks.authorize}));
vi.mock("@/server/services/freefallShadowService",()=>({readFreefallShadowAudit:mocks.read}));

const runId="10000000-0000-4000-8000-000000000001";
const request=(search="")=>GET(new Request("http://127.0.0.1/ai-apply-queue/runs/"+runId+"/freefall-shadow"+search),{params:{runId}});

beforeEach(()=>{
  vi.clearAllMocks();vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
  mocks.authorize.mockResolvedValue({context:{profile:{role:"manager"}}});
  mocks.read.mockResolvedValue({available:true,observations:[{attempt:1,model:"freefall-local-text-v1",handler:"greenhouse_school_v1",
    portal:"greenhouse",state:"recorded",observation:"menu_stale",decision:"unknown",elapsedMs:120}]});
});
afterEach(()=>vi.unstubAllEnvs());

it("reads only the requested audit after manager authentication",async()=>{
  const response=await request();expect(response.status).toBe(200);
  expect(mocks.authorize).toHaveBeenCalledWith(["admin","manager"]);
  expect(mocks.read).toHaveBeenCalledWith(runId);
  expect((await response.json()).observations[0]).toMatchObject({decision:"unknown",elapsedMs:120});
  expect(response.headers.get("Cache-Control")).toContain("no-store");
});

it("denies an unauthorized session without reading the audit",async()=>{
  mocks.authorize.mockResolvedValueOnce({response:new Response(null,{status:403})});
  expect((await request()).status).toBe(403);expect(mocks.read).not.toHaveBeenCalled();
});

it("rejects additional filters and returns only a generic internal error",async()=>{
  expect((await request("?all=true")).status).toBe(400);expect(mocks.read).not.toHaveBeenCalled();
  mocks.read.mockRejectedValueOnce(new Error("sensitive database details"));
  const response=await request();expect(response.status).toBe(500);
  expect(await response.text()).not.toContain("sensitive database details");
});
