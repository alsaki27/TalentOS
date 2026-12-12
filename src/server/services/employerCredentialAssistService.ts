import { query, queryOne } from "@/server/db/neon";
import { encryptSecret, isEncryptionAvailable } from "@/server/security/secretCrypto";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sources = new Set(["ae_signup","ae_reset","ae_login"]);
export class CredentialAssistError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}
function originValue(value: unknown): string {
  let url: URL;
  try { if (typeof value !== "string" || value.length > 253) throw 0; url = new URL(value); } catch {
    throw new CredentialAssistError("invalid_origin","Use the exact HTTPS portal origin.");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash || value !== url.origin)
    throw new CredentialAssistError("invalid_origin","Use the exact HTTPS portal origin.");
  return url.origin;
}
async function ticket(candidateId: string, applicationId: string, portalOrigin: string) {
  const row = await queryOne<{ candidate_id:string; job_url:string; email:string|null; account_email:string|null }>(
    "SELECT a.candidate_id,q.job_url,c.email,c.account_email FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN LATERAL (SELECT job_url FROM browser_worker_queue_jobs WHERE application_id=a.id AND queue_lane='ai_apply' ORDER BY created_at DESC,id DESC LIMIT 1) q ON true WHERE a.id=$1::uuid AND a.candidate_id=$2::uuid AND c.status='active'",
    [applicationId,candidateId]);
  if (!row) throw new CredentialAssistError("ticket_unavailable","The candidate and application ticket could not be matched.",404);
  let pinned: URL; try { pinned=new URL(row.job_url); } catch { throw new CredentialAssistError("origin_mismatch","The ticket has no verified portal origin.",422); }
  if (pinned.protocol!=="https:" || pinned.origin!==portalOrigin) throw new CredentialAssistError("origin_mismatch","The portal origin does not match this ticket.",422);
  return row;
}
async function checkEmail(candidateId:string,row:{email:string|null;account_email:string|null},email:string) {
  const known=[row.email,row.account_email].filter(Boolean).map(value=>String(value).trim().toLowerCase());
  const alias=await queryOne<{found:boolean}>(
    "SELECT EXISTS(SELECT 1 FROM candidate_application_facts f WHERE f.candidate_id=$1::uuid AND f.job_id IS NULL AND f.section='Employer account' AND f.question_key='employer portal login email alias' AND f.value_kind='text' AND f.disposition='known' AND f.source_kind='candidate_attested' AND f.review_state='approved' AND (f.expires_at IS NULL OR f.expires_at>now()) AND lower(btrim(f.answer_value #>> '{}'))=$2 AND NOT EXISTS (SELECT 1 FROM candidate_application_facts newer WHERE newer.candidate_id=f.candidate_id AND newer.job_id IS NULL AND newer.section=f.section AND newer.question_key=f.question_key AND newer.revision>f.revision)) AS found",[candidateId,email]);
  if (!known.includes(email) && !alias?.found) throw new CredentialAssistError("email_mismatch","Use the candidate's approved employer login email.",422);
}
export async function captureAeEmployerCredential(input:{applicationId:string;candidateId:string;portalOrigin:string;loginEmail:string;password:string;source:string;idempotencyKey:string;actorUserId:string}) {
  if (![input.applicationId,input.candidateId,input.actorUserId,input.idempotencyKey].every(v=>uuid.test(v))) throw new CredentialAssistError("invalid_identity","A valid ticket and idempotency key are required.");
  if (!sources.has(input.source)) throw new CredentialAssistError("invalid_source","Credential source is not supported.");
  if (typeof input.loginEmail!=="string" || input.loginEmail.length>320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.loginEmail)) throw new CredentialAssistError("invalid_email","Enter a valid candidate login email.");
  const email=input.loginEmail.trim().toLowerCase();
  if (typeof input.password!=="string" || input.password.length<8 || input.password.length>2048) throw new CredentialAssistError("invalid_password","Credential value is outside the allowed size.");
  if (!isEncryptionAvailable()) throw new CredentialAssistError("encryption_unavailable","Credential encryption is unavailable.",503);
  const origin=originValue(input.portalOrigin); const candidate=await ticket(input.candidateId,input.applicationId,origin); await checkEmail(input.candidateId,candidate,email);
  const encrypted=await encryptSecret(input.password);
  const saved=await queryOne<{id:string;state:string}>(
    "WITH inserted AS (INSERT INTO candidate_employer_credential_versions(candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,created_by_user_id,idempotency_key) VALUES($1::uuid,$2::uuid,$3,$4,$5,$6,'pending',$7::uuid,$8::uuid) ON CONFLICT(candidate_id,portal_origin,idempotency_key) DO NOTHING RETURNING id,candidate_id,application_id,state), audit AS (INSERT INTO candidate_employer_credential_version_events(version_id,candidate_id,application_id,actor_user_id,action) SELECT id,candidate_id,application_id,$7::uuid,'credential_captured' FROM inserted) SELECT id,state FROM inserted",
    [input.candidateId,input.applicationId,origin,email,encrypted,input.source,input.actorUserId,input.idempotencyKey]);
  if (saved) {
    await query("WITH ranked AS (SELECT id,row_number() OVER(ORDER BY created_at DESC,id DESC) n FROM candidate_employer_credential_versions WHERE candidate_id=$1::uuid AND portal_origin=$2) DELETE FROM candidate_employer_credential_versions v USING ranked r WHERE v.id=r.id AND r.n>3",[input.candidateId,origin]);
    return {versionId:saved.id,state:saved.state};
  }
  const existing=await queryOne<{id:string;state:string;application_id:string}>("SELECT id,state,application_id FROM candidate_employer_credential_versions WHERE candidate_id=$1::uuid AND portal_origin=$2 AND idempotency_key=$3::uuid",[input.candidateId,origin,input.idempotencyKey]);
  if (existing?.application_id===input.applicationId) return {versionId:existing.id,state:existing.state};
  throw new CredentialAssistError("capture_conflict","Credential capture could not be confirmed. Retry with the same request.",409);
}
export async function recordAeCredentialOutcome(input:{applicationId:string;candidateId:string;portalOrigin:string;versionId:string;outcome:string;actorUserId:string}) {
  if (![input.applicationId,input.candidateId,input.actorUserId,input.versionId].every(v=>uuid.test(v))) throw new CredentialAssistError("invalid_identity","A valid ticket and version are required.");
  const origin=originValue(input.portalOrigin); if (!["worked","failed"].includes(input.outcome)) throw new CredentialAssistError("invalid_outcome","Choose worked or failed.");
  await ticket(input.candidateId,input.applicationId,origin); const state=input.outcome==="worked"?"confirmed":"invalid";
  const result=await queryOne<{id:string;state:string}>(
    "WITH changed AS (UPDATE candidate_employer_credential_versions SET state=$5,confirmed_at=CASE WHEN $5='confirmed' THEN now() ELSE NULL END,invalidated_at=CASE WHEN $5='invalid' THEN now() ELSE NULL END WHERE id=$1::uuid AND application_id=$2::uuid AND candidate_id=$3::uuid AND portal_origin=$4 AND state='pending' RETURNING id,candidate_id,application_id), audit AS (INSERT INTO candidate_employer_credential_version_events(version_id,candidate_id,application_id,actor_user_id,action) SELECT id,candidate_id,application_id,$6::uuid,CASE WHEN $5='confirmed' THEN 'credential_promoted' ELSE 'credential_invalidated' END FROM changed) SELECT id,$5::text state FROM changed",
    [input.versionId,input.applicationId,input.candidateId,origin,state,input.actorUserId]);
  if (result) return {versionId:result.id,state:result.state,attestation:input.outcome==="worked"?"ae_confirmed":undefined};
  const existing=await queryOne<{id:string;state:string}>("SELECT id,state FROM candidate_employer_credential_versions WHERE id=$1::uuid AND application_id=$2::uuid AND candidate_id=$3::uuid AND portal_origin=$4",[input.versionId,input.applicationId,input.candidateId,origin]);
  if (existing?.state===state) return {versionId:existing.id,state:existing.state,attestation:input.outcome==="worked"?"ae_confirmed":undefined};
  throw new CredentialAssistError("credential_state_conflict","This credential version is no longer pending.",409);
}
