import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach,beforeEach,expect,it,vi } from "vitest";
import { GET,POST } from "@/app/api/automation/visual-recovery/controls/route";
import { VisualControls } from "@/app/automation/VisualControlsPanel";

const mocks=vi.hoisted(()=>({auth:vi.fn(),manage:vi.fn(),read:vi.fn()}));
vi.mock("@/lib/auth",()=>({requireCurrentUser:mocks.auth}));
vi.mock("@/server/services/visualControls",()=>({manageVisual:mocks.manage}));
vi.mock("@/server/services/visualControlStatus",()=>({visualControlStatus:mocks.read}));
const id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const url="http://localhost/api/automation/visual-recovery/controls";
const get=(query="")=>GET(new Request(url+query));
const stop={action:"stop",scope:"all",target:"global"};
const send=(origin="http://localhost",body=JSON.stringify(stop))=>POST(new Request(url,{
  method:"POST",headers:{origin,"content-type":"application/json"},body
}));
beforeEach(()=>{
  vi.resetAllMocks();
  vi.stubEnv("AI_APPLY_VISUAL_CONTROLS_V1","true");
  mocks.auth.mockResolvedValue({context:{user:{id}},response:null});
});
afterEach(()=>vi.unstubAllEnvs());

it("protects both verbs and does not read optional tables when disabled",async()=>{
  vi.stubEnv("AI_APPLY_VISUAL_CONTROLS_V1","false");
  expect((await get()).status).toBe(404);
  expect((await send()).status).toBe(404);
  vi.stubEnv("AI_APPLY_VISUAL_CONTROLS_V1","true");
  mocks.auth.mockResolvedValue({response:new Response(null,{status:403})});
  expect((await get()).status).toBe(403);
  expect((await send()).status).toBe(403);
  expect(mocks.auth).toHaveBeenCalledWith(["admin","manager"]);
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.manage).not.toHaveBeenCalled();
});
it("bounds input, rejects cross-origin controls and never trusts a supplied staff identity",async()=>{
  expect((await send("https://other.invalid")).status).toBe(403);
  expect((await send(undefined,"not json")).status).toBe(400);
  expect((await send(undefined,"x".repeat(17000))).status).toBe(413);
  for(const query of ["?after=bad","?after="+id+"&after="+id,"?scope=all"])expect((await get(query)).status).toBe(400);
  expect(mocks.manage).not.toHaveBeenCalled();
  mocks.manage.mockResolvedValue({id,revoked:3});
  const res=await send();
  expect(await res.json()).toEqual({id,revoked:3});
  expect(mocks.manage).toHaveBeenCalledWith(id,stop);
  expect(res.headers.get("cache-control")).toContain("no-store");
});
it("keeps emergency stops usable if reporting fails and never returns raw errors",async()=>{
  mocks.read.mockRejectedValueOnce(Error("secret")).mockResolvedValue({next:null});
  const failure=await get();
  expect(failure.status).toBe(503);
  expect(await failure.text()).not.toContain("secret");
  mocks.manage.mockResolvedValue({id,revoked:1});
  expect((await send()).ok).toBe(true);
  const status=await get("?after="+id);
  expect(status.headers.get("cache-control")).toContain("private");
  expect(mocks.read).toHaveBeenLastCalledWith(id);
});
it("offers scoped stops and lower limits, reserves clearance for admins and never permits activation",()=>{
  const view={asOf:"2026-12-21T12:00:00Z",ceiling:"inspect",paused:false,next:null,
    stops:[{id,scope:"model",target:"synthetic-v1",createdAt:"2026-12-21T11:30:00Z"}],
    portals:[{portal:"workday",used:5,cap:10}],
    policies:[{id,version:2,profile:id,portal:"workday",origin:"https://acme.myworkdayjobs.com",worker:"Lab A",
      compatible:false,lastSeen:null,playbook:3,model:"synthetic-v1",handler:"workday_menu_v1",mode:"recover",cap:10,
      revoked:false,approvalCurrent:false,expiresAt:"2026-12-22T12:00:00Z",calls:3,aborted:1,noProgress:1,completed:2,verified:0,
      costMicros:0,pending:1,holds:1,source:"synthetic_sandbox"}]};
  const render=(admin=false)=>renderToStaticMarkup(createElement(VisualControls,{view,admin,busy:false,send:()=>{}}));
  for(const part of ["Stop all recovery","Lab A","Stop this policy","Stop handler","Stop model","Stop profile",
    "Stop portal","Lower limit","50%","1 on hold","synthetic-v1","Not compatible","Approval unavailable","playbook v3","0 verified"])
    expect(render()).toContain(part);
  expect(render()).not.toMatch(/Clear stop|Enable recovery|Restart|Resume jobs/);
  expect(render(true)).toContain("Clear stop");
  expect(renderToStaticMarkup(createElement(VisualControls,{view:null,admin:false,busy:false,send:()=>{}}))).toContain("Stop all recovery");
});
