import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocked = vi.hoisted(()=>({requireUser:vi.fn(),read:vi.fn(),options:vi.fn(),save:vi.fn(),notify:vi.fn()}));
vi.mock("@/server/services/aiApplyStaffNotifications",()=>({deliverAiApplyStaffNotices:mocked.notify}));
vi.mock("@/lib/auth",()=>({MASTER_DATA_MANAGER_ROLES:["admin","manager"],requireCurrentUser:mocked.requireUser}));
vi.mock("@/server/services/candidateApplicationTeam",async(load)=>{
  const actual = await load<typeof import("@/server/services/candidateApplicationTeam")>();
  return {...actual,readCandidateApplicationTeam:mocked.read,listApplicationTeamOptions:mocked.options,saveCandidateApplicationTeam:mocked.save};
});
import { GET, PUT } from "@/app/api/candidates/[id]/application-team/route";
const id = "77777777-7777-4777-8777-777777777777", mgr = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const url = "https://talentos.test/api/candidates/"+id+"/application-team", route={params:{id}};
const staff = {user:{id:mgr}};
const change = {managerId:mgr,grunterIds:[],version:""};
function put(body:unknown,origin="https://talentos.test") {
  return PUT(new Request(url,{method:"PUT",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)}),route);
}
describe("candidate team permissions",()=>{
  beforeEach(()=>{vi.resetAllMocks();vi.stubEnv("TALENTOS_BASE_URL","https://talentos.test");mocked.requireUser.mockResolvedValue({context:staff,response:null});});
  afterEach(()=>vi.unstubAllEnvs());
  it("uses the configured site origin behind a reverse proxy",async()=>{
    mocked.save.mockResolvedValue("saved");
    const request = new Request("http://127.0.0.1:3000/api/candidates/"+id+"/application-team", {
      method:"PUT", headers:{Origin:"https://talentos.test","Content-Type":"application/json"}, body:JSON.stringify(change),
    });
    expect((await PUT(request,route)).status).toBe(200);
  });
  it("allows ordinary staff to read assignments, and restricts assignment choices and updates to managers",async()=>{
    mocked.requireUser.mockImplementation(async(roles:string[]|undefined)=>roles
      ? {response:new Response(null,{status:403})} : {context:staff,response:null});
    mocked.read.mockResolvedValue({members:[],version:""});
    expect((await GET(new Request(url),route)).status).toBe(200);
    expect((await GET(new Request(url+"?options=1"),route)).status).toBe(403);
    expect((await put(change)).status).toBe(403);
    expect(mocked.requireUser).toHaveBeenCalledWith(["admin","manager"]);
    expect(mocked.options).not.toHaveBeenCalled();
    expect(mocked.save).not.toHaveBeenCalled();
  });
  it("rejects invalid memberships and cross-origin writes before saving",async()=>{
    expect((await put({...change,grunterIds:[mgr]})).status).toBe(400);
    expect((await put({...change,grunterIds:["bad"]})).status).toBe(400);
    expect((await put(change,"https://other.test")).status).toBe(403);
    expect(mocked.save).not.toHaveBeenCalled();
  });
  it("reports a pending database upgrade without sending assignment notifications", async()=>{
    mocked.save.mockRejectedValueOnce(Object.assign(new Error("function replace_candidate_application_team does not exist"),{code:"42883"}));
    const response = await put({...change,secondaryManagerId:id});
    expect(response.status).toBe(503);
    expect(mocked.notify).not.toHaveBeenCalled();
  });
  it("saves both slots and rejects duplicate or malformed IDs",async()=>{
    const pair = { primaryManagerId: mgr, secondaryManagerId: id, grunterIds: [], version: "" };
    expect((await put({...pair,secondaryManagerId:mgr.toUpperCase()})).status).toBe(400);
    expect((await put({...pair,secondaryManagerId:"invalid"})).status).toBe(400);
    expect((await put({...pair,grunterIds:[id]})).status).toBe(400);
    expect(mocked.save).not.toHaveBeenCalled();
    mocked.save.mockResolvedValueOnce("saved");
    expect((await put(pair)).status).toBe(200);
    expect(mocked.save).toHaveBeenCalledWith(id,{manager:mgr,secondaryManager:id,grunters:[],version:""},mgr);
    expect(mocked.notify).toHaveBeenCalledTimes(1);
  });
  it("uses the authenticated actor and distinguishes a concurrent edit",async()=>{
    mocked.save.mockResolvedValueOnce("conflict").mockResolvedValueOnce("saved");
    expect((await put(change)).status).toBe(409);
    expect((await put(change)).status).toBe(200);
    expect(mocked.save).toHaveBeenCalledWith(id,{manager:mgr,grunters:[],version:""},mgr);
    expect(mocked.notify.mock.calls).toEqual([[{candidates:[id]}]]);
  });
});
