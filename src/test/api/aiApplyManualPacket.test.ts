import { afterEach,beforeEach,expect,it,vi } from "vitest";
import { GET,POST } from "@/app/api/ai-apply-queue/[id]/manual-packet/route";

const mocks=vi.hoisted(()=>({auth:vi.fn(),read:vi.fn(),change:vi.fn()}));
vi.mock("@/lib/auth",()=>({
  requireCurrentUser:mocks.auth,hasRole:()=>false,APPLICATION_WORKER_ROLES:["application_engineer"],DESTRUCTIVE_MANAGER_ROLES:["admin"],
}));
vi.mock("@/server/services/aiApplyManualPacket",()=>({
  packetActions:["take_over","candidate_action","proof_pending","release"],readManualPacket:mocks.read,changeManualPacket:mocks.change,
}));
const origin="https://talentos.example.test";
const ticket={params:{id:"10000000-0000-4000-8000-000000000001"}};
const url=origin+"/api/ai-apply-queue/"+ticket.params.id+"/manual-packet";
const change={action:"take_over",revision:"a".repeat(64)};
const post=(body:object,source=origin)=>POST(new Request(url,{method:"POST",headers:{Origin:source,"Content-Type":"application/json"},
  body:JSON.stringify(body)}),ticket);

beforeEach(()=>{
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
  vi.stubEnv("TALENTOS_BASE_URL",origin);
  mocks.auth.mockResolvedValue({response:null,context:{user:{id:"ae"},profile:{role:"application_engineer"}}});
  mocks.read.mockResolvedValue({state:"available"});
  mocks.change.mockResolvedValue({state:"manual"});
});
afterEach(()=>{vi.clearAllMocks();vi.unstubAllEnvs();});
it("denies signed-out reads and never accepts a caller-supplied owner or version override",async()=>{
  mocks.auth.mockResolvedValueOnce({response:new Response(null,{status:401})});
  expect((await GET(new Request(url),ticket)).status).toBe(401);
  expect(mocks.read).not.toHaveBeenCalled();
  expect((await post(change,"https://outside.example.test")).status).toBe(403);
  expect((await post({...change,owner:"other"})).status).toBe(400);
  expect((await post({...change,revision:"a".repeat(33*1024)})).status).toBe(413);
  expect((await post({...change,action:"submit"})).status).toBe(400);
  expect((await post({action:"take_over"})).status).toBe(400);
  expect(mocks.change).not.toHaveBeenCalled();
});
it("reads privately and takes the operator from the current session",async()=>{
  const read=await GET(new Request(url),ticket);
  expect(read.headers.get("cache-control")).toContain("no-store");
  expect(await read.json()).toEqual({state:"available"});
  expect(mocks.read).toHaveBeenCalledWith(ticket.params.id,{id:"ae",manager:false});
  expect((await post(change)).status).toBe(200);
  expect(mocks.change).toHaveBeenCalledWith(ticket.params.id,{id:"ae",manager:false},"take_over",change.revision);
});
