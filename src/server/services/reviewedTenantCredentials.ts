import { queryOne } from "@/server/db/neon";
import { decryptSecret, encryptSecret } from "@/server/security/secretCrypto";

// Shared ATS credentials live only in the versioned vault. The origin-only
// legacy mirror and the account ledger cannot represent a tenant safely.
export type TenantCredentialScope = {
  key: string; origin: string; email: string;
  candidateId: string; applicationId: string; workerId: string; requestId: string;
};

function identity(s: TenantCredentialScope) {
  return [s.candidateId, s.key, s.applicationId, s.workerId, s.requestId, s.email];
}

// Optional registration-only input. Do not turn profile fields into approved
// application answers, or expose them in the LinkedIn posting's facts.
export async function registrationContact(s: TenantCredentialScope) {
  const row = await queryOne<{full_name: string | null; phone: string | null; country: string | null}>(
    `SELECT c.name AS full_name, c.phone, c.country FROM candidates c
     WHERE c.id=$1::uuid AND c.status='active'
       AND $2::text IN (lower(btrim(c.account_email)),lower(btrim(c.email)))`,
    [s.candidateId,s.email]);
  if (!row || typeof row.full_name !== "string" || typeof row.phone !== "string" || typeof row.country !== "string" ||
      /[\p{Cc}\p{Cf}]/u.test(row.full_name + row.phone + row.country)) return;
  const fullName = row.full_name.normalize("NFC").trim().replace(/\s+/g," ");
  const phone = row.phone.trim(), country = row.country.trim().toUpperCase();
  if (!/^[\p{L}][\p{L}\p{M} .'’\-]{0,149}$/u.test(fullName) ||
      !/^\+?[\d ().-]{7,32}$/.test(phone) || !/^\d{7,15}$/.test(phone.replace(/\D/g, "")) ||
      !/^[A-Z]{2}$/.test(country)) return;
  return {candidateId:s.candidateId, applicationId:s.applicationId, fullName, phone, country};
}

const binding = `candidate_id=$1::uuid AND portal_origin=$2 AND application_id=$3::uuid
  AND created_by_worker_id=$4::uuid AND login_email=$6 AND source='worker_signup'`;
const eventColumns = "(version_id,candidate_id,application_id,actor_worker_id,worker_request_id,action)";

export async function saveTenantCredential(scope: TenantCredentialScope, password: string, confirmed: boolean) {
  if (confirmed) {
    // Direct signup confirmation is only for the pending secret captured on
    // this request. Subsequent sign-ins use the audited outcome endpoint.
    const pending = await queryOne<{ id: string; encrypted_password: string }>(
      `SELECT id,encrypted_password FROM candidate_employer_credential_versions
        WHERE ${binding} AND worker_request_id=$5::uuid AND state='pending'`, identity(scope));
    if (!pending?.encrypted_password.startsWith("enc:") || await decryptSecret(pending.encrypted_password) !== password) return;
    const promoted = await queryOne<{ id: string }>(
      `WITH promoted AS (
         UPDATE candidate_employer_credential_versions SET state='confirmed',confirmed_at=now()
          WHERE ${binding} AND worker_request_id=$5::uuid AND state='pending'
            AND id=$7::uuid AND encrypted_password=$8 RETURNING id
       ) INSERT INTO candidate_employer_credential_version_events ${eventColumns}
         SELECT id,$1::uuid,$3::uuid,$4::uuid,$5::uuid,'credential_promoted' FROM promoted RETURNING version_id AS id`,
      [...identity(scope), pending.id, pending.encrypted_password]);
    if (promoted) return { saved: true, state: "confirmed" as const, accountCreated: true };
    return;
  }

  // Application ID is the idempotency key. Two parallel requests must never
  // create two different pending secrets for the same approved signup.
  const captured = await queryOne<{ id: string }>(
    `WITH captured AS (
       INSERT INTO candidate_employer_credential_versions
         (candidate_id,portal_origin,application_id,created_by_worker_id,worker_request_id,login_email,
          encrypted_password,idempotency_key,source,state)
       SELECT $1::uuid,$2,$3::uuid,$4::uuid,$5::uuid,$6,$7,$3::uuid,'worker_signup','pending'
        WHERE NOT EXISTS (SELECT 1 FROM candidate_employer_credential_versions
          WHERE candidate_id=$1::uuid AND portal_origin=$2)
       ON CONFLICT (candidate_id,portal_origin,idempotency_key) DO NOTHING RETURNING id
     ) INSERT INTO candidate_employer_credential_version_events ${eventColumns}
       SELECT id,$1::uuid,$3::uuid,$4::uuid,$5::uuid,'credential_captured' FROM captured RETURNING version_id AS id`,
    [...identity(scope), await encryptSecret(password)]);
  if (captured) return { saved: true, state: "pending" as const, accountCreated: false };
}

export async function readTenantCredential(scope: TenantCredentialScope) {
  // Distinguish a genuinely new account from an incompatible or rejected
  // record. Only the exact, single, audited version may leave the vault.
  const row = await queryOne<{ occupied: boolean; id: string | null; state: "pending" | "confirmed";
    encrypted_password: string | null }>(
    `WITH versions AS MATERIALIZED (
       SELECT id,state,encrypted_password FROM candidate_employer_credential_versions
        WHERE ${binding} AND state IN ('pending','confirmed') FOR KEY SHARE
     ), total AS (
       SELECT count(*) AS n FROM candidate_employer_credential_versions WHERE candidate_id=$1::uuid AND portal_origin=$2
     ), audited AS (
       INSERT INTO candidate_employer_credential_version_events ${eventColumns}
       SELECT id,$1::uuid,$3::uuid,$4::uuid,$5::uuid,'credential_autofilled' FROM versions,total
        WHERE total.n=1 RETURNING version_id
     ) SELECT total.n>0 AS occupied,v.id,v.state,v.encrypted_password
       FROM total LEFT JOIN audited ON true LEFT JOIN versions v ON v.id=audited.version_id`, identity(scope));
  if (!row) return;
  if (!row.occupied) return { credential: null, accountState: null };
  if (!row.id || !row.encrypted_password?.startsWith("enc:")) return;
  return {
    credential: { portalOrigin: scope.origin, loginEmail: scope.email, password: await decryptSecret(row.encrypted_password),
      state: row.state, accountCreated: row.state === "confirmed", versionId: row.id },
    accountState: row.state === "confirmed" ? "signup_confirmed" : null,
  };
}

export async function recordTenantCredentialOutcome(scope: TenantCredentialScope, versionId: string,
  state: "confirmed" | "invalid") {
  return queryOne<{ id: string; state: string }>(
    `WITH changed AS (
       UPDATE candidate_employer_credential_versions SET state=$8,
         confirmed_at=CASE WHEN $8='confirmed' THEN now() END, invalidated_at=CASE WHEN $8='invalid' THEN now() END
        WHERE ${binding} AND id=$7::uuid AND (state='pending' OR ($8='invalid' AND state='confirmed'))
          AND EXISTS (SELECT 1 FROM candidate_employer_credential_version_events e
            WHERE e.version_id=$7::uuid AND e.candidate_id=$1::uuid AND e.application_id=$3::uuid
              AND e.actor_worker_id=$4::uuid AND e.worker_request_id=$5::uuid AND e.action='credential_autofilled')
        RETURNING id
     ) INSERT INTO candidate_employer_credential_version_events ${eventColumns}
       SELECT id,$1::uuid,$3::uuid,$4::uuid,$5::uuid,
         CASE WHEN $8='confirmed' THEN 'credential_promoted' ELSE 'credential_invalidated' END FROM changed
       RETURNING version_id AS id,$8::text AS state`,
    [...identity(scope), versionId, state]);
}
