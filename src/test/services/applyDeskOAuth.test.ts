import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { deskRequestAllowed } from "@/lib/applyDeskOrigin";
import { deskOAuth } from "@/server/services/applyDeskOAuth";
import { handleDeskMcp } from "@/server/services/applyDeskMcp";

// CI runs Node 24. Use its built-in SQLite engine with the D1 statement API.
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const db = new DatabaseSync(":memory:");
const actor = randomUUID();
const staff = vi.hoisted(()=>vi.fn());
vi.mock("@opennextjs/cloudflare",()=>({getCloudflareContext:()=>({env:{APPLY_DESK_GRANTS:{
  prepare:(sql:string)=>({bind:(...v:unknown[])=>({
    first:async()=>db.prepare(sql).get(...v),run:async()=>db.prepare(sql).run(...v),
  })}),
}}})}));
vi.mock("@/lib/auth",()=>({APPLICATION_WORKER_ROLES:["application_engineer"],requireCurrentUser:()=>staff()}));
vi.mock("@/server/db/neon",()=>({queryOne:async (_sql:string,args:string[])=>args[0]===actor?{user_id:actor}:null}));
vi.mock("@/server/services/applyDesk",()=>({deskEnabled:()=>process.env.AI_APPLY_DESK_ENABLED==="true",
  deskUuid:/^[0-9a-f-]{36}$/,deskInbox:vi.fn(),deskDetail:vi.fn(),deskCheckLink:vi.fn()}));
vi.mock("@/server/services/browserWorkerPrepareService",()=>({readPrepareJson:(r:Request)=>r.json()}));

const origin="https://desk.example.test", resource=origin+"/api/mcp/apply-desk";
const verifier="z".repeat(48);
const challenge=createHash("sha256").update(verifier).digest("base64url");
const send=(url:string,body:URLSearchParams|string,from=origin)=>new Request(url,{method:"POST",headers:{origin:from},body});
const rpc=(token:string,from:string)=>handleDeskMcp(new Request(resource,{method:"POST",headers:{
  "content-type":"application/json",origin:from,authorization:"Bearer "+token},
  body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"})}));

beforeEach(()=>{
  db.exec(readFileSync("sql/apply-desk-oauth.sql","utf8"));
  db.exec("DELETE FROM desk_grant");
  vi.stubEnv("APPLY_DESK_AUTH","staff");
  vi.stubEnv("APPLY_DESK_ORIGIN",origin);
  vi.stubEnv("AI_APPLY_DESK_ENABLED","true");
  staff.mockResolvedValue({context:{user:{id:actor}},response:null});
});
afterEach(()=>vi.unstubAllEnvs());

it("validates the external Worker URL before an internal OpenNext rewrite", async()=>{
  for(const route of ["/.well-known/oauth-authorization-server","/.well-known/oauth-protected-resource/api/mcp/apply-desk",
    "/api/mcp/apply-desk","/api/mcp/apply-desk/token","/ai-apply-queue/desk/connect","/api/ai-apply-queue/desk/id"]) {
    expect(deskRequestAllowed(origin+route,origin)).toBe(true);
    const upstream="https://skarion-talent-os.skarion-talentos.workers.dev";
    const production="https://talent.skarion.com";
    expect(deskRequestAllowed(upstream+route,production)).toBe(true);
    expect(deskRequestAllowed(upstream+route,origin)).toBe(false);
    expect(deskRequestAllowed(upstream+".invalid"+route,production)).toBe(false);
    expect(deskRequestAllowed("https://other.skarion-talentos.workers.dev"+route,production)).toBe(false);
    expect(deskRequestAllowed(origin+".invalid"+route,origin)).toBe(false);
    expect(deskRequestAllowed("http://desk.example.test"+route,origin)).toBe(false);
    expect(deskRequestAllowed(origin+route,undefined)).toBe(false);
  }
  expect(deskRequestAllowed("https://other.example.test/api/mcp",undefined)).toBe(true);
  const rewritten=new Request("http://localhost:3000/.well-known/oauth-authorization-server",
    {headers:{"x-forwarded-host":"bad.example.test"}});
  expect(await (await deskOAuth(rewritten,"metadata")).json()).toMatchObject({issuer:origin,token_endpoint:resource+"/token"});
});

it.each([["chatgpt","https://chatgpt.com/connector_platform_oauth_redirect"],
  ["claude","https://claude.ai/api/mcp/auth_callback"]])("binds %s to consent, PKCE and one grant", async(client,uri)=>{
  const meta=await (await deskOAuth(new Request(origin+"/.well-known/oauth-authorization-server"),"metadata")).json();
  const register=(url:string)=>deskOAuth(send(meta.registration_endpoint,JSON.stringify({redirect_uris:[url]})),"register");
  expect((await register(uri+"?next=evil")).status).toBe(400);
  expect(await (await register(uri)).json()).toMatchObject({client_id:client,token_endpoint_auth_method:"none"});
  const common={client_id:client,redirect_uri:uri,resource};
  const url=meta.authorization_endpoint+"?"+new URLSearchParams({...common,response_type:"code",state:"synthetic",
    code_challenge:challenge,code_challenge_method:"S256",scope:"apply-desk:read"});
  const consent=(choice="allow",from=origin)=>deskOAuth(send(url,new URLSearchParams({choice}),from),"authorize");
  expect((await deskOAuth(new Request(url+"&resource=evil"),"authorize")).status).toBe(400);
  expect((await deskOAuth(new Request(url.replace("S256","plain")),"authorize")).status).toBe(400);
  staff.mockResolvedValueOnce({context:null,response:new Response(null,{status:401})});
  expect((await consent()).status).toBe(401);
  expect((await consent("allow","https://evil.example.test")).status).toBe(403);
  expect((await consent("allow","null")).status).toBe(403);
  expect((await consent("allow","https://skarion-talent-os.skarion-talentos.workers.dev")).status).toBe(403);
  const page=await deskOAuth(new Request(url),"authorize");
  expect(page.headers.get("referrer-policy")).toBe("same-origin");
  expect((await consent("deny")).headers.get("location")).toContain("error=access_denied");
  expect((await deskOAuth(new Request(url),"authorize")).headers.get("x-frame-options")).toBe("DENY");
  expect(db.prepare("SELECT count(*) AS n FROM desk_grant").get().n).toBe(0);
  const callback=new URL((await consent()).headers.get("location")!);
  expect(callback.origin+callback.pathname).toBe(uri);
  expect(callback.searchParams.get("iss")).toBe(origin);
  const code=callback.searchParams.get("code")!;
  const exchange=(more={})=>deskOAuth(send(meta.token_endpoint,new URLSearchParams({...common,
    code,grant_type:"authorization_code",code_verifier:verifier,...more})),"token");
  for(const wrong of [{code_verifier:"q".repeat(48)},{resource:origin},{redirect_uri:uri+"/"},{client_id:"other"}])
    expect((await exchange(wrong)).status).toBe(400);
  const race=await Promise.all([exchange(),exchange()]);
  expect(race.map(r=>r.status).sort()).toEqual([200,400]);
  const token=(await race.find(r=>r.ok)!.json()).access_token;
  const saved=JSON.stringify(db.prepare("SELECT * FROM desk_grant").all());
  expect(saved).not.toContain(token);
  expect(saved).not.toContain(code);
  const tools=(await (await rpc(token,callback.origin)).json()).result.tools;
  expect(tools).toHaveLength(5);
  expect(tools.every((t:{annotations:{readOnlyHint:boolean}})=>t.annotations.readOnlyHint)).toBe(true);
  db.exec("UPDATE desk_grant SET expires=1");
  expect((await rpc(token,callback.origin)).status).toBe(401);
  db.exec("UPDATE desk_grant SET expires=unixepoch()+60");
  expect((await deskOAuth(send(meta.revocation_endpoint,new URLSearchParams({token})),"revoke")).status).toBe(200);
  expect((await rpc(token,callback.origin)).status).toBe(401);
  const expired=new URL((await consent()).headers.get("location")!).searchParams.get("code");
  db.exec("UPDATE desk_grant SET expires=1");
  expect((await exchange({code:expired})).status).toBe(400);
  vi.stubEnv("AI_APPLY_DESK_ENABLED","false");
  expect((await consent()).status).toBe(404);
  expect((await rpc(token,callback.origin)).status).toBe(404);
});
