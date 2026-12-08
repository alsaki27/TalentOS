import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/ai-apply-queue/runs/[runId]/confirm-submission/route";

const mocks = vi.hoisted(() => ({current:vi.fn(),confirm:vi.fn()}));
vi.mock("@/lib/auth", () => ({APPLICATION_WORKER_ROLES:["admin","manager","ae"],requireCurrentUser:mocks.current}));
vi.mock("@/server/services/browserWorkerSubmissionService", () => ({confirmStaffVerifiedWorkerSubmission:mocks.confirm}));
const runId = "77777777-7777-4777-8777-777777777777";
const staffId = "88888888-8888-4888-8888-888888888888";
const proof = {attemptId:"11111111-1111-4111-8111-111111111111",proofId:"22222222-2222-4222-8222-222222222222",
  submittedAt:null,confirmWorkerSubmission:true};
const origin = "https://talentos.example.test";
function request(from?:string) {
  return new Request(origin+"/api/ai-apply-queue/runs/"+runId+"/confirm-submission",{
    method:"POST",headers:{"content-type":"application/json",...(from && {origin:from})},body:JSON.stringify(proof)});
}
describe("staff confirmation of an existing worker submission",() => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true"); vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true");
    vi.stubEnv("TALENTOS_BASE_URL",origin);
    mocks.current.mockResolvedValue({context:{user:{id:staffId}},response:null});
    mocks.confirm.mockResolvedValue({status:"submitted",duplicate:false});
  });
  afterEach(() => vi.unstubAllEnvs());
  it("requires a staff session, first-party origin, enabled queue and valid run", async () => {
    const params={runId};
    mocks.current.mockResolvedValueOnce({response:new Response(null,{status:403})});
    expect((await POST(request(origin),{params})).status).toBe(403);
    expect((await POST(request(),{params})).status).toBe(403);
    expect((await POST(request("https://another.example.test"),{params})).status).toBe(403);
    expect((await POST(request(origin),{params:{runId:"abc"}})).status).toBe(400);
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED","false");
    expect((await POST(request(origin),{params})).status).toBe(404);
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
  it("uses the signed-in verifier and the exact run", async () => {
    const response = await POST(request(origin),{params:{runId}});
    expect(response.status).toBe(200);
    expect(mocks.confirm).toHaveBeenCalledWith(runId,proof,staffId);
    expect(response.headers.get("cache-control")).toBe("no-store, private");
  });
});
