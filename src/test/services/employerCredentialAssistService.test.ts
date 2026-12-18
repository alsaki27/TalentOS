import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
const db=vi.hoisted(()=>({query:vi.fn(),queryOne:vi.fn()}));
const crypto=vi.hoisted(()=>({encryptSecret:vi.fn(),isEncryptionAvailable:vi.fn()}));
vi.mock("@/server/db/neon",()=>db);
vi.mock("@/server/security/secretCrypto",()=>crypto);
import {captureAeEmployerCredential,CredentialAssistError,recordAeCredentialOutcome} from "@/server/services/employerCredentialAssistService";
import {pruneEmployerCredentialHistorySql} from "@/server/services/employerCredentialHistory";
const applicationId="11111111-1111-4111-8111-111111111111";
const candidateId="22222222-2222-4222-8222-222222222222";
const actorId="33333333-3333-4333-8333-333333333333";
const idem="44444444-4444-4444-8444-444444444444";
const versionId="55555555-5555-4555-8555-555555555555";

describe("AE employer credential capture service",()=>{
 afterEach(()=>{vi.unstubAllEnvs();});
 beforeEach(()=>{
  vi.resetAllMocks();crypto.isEncryptionAvailable.mockReturnValue(true);crypto.encryptSecret.mockResolvedValue("enc:synthetic-ciphertext");
  db.queryOne.mockImplementation(async(sql:string)=>{
   if(sql.includes("FROM candidates c WHERE c.id"))return {email:"person@example.test",account_email:null};
   if(sql.includes("applications a JOIN candidates"))return {candidate_id:candidateId,job_url:"https://jobs.example.test/role",email:"person@example.test",account_email:null};
   if(sql.includes("candidate_application_facts"))return {found:false};
   if(sql.includes("RETURNING id,candidate_id,application_id,state"))return {id:versionId,state:"pending"};
   if(sql.includes("UPDATE candidate_employer_credential_versions"))return {id:versionId,state:"confirmed"};
   return null;
  });db.query.mockResolvedValue([]);
 });
 it("stores a new AE credential encrypted and reports only its pending identifier",async()=>{
  const response=await captureAeEmployerCredential({applicationId,candidateId,portalOrigin:"https://jobs.example.test",loginEmail:"Person@example.test",password:"synthetic-strong-password",source:"ae_signup",idempotencyKey:idem,actorUserId:actorId});
  expect(crypto.encryptSecret).toHaveBeenCalledWith("synthetic-strong-password");
  expect(response).toEqual({versionId,state:"pending"});
  expect(JSON.stringify(response)).not.toContain("synthetic-strong-password");
  expect(String(db.queryOne.mock.calls.find(call=>String(call[0]).includes("INSERT INTO candidate_employer_credential_versions"))?.[0])).toContain("ON CONFLICT");
  expect(db.query).toHaveBeenCalledWith(pruneEmployerCredentialHistorySql,[candidateId,"https://jobs.example.test"]);
 });
 it("rejects an email that is not candidate-approved",async()=>{
  await expect(captureAeEmployerCredential({applicationId,candidateId,portalOrigin:"https://jobs.example.test",loginEmail:"other@example.test",password:"synthetic-password",source:"ae_reset",idempotencyKey:idem,actorUserId:actorId}))
    .rejects.toMatchObject({code:"email_mismatch",status:422});
  expect(crypto.encryptSecret).not.toHaveBeenCalled();
 });
 it("rejects a portal origin outside the ticket",async()=>{
  await expect(captureAeEmployerCredential({applicationId,candidateId,portalOrigin:"https://other.example.test",loginEmail:"person@example.test",password:"synthetic-password",source:"ae_login",idempotencyKey:idem,actorUserId:actorId}))
    .rejects.toMatchObject({code:"origin_mismatch",status:422});
 });
 it("rejects unsupported sources and invalid AE outcomes",async()=>{
  await expect(captureAeEmployerCredential({applicationId,candidateId,portalOrigin:"https://jobs.example.test",loginEmail:"person@example.test",password:"synthetic-password",source:"worker",idempotencyKey:idem,actorUserId:actorId}))
    .rejects.toBeInstanceOf(CredentialAssistError);
  await expect(recordAeCredentialOutcome({applicationId,candidateId,portalOrigin:"https://jobs.example.test",versionId,outcome:"unknown",actorUserId:actorId}))
    .rejects.toMatchObject({code:"invalid_outcome"});
 });
 it("records worked as an explicit AE attestation",async()=>{
  await expect(recordAeCredentialOutcome({applicationId,candidateId,portalOrigin:"https://jobs.example.test",versionId,outcome:"worked",actorUserId:actorId}))
    .resolves.toMatchObject({versionId,state:"confirmed",attestation:"ae_confirmed"});
 });
 describe("without a ticket",()=>{
  const base={candidateId,portalOrigin:"https://boards.greenhouse.io",loginEmail:"Person@example.test",password:"synthetic-strong-password",source:"ae_signup",idempotencyKey:idem,actorUserId:actorId};
  beforeEach(()=>{
   vi.stubEnv("EXTENSION_TICKETLESS_CREDENTIALS_ENABLED","true");
   vi.stubEnv("ACCOUNT_RECOVERY_ORIGINS","https://boards.greenhouse.io,https://www.linkedin.com");
   vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES","[]");
  });
  it("stores a pending version with a NULL ticket and audits it",async()=>{
   const response=await captureAeEmployerCredential(base);
   expect(response).toEqual({versionId,state:"pending"});
   const insert=db.queryOne.mock.calls.find(call=>String(call[0]).includes("INSERT INTO candidate_employer_credential_versions"));
   expect(insert?.[1][1]).toBeNull();
   expect(insert?.[1][3]).toBe("person@example.test");
   expect(String(insert?.[0])).toContain("credential_captured");
   expect(db.queryOne.mock.calls.some(call=>String(call[0]).includes("applications a JOIN candidates"))).toBe(false);
  });
  it("is refused while the feature flag is off",async()=>{
   vi.stubEnv("EXTENSION_TICKETLESS_CREDENTIALS_ENABLED","false");
   await expect(captureAeEmployerCredential(base)).rejects.toMatchObject({code:"application_required"});
   expect(crypto.encryptSecret).not.toHaveBeenCalled();
  });
  it("refuses LinkedIn and Indeed even when listed as approved origins",async()=>{
   vi.stubEnv("ACCOUNT_RECOVERY_ORIGINS","https://boards.greenhouse.io,https://www.linkedin.com,https://www.indeed.com");
   vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES",JSON.stringify([{origin:"https://www.linkedin.com",portal:"greenhouse"}]));
   for(const portalOrigin of ["https://www.linkedin.com","https://www.indeed.com"])
    await expect(captureAeEmployerCredential({...base,portalOrigin})).rejects.toMatchObject({code:"portal_excluded",status:403});
   expect(crypto.encryptSecret).not.toHaveBeenCalled();
  });
  it("refuses an origin that is not an approved ATS origin and a non-exact origin",async()=>{
   await expect(captureAeEmployerCredential({...base,portalOrigin:"https://jobs.example.test"})).rejects.toMatchObject({code:"origin_not_allowed"});
   await expect(captureAeEmployerCredential({...base,portalOrigin:"https://boards.greenhouse.io/jobs"})).rejects.toMatchObject({code:"invalid_origin"});
   await expect(captureAeEmployerCredential({...base,portalOrigin:"http://boards.greenhouse.io"})).rejects.toMatchObject({code:"invalid_origin"});
  });
  it("accepts a configured ATS preparation origin but not a non-ATS portal kind",async()=>{
   vi.stubEnv("ACCOUNT_RECOVERY_ORIGINS","");
   vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES",JSON.stringify([{origin:"https://jobs.lever.co",portal:"lever"},{origin:"https://careers.example.test",portal:"generic"}]));
   await expect(captureAeEmployerCredential({...base,portalOrigin:"https://jobs.lever.co"})).resolves.toMatchObject({state:"pending"});
   await expect(captureAeEmployerCredential({...base,portalOrigin:"https://careers.example.test"})).rejects.toMatchObject({code:"origin_not_allowed"});
  });
  it("does not turn preparation for a specific posting into ticketless authorization",async()=>{
   const portalOrigin="https://acme.wd5.myworkdayjobs.com";
   vi.stubEnv("ACCOUNT_RECOVERY_ORIGINS","");
   vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES",JSON.stringify([{origin:portalOrigin,portal:"workday",postingPaths:["/site/job/Role_JR1"]}]));
   await expect(captureAeEmployerCredential({...base,portalOrigin})).rejects.toMatchObject({code:"origin_not_allowed"});
   expect(crypto.encryptSecret).not.toHaveBeenCalled();
  });
  it("requires the candidate profile email, not any approved alias",async()=>{
   db.queryOne.mockImplementation(async(sql:string)=>{
    if(sql.includes("FROM candidates c WHERE c.id"))return {email:"person@example.test",account_email:"profile@example.test"};
    if(sql.includes("candidate_application_facts"))return {found:true};
    return null;
   });
   await expect(captureAeEmployerCredential({...base,loginEmail:"person@example.test"})).rejects.toMatchObject({code:"email_mismatch",status:422});
   await expect(captureAeEmployerCredential({...base,loginEmail:"alias@example.test"})).rejects.toMatchObject({code:"email_mismatch"});
   expect(crypto.encryptSecret).not.toHaveBeenCalled();
  });
  it("never allows a ticketless reset",async()=>{
   await expect(captureAeEmployerCredential({...base,source:"ae_reset"})).rejects.toMatchObject({code:"application_required"});
  });
  it("records an outcome only through the ticketless guard and SQL for NULL-ticket versions",async()=>{
   await expect(recordAeCredentialOutcome({candidateId,portalOrigin:"https://boards.greenhouse.io",versionId,outcome:"worked",actorUserId:actorId}))
    .resolves.toMatchObject({versionId,state:"confirmed",attestation:"ae_confirmed"});
   const update=db.queryOne.mock.calls.find(call=>String(call[0]).includes("UPDATE candidate_employer_credential_versions"));
   expect(String(update?.[0])).toContain("application_id IS NULL");
   await expect(recordAeCredentialOutcome({candidateId,portalOrigin:"https://www.linkedin.com",versionId,outcome:"worked",actorUserId:actorId}))
    .rejects.toMatchObject({code:"portal_excluded"});
  });
 });
});
