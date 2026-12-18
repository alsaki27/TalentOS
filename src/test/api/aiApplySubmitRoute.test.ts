import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ staff: ["admin", "manager", "application_engineer"], current: vi.fn(), route: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireCurrentUser: mocks.current, APPLICATION_WORKER_ROLES: mocks.staff }));
vi.mock("@/server/services/aiApplyRoutingService", () => ({ routeAiApplyTicket: mocks.route, listAiApplyCandidateWorkers: vi.fn() }));

import { POST } from "@/app/api/ai-apply-queue/route";

const origin = "https://talentos.example.test";
const applicationId = "d1376da8-058f-4959-be97-188a3be7c124";
const actor = "79989f68-3b29-478f-b272-2a0a75fdd5ce";
const key = "demo-001";
function request(fields: object, source = origin) {
  return new Request(origin + "/api/ai-apply-queue", { method:"POST",
    headers:{ "Content-Type":"application/json", Origin:source, "Idempotency-Key":key }, body:JSON.stringify({ applicationId, ...fields }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("TALENTOS_BASE_URL", origin);
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
  mocks.current.mockResolvedValue({ context:{ user:{id:actor} }, response:null });
});
afterEach(() => vi.unstubAllEnvs());

it("binds a staff click to native LinkedIn submission and requests only queue acceptance", async () => {
  const result = { requestId:"request-1",reason:null,status:"queued" };
  mocks.route.mockResolvedValue(result);
  const reply = await POST(request({ intent:"submit_linkedin" }));
  expect(reply.status).toBe(200);
  expect(await reply.json()).toEqual(result);
  expect(mocks.current).toHaveBeenCalledWith(mocks.staff);
  expect(mocks.route).toHaveBeenCalledWith(applicationId,actor,key,null,false,true);
});

it("reports an unavailable submission route without sending another preparation request", async () => {
  const reason = "linkedin_browser_submission_unavailable";
  mocks.route.mockResolvedValue({ requestId:null,reason,status:"routing_blocked" });
  const reply = await POST(request({ workerId:"pc-1",intent:"submit_linkedin" }));
  expect(reply.status).toBe(409);
  expect((await reply.json()).reason).toBe(reason);
  expect(mocks.route).toHaveBeenCalledTimes(1);
  expect(mocks.route).toHaveBeenCalledWith(applicationId,actor,key,"pc-1",false,true);
});

it("accepts an explicit per-ticket staff handoff outside the automatic pilot", async () => {
  const result = { requestId:"request-1",reason:null,status:"queued" };
  mocks.route.mockResolvedValue(result);
  const reply = await POST(request({ manualSelection:true }));
  expect(reply.status).toBe(200);
  expect(mocks.route).toHaveBeenCalledWith(applicationId,actor,key,null,false,false,
    undefined,undefined,"ae",undefined,{manualSelection:true});
});

it("limits reprinting to a manager's explicit preparation of one ticket", async () => {
  const fields = {manualSelection:true, reprint:true};
  mocks.current.mockResolvedValue({context:{user:{id:actor},profile:{role:"application_engineer"}},response:null});
  expect((await POST(request(fields))).status).toBe(403);
  mocks.current.mockResolvedValue({context:{user:{id:actor},profile:{role:"manager"}},response:null});
  for (const invalid of [{reprint:true}, {...fields, reprint:"true"}, {...fields, intent:"submit_linkedin"}, {...fields, ids:[]}]) {
    expect((await POST(request(invalid))).status).toBe(400);
  }
  expect(mocks.route).not.toHaveBeenCalled();
  mocks.route.mockResolvedValue({requestId:"req",reason:null,status:"queued"});
  expect((await POST(request(fields))).status).toBe(200);
  expect(mocks.route).toHaveBeenCalledWith(applicationId,actor,key,null,false,false,
    undefined,undefined,"ae",undefined,fields);
});

it("does not allow a manual preparation override to be combined with submission intent", async () => {
  expect((await POST(request({ manualSelection:true, intent:"submit_linkedin" }))).status).toBe(400);
  expect(mocks.route).not.toHaveBeenCalled();
});

it("preserves existing employer handoffs and rejects unknown intent, foreign requests and nonstaff", async () => {
  mocks.route.mockResolvedValue({ requestId:"request-1",reason:null,status:"queued" });
  expect((await POST(request({}))).status).toBe(200);
  expect(mocks.route).toHaveBeenCalledWith(applicationId,actor,key,null,false,false);
  expect((await POST(request({intent:"force"}))).status).toBe(400);
  expect((await POST(request({intent:"submit_linkedin"},"https://other.example.test"))).status).toBe(403);
  mocks.current.mockResolvedValue({response:new Response(null,{status:403})});
  expect((await POST(request({intent:"submit_linkedin"}))).status).toBe(403);
  expect(mocks.route).toHaveBeenCalledTimes(1);
});
