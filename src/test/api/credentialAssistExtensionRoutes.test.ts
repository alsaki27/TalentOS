import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {NextResponse} from "next/server";
const mocks=vi.hoisted(()=>({auth:vi.fn(),db:vi.fn(),query:vi.fn(),capture:vi.fn(),outcome:vi.fn(),rate:vi.fn()}));
vi.mock("@/lib/extensionAuth",()=>({authenticateExtension:mocks.auth,checkRequiredHeaders:()=>null,
 extensionError:(code:string,message:string,status:number)=>Response.json({error:{code,message}},{status}),
 EXTENSION_SCOPES:{credentialsWrite:"extension:credentials:write"},
 withExtensionCors:(handler:any)=>(request:any,...args:any[])=>handler(request,...args)}));
vi.mock("@/server/db/neon",()=>({queryOne:mocks.db,query:mocks.query}));
vi.mock("@/lib/rateLimit",()=>({checkRateLimit:mocks.rate}));
vi.mock("@/server/services/employerCredentialAssistService",()=>({
 captureAeEmployerCredential:mocks.capture,recordAeCredentialOutcome:mocks.outcome,
 CredentialAssistError:class extends Error{code:string;status:number;constructor(code:string,message:string,status=400){super(message);this.code=code;this.status=status;}},
}));
import {GET as listTickets,POST as capture} from "@/app/api/extension/v1/credentials/route";
import {POST as markOutcome} from "@/app/api/extension/v1/credentials/outcome/route";
const candidate="11111111-1111-4111-8111-111111111111",application="22222222-2222-4222-8222-222222222222";
const actor="33333333-3333-4333-8333-333333333333",keyId="44444444-4444-4444-8444-444444444444";
const version="55555555-5555-4555-8555-555555555555";
function req(path:string,body:unknown,headers:Record<string,string>={}){return new Request("https://talentos.test"+path,{method:"POST",headers:{"x-talentos-client":"credential-assist","idempotency-key":"66666666-6666-4666-8666-666666666666",...headers},body:typeof body==="string"?body:JSON.stringify(body)});}
beforeEach(()=>{vi.resetAllMocks();mocks.auth.mockResolvedValue({key:{id:keyId,owner_user_id:actor,candidate_id:null}});
 mocks.db.mockImplementation(async(sql:string)=>sql.includes("INSERT INTO candidate_employer_credential_capture_rate_limits")?{capture_count:1}:{user_id:actor});
 mocks.query.mockResolvedValue([]);mocks.rate.mockReturnValue({allowed:true});});
afterEach(()=>vi.restoreAllMocks());
it("requires the write-only scoped AE key and candidate-approved server outcome",async()=>{
 mocks.auth.mockResolvedValueOnce(new NextResponse(null,{status:403}));
 expect((await capture(req("/api/extension/v1/credentials",{}))).status).toBe(403);
 expect(mocks.capture).not.toHaveBeenCalled();
});
it("lists only active tickets for the candidate bound to the credential key",async()=>{
 mocks.auth.mockResolvedValue({key:{id:keyId,owner_user_id:actor,candidate_id:candidate}});
 mocks.query.mockResolvedValue([{applicationId:application,label:"A40001 · Engineer"}]);
 const response=await listTickets(new Request("https://talentos.test/api/extension/v1/credentials",{headers:{"x-talentos-client":"credential-assist"}}));
 expect(response.status).toBe(200);
 expect(await response.json()).toEqual({candidateId:candidate,tickets:[{applicationId:application,label:"A40001 · Engineer"}]});
 expect(mocks.query.mock.calls[0][1]).toEqual([candidate]);
});
it("rejects oversized credential payloads before vault calls",async()=>{
 const response=await capture(req("/api/extension/v1/credentials","x".repeat(8200),{"content-length":"8200"}));
 expect(response.status).toBe(413);expect(mocks.capture).not.toHaveBeenCalled();
});
it("passes only validated AE capture fields and returns no submitted password",async()=>{
 mocks.capture.mockResolvedValue({versionId:version,state:"pending"});
 const password="synthetic-password-123";
 const response=await capture(req("/api/extension/v1/credentials",{applicationId:application,candidateId:candidate,portalOrigin:"https://jobs.example.test",loginEmail:"person@example.test",password,source:"ae_signup"}));
 expect(response.status).toBe(200);const payload=await response.json();
 expect(payload).toEqual({accepted:true,versionId:version,state:"pending"});
 expect(JSON.stringify(payload)).not.toContain(password);
 expect(mocks.capture.mock.calls[0][0]).toMatchObject({applicationId:application,candidateId:candidate,actorUserId:actor});
});
it("limits capture per extension key",async()=>{
 mocks.rate.mockReturnValue({allowed:false});
 const response=await capture(req("/api/extension/v1/credentials",{applicationId:application,candidateId:candidate,portalOrigin:"https://jobs.example.test",loginEmail:"person@example.test",password:"synthetic-password",source:"ae_signup"}));
 expect(response.status).toBe(429);expect(mocks.capture).not.toHaveBeenCalled();
});
it("enforces the capture limit across Cloudflare instances from the shared counter",async()=>{
 mocks.db.mockImplementation(async(sql:string)=>sql.includes("INSERT INTO candidate_employer_credential_capture_rate_limits")?null:{user_id:actor});
 const response=await capture(req("/api/extension/v1/credentials",{applicationId:application,candidateId:candidate,portalOrigin:"https://jobs.example.test",loginEmail:"person@example.test",password:"synthetic-password",source:"ae_signup"}));
 expect(response.status).toBe(429);expect(mocks.capture).not.toHaveBeenCalled();
 expect(mocks.db).toHaveBeenCalledWith(expect.stringContaining("candidate_employer_credential_capture_rate_limits"),[actor]);
});
it("fails closed when the shared rate-limit store is unavailable",async()=>{
 mocks.db.mockImplementation(async(sql:string)=>{
  if(sql.includes("INSERT INTO candidate_employer_credential_capture_rate_limits"))throw new Error("database unavailable");
  return {user_id:actor};
 });
 const response=await capture(req("/api/extension/v1/credentials",{applicationId:application,candidateId:candidate,portalOrigin:"https://jobs.example.test",loginEmail:"person@example.test",password:"synthetic-password",source:"ae_signup"}));
 expect(response.status).toBe(503);expect(mocks.capture).not.toHaveBeenCalled();
});
it("marks outcomes without including credential material",async()=>{
 mocks.outcome.mockResolvedValue({versionId:version,state:"confirmed",attestation:"ae_confirmed"});
 const response=await markOutcome(req("/api/extension/v1/credentials/outcome",{applicationId:application,candidateId:candidate,portalOrigin:"https://jobs.example.test",versionId:version,outcome:"worked"}));
 expect(response.status).toBe(200);expect(await response.json()).toEqual({versionId:version,state:"confirmed",attestation:"ae_confirmed"});
 expect(mocks.outcome).toHaveBeenCalledWith(expect.objectContaining({actorUserId:actor}));
});

it("accepts a capture without applicationId from a candidate-bound key and passes no ticket",async()=>{
 mocks.auth.mockResolvedValue({key:{id:keyId,owner_user_id:actor,candidate_id:candidate}});
 mocks.capture.mockResolvedValue({versionId:version,state:"pending"});
 const response=await capture(req("/api/extension/v1/credentials",{candidateId:candidate,portalOrigin:"https://boards.greenhouse.io",loginEmail:"person@example.test",password:"synthetic-password",source:"ae_signup"}));
 expect(response.status).toBe(200);
 expect(mocks.capture.mock.calls[0][0]).not.toHaveProperty("applicationId");
 expect(mocks.capture.mock.calls[0][0]).toMatchObject({candidateId:candidate,actorUserId:actor});
});
it("refuses a ticketless capture or outcome from a key that is not bound to the candidate",async()=>{
 const body={candidateId:candidate,portalOrigin:"https://boards.greenhouse.io",loginEmail:"person@example.test",password:"synthetic-password",source:"ae_signup"};
 const response=await capture(req("/api/extension/v1/credentials",body));
 expect(response.status).toBe(403);expect((await response.json()).error.code).toBe("candidate_binding_required");
 const outcome=await markOutcome(req("/api/extension/v1/credentials/outcome",{candidateId:candidate,portalOrigin:"https://boards.greenhouse.io",versionId:version,outcome:"worked"}));
 expect(outcome.status).toBe(403);expect(mocks.capture).not.toHaveBeenCalled();expect(mocks.outcome).not.toHaveBeenCalled();
});
it("keeps rejecting a malformed applicationId and a key bound to another candidate",async()=>{
 mocks.auth.mockResolvedValue({key:{id:keyId,owner_user_id:actor,candidate_id:candidate}});
 const body={candidateId:candidate,portalOrigin:"https://boards.greenhouse.io",loginEmail:"person@example.test",password:"synthetic-password",source:"ae_signup"};
 expect((await capture(req("/api/extension/v1/credentials",{...body,applicationId:"not-a-uuid"}))).status).toBe(400);
 expect((await capture(req("/api/extension/v1/credentials",{...body,applicationId:null}))).status).toBe(400);
 expect((await capture(req("/api/extension/v1/credentials",{...body,candidateId:application}))).status).toBe(403);
 expect(mocks.capture).not.toHaveBeenCalled();
});
it("records a ticketless outcome for a bound key",async()=>{
 mocks.auth.mockResolvedValue({key:{id:keyId,owner_user_id:actor,candidate_id:candidate}});
 mocks.outcome.mockResolvedValue({versionId:version,state:"confirmed",attestation:"ae_confirmed"});
 const response=await markOutcome(req("/api/extension/v1/credentials/outcome",{candidateId:candidate,portalOrigin:"https://boards.greenhouse.io",versionId:version,outcome:"worked"}));
 expect(response.status).toBe(200);
 expect(mocks.outcome.mock.calls[0][0]).not.toHaveProperty("applicationId");
});
