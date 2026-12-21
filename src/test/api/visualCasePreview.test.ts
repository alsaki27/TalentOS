import { beforeEach,expect,it,vi } from "vitest";
import { GET,POST } from "@/app/api/admin/portal-coverage/cases/[id]/retries/route";

const mock=vi.hoisted(()=>({auth:vi.fn(),preview:vi.fn(),release:vi.fn(),enabled:vi.fn()}));
vi.mock("@/lib/auth",()=>({requireCurrentUser:mock.auth}));
vi.mock("@/server/services/visualCasePreview",()=>({previewVisualCase:mock.preview}));
vi.mock("@/server/services/aiApplyRoutingService",()=>({releaseVisualCase:mock.release}));
vi.mock("@/server/services/portalPermission",async original=>({
  ...await original<typeof import("@/server/services/portalPermission")>(),caseReleaseEnabled:mock.enabled,
}));
const id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const after="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const owner="cccccccc-cccc-4ccc-8ccc-cccccccccccc";
function read(query="",caseId=id){
  return GET(new Request("http://localhost/cases/"+caseId+"/retries"+query),{params:{id:caseId}});
}
beforeEach(()=>{
  vi.resetAllMocks();
  mock.auth.mockResolvedValue({context:{user:{id:owner}},response:null});
});

it("requires a manager, exact case and one optional validated cursor before loading a preview",async()=>{
  mock.auth.mockResolvedValueOnce({response:new Response(null,{status:403})});
  expect((await read()).status).toBe(403);
  expect(mock.auth).toHaveBeenCalledWith(["admin","manager"]);
  expect((await read("","bad")).status).toBe(400);
  for(const query of ["?after=", "?after=bad", "?limit=200","?release=true","?after="+after+"&after="+after]){
    expect((await read(query)).status).toBe(400);
  }
  expect(mock.preview).not.toHaveBeenCalled();
});

it("rejects cross-origin writes, forged scopes, missing evidence and disabled releases",async()=>{
  const payload={applicationId:after,revision:"a".repeat(64)};
  const send=(body:unknown,origin="http://localhost")=>POST(new Request("http://localhost/cases/"+id+"/retries",{
    method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)}),{params:{id}});
  mock.auth.mockResolvedValueOnce({response:new Response(null,{status:403})});
  expect((await send(payload)).status).toBe(403);
  expect((await send(payload,"https://not-talent.example")).status).toBe(403);
  expect((await send(payload)).status).toBe(404);
  mock.enabled.mockReturnValue(true);
  for(const body of [null,{},[],{...payload,actor:owner},{...payload,force:true},{...payload,applicationId:"other"},
    {...payload,revision:"old"}])expect((await send(body)).status).toBe(400);
  expect(mock.release).not.toHaveBeenCalled();
  mock.release.mockResolvedValueOnce({status:"queued",requestId:id});
  const response=await send(payload);
  expect(response.status).toBe(201);
  expect(mock.release).toHaveBeenCalledWith(id,after,owner,payload.revision);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  mock.release.mockRejectedValueOnce(new Error("unexpected private failure"));
  const error=await send(payload);
  expect(error.status).toBe(503);
  expect(await error.text()).not.toContain("private failure");
});

it("binds a private preview to the viewer and hides infrastructure errors",async()=>{
  mock.preview.mockResolvedValueOnce({items:[],next:null});
  const result=await read("?after="+after);
  expect(await result.json()).toEqual({items:[],next:null});
  expect(mock.preview).toHaveBeenCalledWith(id,owner,after);
  expect(result.headers.get("Cache-Control")).toContain("no-store");
  mock.preview.mockRejectedValueOnce(new Error("connection secret"));
  const denied=await read();
  expect(denied.status).toBe(503);
  expect(await denied.text()).not.toContain("secret");
});
