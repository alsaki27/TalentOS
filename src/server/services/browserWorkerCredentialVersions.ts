import { query, queryOne } from "@/server/db/neon";
import { pruneEmployerCredentialHistorySql } from "./employerCredentialHistory";

type LeaseIdentity = { id: string; candidate_id: string; application_id: string; worker_id: string };
type LegacyCredential = { login_email: string; encrypted_password: string; state: "pending" | "confirmed" };
type VersionedCredential = LegacyCredential & { id: string; source: string };

/** Give the existing worker vault entry an opaque version identity before exposing it to a lease.
 * The idempotency key hashes ciphertext, never plaintext. Repeated reads preserve rejection state.
 * Existing latest-confirmed history pruning remains authoritative. The caller
 * refuses decryption if this legacy identity is pruned in favor of newer history.
 * Existing worker save/sign-up and account ledger behavior stays unchanged.
 */
export async function materializeWorkerCredentialVersion(job: LeaseIdentity, origin: string, record: LegacyCredential) {
  const version = await queryOne<Omit<VersionedCredential, "state"> & { state: string }>(
    `INSERT INTO candidate_employer_credential_versions
      (candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,
       created_by_worker_id,worker_request_id,idempotency_key,confirmed_at)
     SELECT legacy.candidate_id,$2::uuid,legacy.portal_origin,legacy.login_email,legacy.encrypted_password,
       'worker_signup',legacy.state,$3::uuid,$4::uuid,
       md5('legacy-worker:'||legacy.candidate_id::text||legacy.portal_origin||legacy.encrypted_password)::uuid,
       legacy.confirmed_at
     FROM candidate_employer_credentials legacy
     WHERE legacy.candidate_id=$1::uuid AND legacy.portal_origin=$5
       AND legacy.login_email=$6 AND legacy.encrypted_password=$7 AND legacy.state=$8
     ON CONFLICT(candidate_id,portal_origin,idempotency_key) DO UPDATE SET id=candidate_employer_credential_versions.id
     RETURNING id,source,login_email,encrypted_password,state`,
    [job.candidate_id,job.application_id,job.worker_id,job.id,origin,record.login_email,record.encrypted_password,record.state]);
  if (!version || !["pending","confirmed"].includes(version.state)) return null;
  await query(pruneEmployerCredentialHistorySql,[job.candidate_id,origin]);
  const retained = await queryOne<{ id: string }>(
    `SELECT id FROM candidate_employer_credential_versions WHERE id=$1::uuid`, [version.id],
  );
  return retained ? version as VersionedCredential : null;
}
