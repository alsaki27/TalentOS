import { afterEach,expect,it,vi } from "vitest";

const mocks=vi.hoisted(()=>({queryOne:vi.fn(),query:vi.fn(),actor:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}));
vi.mock("@/server/db/neon",()=>mocks);
vi.mock("@/lib/auth",()=>({requireCurrentUser:async()=>({context:{user:{id:mocks.actor}},response:null})}));

import { POST } from "@/app/api/admin/portal-coverage/cases/[id]/capture/route";

const caseId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const observed={origin:"https://careers.formlabs.com",route_prefix:"/job/8456705/apply",fingerprint:"c".repeat(64),
  worker_version:"1.0.0",job_url:"https://careers.formlabs.com/job/8456705/apply/?gh_jid=8456705"};
const post=(body:unknown,origin="http://localhost",id=caseId)=>POST(new Request("http://localhost/api/admin/portal-coverage/cases/"+id+"/capture",{
  method:"POST",headers:{"Content-Type":"application/json",Origin:origin},body:JSON.stringify(body)}),{params:{id}});
afterEach(()=>{vi.clearAllMocks();vi.unstubAllEnvs();});

it("requires operator origin, explicit attended inspection and an active rollout",async()=>{
  vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","true");
  expect((await post({reviewed:true},"https://other.test")).status).toBe(403);
  for(const body of [{},{reviewed:false},{reviewed:"true"},{reviewed:true,fingerprint:observed.fingerprint}])
    expect((await post(body)).status).toBe(400);
  expect((await post({reviewed:true},"http://localhost","bad")).status).toBe(400);
  vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","false");
  expect((await post({reviewed:true})).status).toBe(409);
  expect(mocks.queryOne).not.toHaveBeenCalled();
});

it("copies only the recorded compound fingerprint into a pending idempotent capture",async()=>{
  vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","true");
  const capture={id:"dddddddd-dddd-4ddd-8ddd-dddddddddddd",status:"pending",duplicate:false};
  mocks.queryOne.mockResolvedValueOnce(observed).mockResolvedValueOnce(capture);
  const response=await post({reviewed:true});
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({capture});
  const [sql,params]=mocks.queryOne.mock.calls[1];
  expect(params).toEqual([caseId,"attended-embedded-"+caseId,mocks.actor,observed.origin,observed.route_prefix,
    observed.fingerprint,observed.worker_version,observed.job_url]);
  expect(sql).toContain("q.status='needs_human'");
  expect(sql).toContain("q.result->>'reason'='portal_discovery_only'");
  expect(sql).toContain("ON CONFLICT(capture_key) DO NOTHING");
  expect(sql).not.toContain("status='approved'");
  mocks.queryOne.mockResolvedValueOnce(observed).mockResolvedValueOnce({...capture,duplicate:true});
  expect((await post({reviewed:true})).status).toBe(200);
});

it("rejects missing worker evidence, an altered posting, a different scope and a concurrent case change",async()=>{
  vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","true");
  for(const row of [null,{...observed,worker_version:null},{...observed,fingerprint:"bad"},
    {...observed,job_url:observed.job_url.replace("gh_jid=8456705","gh_jid=9999999")},
    {...observed,origin:"https://other.test"},{...observed,route_prefix:"/job/~/apply"}]){
    mocks.queryOne.mockResolvedValueOnce(row);
    expect((await post({reviewed:true})).status).toBe(409);
  }
  mocks.queryOne.mockResolvedValueOnce(observed).mockResolvedValueOnce(null);
  expect((await post({reviewed:true})).status).toBe(409);
});
