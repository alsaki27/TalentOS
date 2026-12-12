import { beforeEach,describe,expect,it,vi } from "vitest";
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
 beforeEach(()=>{
  vi.resetAllMocks();crypto.isEncryptionAvailable.mockReturnValue(true);crypto.encryptSecret.mockResolvedValue("enc:synthetic-ciphertext");
  db.queryOne.mockImplementation(async(sql:string)=>{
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
});
