import { beforeEach,expect,it,vi } from "vitest";
import { GET } from "@/app/api/admin/portal-coverage/cases/[id]/retries/route";

const mock=vi.hoisted(()=>({auth:vi.fn(),preview:vi.fn()}));
vi.mock("@/lib/auth",()=>({requireCurrentUser:mock.auth}));
vi.mock("@/server/services/visualCasePreview",()=>({previewVisualCase:mock.preview}));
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
