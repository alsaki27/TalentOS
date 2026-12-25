import { expect, it } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";

const job = "10000000-0000-4000-8000-000000000001";
const machinePaths = ["portal-profiles/inspect", "portal-profiles/cases", "review-inventory", `jobs/${job}/navigator`, `jobs/${job}/stuck-step`, `jobs/${job}/review-draft-loss`, `jobs/${job}/review-submitted`];
const check = (path: string, method: string) => middleware(
  new NextRequest("https://talent.skarion.com/api/browser-worker/v3/" + path, { method }),
);

it.each(["reserve","authorize","outcome"])("admits visual recovery %s only with both credentials and a canonical job POST",async action=>{
  const keys={authorization:"Bearer tbwq_"+"c".repeat(64),"x-browser-worker-lease":"tblq_"+"b".repeat(64)};
  const send=(op:string,method="POST",headers:HeadersInit=keys)=>middleware(new NextRequest(
    "https://talent.skarion.com/api/browser-worker/v3/jobs/"+job+"/visual-recovery/"+op,{method,headers}));
  expect((await send(action)).headers.get("x-middleware-next")).toBe("1");
  for (const field of Object.keys(keys)) expect((await send(action,"POST",{...keys,[field]:""})).status).toBe(401);
  expect((await send(action,"GET")).status).toBe(401);
  expect((await send(action+"/extra")).status).toBe(401);
  expect((await send("submit")).status).toBe(401);
});

it("admits only an authenticated job POST for text-only Freefall Shadow",async()=>{
  const keys={authorization:"Bearer tbwq_"+"a".repeat(64),"x-browser-worker-lease":"tblq_"+"b".repeat(64)};
  const send=(path:string,method="POST",headers:HeadersInit=keys)=>middleware(new NextRequest(
    "https://talent.skarion.com/api/browser-worker/v3/jobs/"+path,{method,headers}));
  const valid=job+"/freefall-shadow";
  expect((await send(valid)).headers.get("x-middleware-next")).toBe("1");
  for(const field of Object.keys(keys))expect((await send(valid,"POST",{...keys,[field]:""})).status).toBe(401);
  expect((await send(valid,"GET")).status).toBe(401);
  expect((await send(valid+"/authorize")).status).toBe(401);
  expect((await send("other/freefall-shadow")).status).toBe(401);
});

it.each(machinePaths)("passes only the worker POST for %s to the lease-authenticated handler", async path => {
  const post = await check(path, "POST");
  expect(post.headers.get("x-middleware-next")).toBe("1");
  for (const method of ["GET", "PUT", "DELETE"]) expect((await check(path, method)).status).toBe(401);
  expect((await check(path + "/other", "POST")).status).toBe(401);
});

it("keeps staff portal settings and non-job routes behind staff authentication", async () => {
  for (const path of ["portal-profiles", "portal-profiles/approve", "jobs/not-a-job/navigator"])
    expect((await check(path, "POST")).status).toBe(401);
});

it("routes scoped authorization GETs only with a worker token and lease",async()=>{
  const keys={authorization:"Bearer tbwq_"+"a".repeat(64),"x-browser-worker-lease":"tblq_"+"b".repeat(64)};
  const request=(path:string,method="GET",patch:Record<string,string>={})=>middleware(
    new NextRequest("https://talent.skarion.com/api/browser-worker/v3/jobs/"+path+"?operation=prepare",
      {method,headers:{...keys,...patch}}));
  const valid=job+"/portal-access";
  expect((await request(valid)).headers.get("x-middleware-next")).toBe("1");
  for(const field of Object.keys(keys))expect((await request(valid,"GET",{[field]:""})).status).toBe(401);
  for(const path of ["bad/portal-access",valid+"/extra",job+"/other"])expect((await request(path)).status).toBe(401);
  for(const method of ["POST","PUT","DELETE"])expect((await request(valid,method)).status).toBe(401);
});

it("routes reviewed account requests only to the matching worker and lease handlers", async () => {
  const headers = { authorization: "Bearer tbwq_" + "a".repeat(64), "x-browser-worker-lease": "tblq_" + "b".repeat(64),
    "x-talentos-account-route": "reviewed-v1" };
  const call = (action: string, method: string, patch: Record<string,string> = {}, id = job) =>
    middleware(new NextRequest("https://talent.skarion.com/api/browser-worker/v3/jobs/" + id + "/" + action,
      { method, headers: { ...headers, ...patch } }));
  for (const [action,method] of [["credential","GET"],["credential","POST"],["credential-outcome","POST"]]) {
    expect((await call(action,method)).headers.get("x-middleware-next")).toBe("1");
    for (const header of Object.keys(headers))
      expect((await call(action,method,{[header]:""})).status).toBe(401);
    expect((await call(action,method,{},"wrong")).status).toBe(401);
    expect((await call(action+"/extra",method)).status).toBe(401);
  }
  for (const [action,method] of [["credential","PUT"],["credential","DELETE"],["credential-outcome","GET"],
    ["account-recovery","POST"],["account-context","GET"]])
    expect((await call(action,method)).status).toBe(401);
});

it("routes every account call a sign-up makes, only with both worker tokens", async () => {
  const keys = { authorization: "Bearer tbwq_" + "a".repeat(64), "x-browser-worker-lease": "tblq_" + "b".repeat(64) };
  const recovery = "account-recovery/20000000-0000-4000-8000-000000000002";
  const calls = [["credential","GET"],["credential","POST"],["credential-outcome","POST"],["account-context","GET"],
    ["account-recovery","POST"],[recovery+"/requested","POST"],[recovery+"/link","GET"],
    [recovery+"/password","POST"],[recovery+"/outcome","POST"]];
  const call = (action: string, method: string, patch: Record<string,string> = {}, id = job) =>
    middleware(new NextRequest("https://talent.skarion.com/api/browser-worker/v3/jobs/" + id + "/" + action +
      (action === "credential" ? "?portalOrigin=https%3A%2F%2Fexample.wd1.myworkdayjobs.com" : ""),
      { method, headers: { ...keys, ...patch } }));
  for (const [action, method] of calls) {
    expect((await call(action, method)).headers.get("x-middleware-next"), action).toBe("1");
    for (const header of Object.keys(keys)) expect((await call(action, method, { [header]: "" })).status).toBe(401);
    expect((await call(action, method, {}, "wrong")).status).toBe(401);
    expect((await call(action + "/extra", method)).status).toBe(401);
    expect((await call(action, "DELETE")).status).toBe(401);
  }
  for (const [action, method] of [["credential-outcome","GET"],["account-context","POST"],["account-recovery","GET"],
    [recovery+"/link","POST"],[recovery+"/other","POST"],["account-recovery/wrong/link","GET"]])
    expect((await call(action, method)).status).toBe(401);
});
