import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from "vitest";
const state = vi.hoisted(() => ({ client: null as Client | null, job: {} as Record<string, unknown>, beforeAudit: null as (() => Promise<void>) | null, decrypt: vi.fn() }));
vi.mock("@/server/db/neon", () => ({
  query: async (s: string, v: unknown[]) => {
    if (s.includes("INSERT INTO candidate_employer_credential_version_events") && state.beforeAudit) {
      const hook=state.beforeAudit; state.beforeAudit=null; await hook();
    }
    return (await state.client!.query(s,v)).rows;
  },
  queryOne: async (s: string, v: unknown[]) => {
    if (s.startsWith("SELECT q.* FROM browser_worker_queue_jobs q")) return state.job;
    if (s.includes("INSERT INTO candidate_employer_credential_version_events") && state.beforeAudit) {
      const hook=state.beforeAudit; state.beforeAudit=null; await hook();
    }
    return (await state.client!.query(s,v)).rows[0] ?? null;
  },
  sql: vi.fn(),
}));
vi.mock("@/server/security/secretCrypto", () => ({
  isEncryptionAvailable: () => true, encryptSecret: async () => "enc:synthetic-ciphertext",
  decryptSecret: state.decrypt,
}));
import { getBrowserWorkerCredential, recordBrowserWorkerCredentialOutcome } from "@/server/services/browserWorkerQueueService";

const url = process.env.AI_APPLY_TICKET_TEST_DB;
const local = !!url && new URL(url).hostname === "127.0.0.1";
describe.skipIf(!local)("C4 credential state SQL under an injected active lease (not a READY/BOUND qualification)", () => {
  const schema = "c4_credential_" + randomUUID().replaceAll("-", "");
  const candidate = randomUUID(), worker = randomUUID(), application = randomUUID(), requestId = randomUUID(), actor = randomUUID();
  const origin = "https://jobs.example.test";
  const request = new Request("https://talentos.test/credential", { headers: {
    Authorization: "Bearer tbwq_" + "a".repeat(64), "X-Browser-Worker-Lease": "tblq_" + "b".repeat(64),
  }});
  beforeAll(async () => {
    state.client = new Client({ connectionString: url }); await state.client.connect();
    await state.client.query(`CREATE SCHEMA ${schema}; SET search_path=${schema};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY); CREATE TABLE extension_api_keys(id uuid PRIMARY KEY);
      CREATE TABLE candidates(id uuid PRIMARY KEY); CREATE TABLE applications(id uuid PRIMARY KEY);
      CREATE TABLE browser_worker_queue_workers(id uuid PRIMARY KEY); CREATE TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY);`);
    for (const file of ["163_candidate_employer_account_ledger", "168_candidate_employer_credentials", "171_ae_employer_credential_versions", "177_employer_account_recovery"])
      await state.client.query(await readFile("sql/neon_fixes/"+file+".sql", "utf8"));
    await state.client.query("INSERT INTO profiles VALUES($1);", [actor]);
    await state.client.query("INSERT INTO candidates VALUES($1);", [candidate]);
    await state.client.query("INSERT INTO applications VALUES($1);", [application]);
    await state.client.query("INSERT INTO browser_worker_queue_workers VALUES($1);", [worker]);
    await state.client.query("INSERT INTO browser_worker_queue_jobs VALUES($1);", [requestId]);
    state.job = { id: requestId, candidate_id: candidate, application_id: application, worker_id: worker,
      queue_lane: "ai_apply", job_url: origin + "/role", lease_expires_at: new Date(Date.now()+60_000).toISOString() };
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
  });
  beforeEach(async () => {
    state.decrypt.mockReset().mockResolvedValue("Synthetic!Password-42");
    state.beforeAudit=null;
    await state.client!.query("DELETE FROM employer_account_recovery_requests; DELETE FROM candidate_employer_credential_version_events; DELETE FROM candidate_employer_credential_versions; DELETE FROM candidate_employer_credentials; DELETE FROM candidate_employer_credential_events;");
  });
  afterAll(async () => {
    if (state.client) { await state.client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await state.client.end(); }
    vi.unstubAllEnvs();
  });
  async function seedVersion(source: string, status: string, app = application) {
    const version = randomUUID();
    await state.client!.query(`INSERT INTO candidate_employer_credential_versions
      (id,candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,created_by_user_id,idempotency_key,confirmed_at)
      VALUES($1,$2,$3,$4,'candidate@example.test','enc:synthetic-ciphertext',$5,$6,$7,$8,CASE WHEN $6='confirmed' THEN now() ELSE NULL END)`,
      [version,candidate,app,origin,source,status,actor,randomUUID()]);
    return version;
  }
  it.each(["ae_login", "ae_reset", "ae_signup"])("invalidates an explicitly rejected confirmed %s credential only after retrieval", async source => {
    const version = await seedVersion(source, "confirmed");
    const read = await getBrowserWorkerCredential(request, requestId, origin);
    expect(read.credential?.versionId).toBe(version);
    expect(await recordBrowserWorkerCredentialOutcome(request, requestId, { versionId: version, outcome: "invalid_password" }))
      .toEqual({ versionId: version, state: "invalid" });
    expect((await state.client!.query("SELECT state,confirmed_at,invalidated_at FROM candidate_employer_credential_versions WHERE id=$1", [version])).rows[0])
      .toMatchObject({ state: "invalid", confirmed_at: null, invalidated_at: expect.any(Date) });
    expect((await getBrowserWorkerCredential(request, requestId, origin)).credential).toBeNull();
  });
  it("gives a legacy worker credential a stable version and removes only its rejected mirror", async () => {
    await state.client!.query(`INSERT INTO candidate_employer_credentials(candidate_id,portal_origin,login_email,encrypted_password,state,confirmed_at,created_by_worker_id)
      VALUES($1,$2,'candidate@example.test','enc:synthetic-ciphertext','confirmed',now(),$3)`,[candidate,origin,worker]);
    const first = await getBrowserWorkerCredential(request, requestId, origin);
    expect(first.credential).toMatchObject({ versionId: expect.any(String), state: "confirmed" });
    expect(first.credential).not.toHaveProperty("source");
    expect((await state.client!.query("SELECT source FROM candidate_employer_credential_versions WHERE id=$1", [first.credential!.versionId])).rows)
      .toEqual([{ source: "worker_signup" }]);
    const version = first.credential!.versionId;
    expect((await getBrowserWorkerCredential(request, requestId, origin)).credential?.versionId).toBe(version);
    await recordBrowserWorkerCredentialOutcome(request, requestId, { versionId: version, outcome: "invalid_password" });
    expect((await getBrowserWorkerCredential(request, requestId, origin)).credential).toBeNull();
    expect((await state.client!.query("SELECT state FROM candidate_employer_credential_versions WHERE id=$1", [version])).rows[0].state).toBe("invalid");
    expect((await state.client!.query("SELECT count(*)::int n FROM candidate_employer_credential_version_events WHERE version_id=$1 AND action='credential_invalidated'", [version])).rows[0].n).toBe(1);
  });
  it("refuses stale legacy retrieval while preserving newer confirmed worker history", async () => {
    await state.client!.query(`INSERT INTO candidate_employer_credentials(candidate_id,portal_origin,login_email,encrypted_password,state,confirmed_at,created_by_worker_id)
      VALUES($1,$2,'candidate@example.test','enc:synthetic-ciphertext','confirmed',now()-interval '2 days',$3)`,[candidate,origin,worker]);
    const newer=(await state.client!.query(`INSERT INTO candidate_employer_credential_versions
      (candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,created_by_worker_id,worker_request_id,idempotency_key,confirmed_at)
      VALUES($1,$2,$3,'candidate@example.test','enc:newer-history','worker_signup','confirmed',$4,$5,$6,now()) RETURNING id`,
      [candidate,application,origin,worker,requestId,randomUUID()])).rows[0].id;
    // Two different passwords: reading both to compare them must not hand either one out.
    state.decrypt.mockImplementation(async (value: string) => `password of ${value}`);
    let rejected: unknown;
    try { await getBrowserWorkerCredential(request,requestId,origin); } catch(error) { rejected=error; }
    expect((await state.client!.query("SELECT id,encrypted_password,state FROM candidate_employer_credential_versions WHERE id=$1",[newer])).rows)
      .toEqual([{id:newer,encrypted_password:"enc:newer-history",state:"confirmed"}]);
    expect(rejected).toMatchObject({status:409});
    expect((await state.client!.query("SELECT count(*)::int n FROM candidate_employer_credential_events WHERE candidate_id=$1 AND action='credential_retrieved'",[candidate])).rows[0].n).toBe(0);
    expect((await state.client!.query("SELECT count(*)::int n FROM candidate_employer_credential_versions WHERE candidate_id=$1 AND state='confirmed'",[candidate])).rows[0].n).toBe(1);
  });
  it("preserves a verified worker reset and completed recovery link when legacy vault retrieval conflicts", async () => {
    await state.client!.query(`INSERT INTO candidate_employer_credentials(candidate_id,portal_origin,login_email,encrypted_password,state,confirmed_at,created_by_worker_id)
      VALUES($1,$2,'candidate@example.test','enc:legacy-before-reset','confirmed',now()-interval '2 days',$3)`,[candidate,origin,worker]);
    // Seed the persisted post-verification state produced by accountRecoveryBroker.
    // The active lease remains injected; this is not a Day 3 recovery/READY qualification.
    const reset=await seedVersion("worker_reset","confirmed");
    await state.client!.query("UPDATE candidate_employer_credential_versions SET encrypted_password='enc:verified-reset' WHERE id=$1",[reset]);
    const recovery=(await state.client!.query(`INSERT INTO employer_account_recovery_requests
      (candidate_id,application_id,request_id,worker_id,portal_origin,login_email,kind,state,lease_token_hash,credential_version_id,completed_at)
      VALUES($1,$2,$3,$4,$5,'candidate@example.test','password_reset','completed',repeat('a',64),$6,now()) RETURNING id`,
      [candidate,application,requestId,worker,origin,reset])).rows[0].id;
    // Two different passwords: reading both to compare them must not hand either one out.
    state.decrypt.mockImplementation(async (value: string) => `password of ${value}`);
    let rejected: unknown;
    try { await getBrowserWorkerCredential(request,requestId,origin); } catch(error) { rejected=error; }
    const retained=(await state.client!.query(`SELECT r.credential_version_id,v.state,v.encrypted_password
      FROM employer_account_recovery_requests r LEFT JOIN candidate_employer_credential_versions v ON v.id=r.credential_version_id WHERE r.id=$1`,[recovery])).rows[0];
    expect(retained).toEqual({credential_version_id:reset,state:"confirmed",encrypted_password:"enc:verified-reset"});
    expect(rejected).toMatchObject({status:409});
    expect((await state.client!.query("SELECT count(*)::int n FROM candidate_employer_credential_events WHERE candidate_id=$1 AND action='credential_retrieved'",[candidate])).rows[0].n).toBe(0);
  });
  it("allows same-candidate/site reuse from an older ticket only with current worker retrieval evidence", async () => {
    const priorApp = randomUUID(); await state.client!.query("INSERT INTO applications VALUES($1)", [priorApp]);
    const version = await seedVersion("ae_reset", "confirmed", priorApp);
    await expect(recordBrowserWorkerCredentialOutcome(request, requestId, { versionId: version, outcome: "invalid_password" })).rejects.toMatchObject({ status: 409 });
    await getBrowserWorkerCredential(request, requestId, origin);
    await expect(recordBrowserWorkerCredentialOutcome(request, requestId, { versionId: version, outcome: "invalid_password" }))
      .resolves.toEqual({ versionId: version, state: "invalid" });
  });
  it("returns a controlled conflict if pruning deletes the version before retrieval audit", async () => {
    const version = await seedVersion("ae_login", "confirmed");
    state.beforeAudit = async () => { await state.client!.query("DELETE FROM candidate_employer_credential_versions WHERE id=$1",[version]); };
    await expect(getBrowserWorkerCredential(request, requestId, origin)).rejects.toMatchObject({ status:409 });
  });
  it("refuses credential retrieval outside the current leased portal", async () => {
    await expect(getBrowserWorkerCredential(request, requestId, "https://other.example.test")).rejects.toMatchObject({ status: 403 });
  });
  it("does not invalidate another candidate's version even with retrieval evidence for the prior binding", async () => {
    const version = await seedVersion("ae_login", "confirmed");
    await getBrowserWorkerCredential(request, requestId, origin);
    const other = randomUUID(); await state.client!.query("INSERT INTO candidates VALUES($1)", [other]);
    await state.client!.query("UPDATE candidate_employer_credential_versions SET candidate_id=$2 WHERE id=$1", [version,other]);
    await expect(recordBrowserWorkerCredentialOutcome(request, requestId, { versionId: version, outcome: "invalid_password" })).rejects.toMatchObject({ status: 409 });
    expect((await state.client!.query("SELECT state FROM candidate_employer_credential_versions WHERE id=$1", [version])).rows[0].state).toBe("confirmed");
  });
  it("does not invalidate an unreturned version, another candidate/site or CAPTCHA/timeout outcomes", async () => {
    const version = await seedVersion("ae_login", "confirmed");
    for (const outcome of ["captcha_required", "timeout"]) await expect(recordBrowserWorkerCredentialOutcome(request, requestId, { versionId: version, outcome })).rejects.toMatchObject({ status: 400 });
    await expect(recordBrowserWorkerCredentialOutcome(request, requestId, { versionId: version, outcome: "invalid_password" })).rejects.toMatchObject({ status: 409 });
    await getBrowserWorkerCredential(request, requestId, origin);
    await state.client!.query("UPDATE candidate_employer_credential_versions SET portal_origin='https://other.example.test' WHERE id=$1", [version]);
    await expect(recordBrowserWorkerCredentialOutcome(request, requestId, { versionId: version, outcome: "invalid_password" })).rejects.toMatchObject({ status: 409 });
    expect((await state.client!.query("SELECT state FROM candidate_employer_credential_versions WHERE id=$1", [version])).rows[0].state).toBe("confirmed");
  });
});
