import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
const mocks=vi.hoisted(()=>({enqueue:vi.fn(),continue:vi.fn(),arrival:vi.fn()}));
vi.mock("@/server/services/scheduledCandidateLoggingService",()=>({enqueueScheduledCandidateLogging:mocks.enqueue,enqueueArrivalMatching:mocks.arrival,continueScheduledCandidateLogging:mocks.continue}));
import {POST} from "@/app/api/cron/scheduled-candidate-logging/route";
import {scheduledLoggingDay} from "@/lib/scheduledLoggingSchedule";
function request(trigger="tick",authorized=true,requestId?:string) {
  return new NextRequest("https://talentos.test/api/cron/scheduled-candidate-logging",{method:"POST",headers:{
    "X-Scheduled-Logging-Trigger":trigger,...(authorized?{Authorization:"Bearer fixture-cron-secret"}:{}),
    ...(requestId?{"X-Scheduled-Logging-Request-Id":requestId}:{}),
  }});
}
describe("Cloudflare match-on-arrival + resumable tick",()=>{
  beforeEach(()=>{vi.resetAllMocks();vi.stubEnv("CRON_SECRET","fixture-cron-secret");
    vi.useFakeTimers();vi.setSystemTime(new Date("2026-11-03T23:00:00Z"));
    mocks.continue.mockResolvedValue({skipped:true});mocks.arrival.mockResolvedValue({skipped:true});mocks.enqueue.mockResolvedValue({runId:"daily",status:"running",phase:"queued"});});
  afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();});
  it("requires cron authentication before touching a run",async()=>{
    expect((await POST(request("tick",false))).status).toBe(401);expect(mocks.continue).not.toHaveBeenCalled();
  });
  it.each(["daily","tick"])("starts matching waiting jobs on a %s call at any hour, then works on it",async(trigger)=>{
    vi.setSystemTime(new Date("2026-11-04T11:17:00Z"));mocks.arrival.mockResolvedValue({runId:"new",status:"running"});
    await POST(request(trigger));
    expect(mocks.arrival).toHaveBeenCalledOnce();expect(mocks.continue).toHaveBeenCalledTimes(2);
  });
  it("does nothing further when no job is waiting",async()=>{
    mocks.arrival.mockResolvedValue({skipped:true});await POST(request());
    expect(mocks.continue).toHaveBeenCalledOnce();
  });
  it("does not create another batch while one is still processing",async()=>{
    mocks.continue.mockResolvedValue({runId:"existing",status:"running",phase:"queued"});
    const response=await POST(request());expect(await response.json()).toMatchObject({result:{runId:"existing"}});
    expect(mocks.arrival).not.toHaveBeenCalled();
  });
  it("does not execute an already completed batch key again",async()=>{
    mocks.arrival.mockResolvedValue({runId:"existing",status:"completed"});await POST(request());
    expect(mocks.continue).toHaveBeenCalledOnce();
  });
  it("accepts GitHub manual requests quickly with a stable retry idempotency key",async()=>{
    const response=await POST(request("manual",true,"github-12345"));
    expect(response.status).toBe(202);expect(mocks.continue).not.toHaveBeenCalled();
    expect(mocks.enqueue).toHaveBeenCalledWith({triggerType:"manual",runKey:"scheduled-candidate-logging:workflow-dispatch:github-12345"});
  });
  it("surfaces storage errors so monitoring can detect failed ticks",async()=>{
    mocks.continue.mockRejectedValue(new Error("Read fixture unavailable"));
    expect((await POST(request())).status).toBe(500);
  });
  it("handles month/year rollover and never uses the machine timezone",()=>{
    expect(scheduledLoggingDay(new Date("2026-12-31T23:00:00Z"))).toEqual({day:"2027-01-01",due:true});
    expect(scheduledLoggingDay(new Date("2026-11-03T22:59:59Z"))).toEqual({day:"2026-11-04",due:false});
  });
});
