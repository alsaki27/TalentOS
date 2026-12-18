import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ client: null as any, job: {} as Record<string, unknown> }));
vi.mock("@/server/db/neon", () => ({
  query: async (s: string, v: unknown[] = []) => (await state.client.query(s, v)).rows,
  queryOne: async (s: string, v: unknown[] = []) => {
    if (s.startsWith("SELECT q.* FROM browser_worker_queue_jobs q")) return state.job;
    return (await state.client.query(s, v)).rows[0] ?? null;
  },
  sql: vi.fn(),
}));
vi.mock("@/server/security/secretCrypto", () => ({
  isEncryptionAvailable: () => true,
  encryptSecret: async (value: string) => `enc:${Buffer.from(value).toString("base64url")}`,
  decryptSecret: async (value: string) => Buffer.from(value.slice(4), "base64url").toString("utf8"),
}));
import { captureAeEmployerCredential, recordAeCredentialOutcome } from "@/server/services/employerCredentialAssistService";
import { getBrowserWorkerCredential, recordBrowserWorkerCredentialOutcome } from "@/server/services/browserWorkerQueueService";

const url = process.env.AI_APPLY_TICKET_TEST_DB;
const local = !!url && new URL(url).hostname === "127.0.0.1";
const GREENHOUSE = "https://boards.greenhouse.io";

describe.skipIf(!local)("ticketless AE credentials (loopback PostgreSQL, fake crypto)", () => {
  const schema = "ticketless_" + randomUUID().replaceAll("-", "");
  const candidate = randomUUID(), otherCandidate = randomUUID(), worker = randomUUID(), application = randomUUID();
  const requestId = randomUUID(), actor = randomUUID();
  const workerRequest = new Request("https://talentos.test/credential", { headers: {
    Authorization: "Bearer tbwq_" + "a".repeat(64), "X-Browser-Worker-Lease": "tblq_" + "b".repeat(64) } });
  const enc = (value: string) => `enc:${Buffer.from(value).toString("base64url")}`;
  const capture = (extra: Record<string, unknown> = {}) => captureAeEmployerCredential({
    candidateId: candidate, portalOrigin: GREENHOUSE, loginEmail: "Person@Example.test", password: "synthetic-ticketless-pass",
    source: "ae_signup", idempotencyKey: randomUUID(), actorUserId: actor, ...extra } as any);

  beforeAll(async () => {
    state.client = new Client({ connectionString: url }); await state.client.connect();
    await state.client.query(`CREATE SCHEMA ${schema}; SET search_path=${schema};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY); CREATE TABLE extension_api_keys(id uuid PRIMARY KEY);
      CREATE TABLE candidates(id uuid PRIMARY KEY,status text NOT NULL DEFAULT 'active',email text,account_email text);
      CREATE TABLE applications(id uuid PRIMARY KEY,candidate_id uuid);
      CREATE TABLE browser_worker_queue_workers(id uuid PRIMARY KEY);
      CREATE TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY,application_id uuid,queue_lane text,job_url text,created_at timestamptz DEFAULT now());
      CREATE TABLE candidate_application_facts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),candidate_id uuid,job_id uuid,section text,question_key text,
        value_kind text,disposition text,source_kind text,review_state text,expires_at timestamptz,answer_value jsonb,revision int DEFAULT 1);`);
    for (const file of ["163_candidate_employer_account_ledger", "168_candidate_employer_credentials", "171_ae_employer_credential_versions", "177_employer_account_recovery"])
      await state.client.query(await readFile("sql/neon_fixes/" + file + ".sql", "utf8"));
    const migration = await readFile("sql/neon_fixes/196_ticketless_credentials.sql", "utf8");
    await state.client.query(migration);
    await state.client.query(migration); // idempotent: applied twice
    await state.client.query("INSERT INTO profiles VALUES($1)", [actor]);
    await state.client.query("INSERT INTO candidates(id,email) VALUES($1,'person@example.test'),($2,'someone.else@example.test')", [candidate, otherCandidate]);
    await state.client.query("INSERT INTO applications VALUES($1,$2)", [application, candidate]);
    await state.client.query("INSERT INTO browser_worker_queue_workers VALUES($1)", [worker]);
    await state.client.query("INSERT INTO browser_worker_queue_jobs(id,application_id,queue_lane,job_url) VALUES($1,$2,'ai_apply',$3)", [requestId, application, GREENHOUSE + "/jobs/1"]);
    state.job = { id: requestId, candidate_id: candidate, application_id: application, worker_id: worker,
      queue_lane: "ai_apply", job_url: GREENHOUSE + "/jobs/1", lease_expires_at: new Date(Date.now() + 60_000).toISOString() };
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
  });
  beforeEach(async () => {
    vi.stubEnv("EXTENSION_TICKETLESS_CREDENTIALS_ENABLED", "true");
    vi.stubEnv("ACCOUNT_RECOVERY_ORIGINS", GREENHOUSE + ",https://www.linkedin.com,https://www.indeed.com");
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", "[]");
    await state.client.query("DELETE FROM candidate_employer_credential_version_events; DELETE FROM candidate_employer_credential_versions; DELETE FROM candidate_employer_credentials");
  });
  afterAll(async () => {
    if (state.client) { await state.client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await state.client.end(); }
    vi.unstubAllEnvs();
  });

  it("migration 196 allows NULL application_id only for ae_signup and ae_login", async () => {
    const insert = (source: string, app: string | null, actorCol: "u" | "w") => state.client.query(
      `INSERT INTO candidate_employer_credential_versions(candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,created_by_user_id,created_by_worker_id,worker_request_id,idempotency_key)
       VALUES($1,$2,$3,'person@example.test','enc:x',$4,'pending',$5,$6,$7,$8)`,
      [candidate, app, GREENHOUSE, source, actorCol === "u" ? actor : null, actorCol === "w" ? worker : null, actorCol === "w" ? requestId : null, randomUUID()]);
    await insert("ae_signup", null, "u"); await insert("ae_login", null, "u");
    await expect(insert("ae_reset", null, "u")).rejects.toThrow(/application_required/);
    await expect(insert("worker_signup", null, "w")).rejects.toThrow(/application_required/);
    await expect(insert("worker_reset", null, "w")).rejects.toThrow(/application_required|source_check/);
    await insert("ae_reset", application, "u");
    await expect(state.client.query(`INSERT INTO candidate_employer_credential_version_events(version_id,candidate_id,application_id,actor_worker_id,worker_request_id,action)
      SELECT id,candidate_id,NULL,$1,$2,'credential_captured' FROM candidate_employer_credential_versions LIMIT 1`, [worker, requestId])).rejects.toThrow(/application_required/);
  });

  it("a ticketless AE sign-up stores a pending version with no ticket and an audit event", async () => {
    const result = await capture();
    expect(result.state).toBe("pending");
    const row = (await state.client.query("SELECT application_id,portal_origin,login_email,encrypted_password,source,state,created_by_user_id FROM candidate_employer_credential_versions WHERE id=$1", [result.versionId])).rows[0];
    expect(row).toEqual({ application_id: null, portal_origin: GREENHOUSE, login_email: "person@example.test",
      encrypted_password: enc("synthetic-ticketless-pass"), source: "ae_signup", state: "pending", created_by_user_id: actor });
    const events = await state.client.query("SELECT application_id,actor_user_id,action FROM candidate_employer_credential_version_events WHERE version_id=$1", [result.versionId]);
    expect(events.rows).toEqual([{ application_id: null, actor_user_id: actor, action: "credential_captured" }]);
  });

  it("is idempotent for the same key and refuses a conflicting key reuse on another ticket", async () => {
    const key = randomUUID();
    const first = await capture({ idempotencyKey: key });
    expect((await capture({ idempotencyKey: key })).versionId).toBe(first.versionId);
    await expect(capture({ idempotencyKey: key, applicationId: application })).rejects.toMatchObject({ code: "capture_conflict" });
  });

  it("the worker read for the same candidate and site returns the ticketless credential, and a worker outcome confirms it", async () => {
    const saved = await capture();
    const read = await getBrowserWorkerCredential(workerRequest, requestId, GREENHOUSE);
    expect(read.credential).toMatchObject({ portalOrigin: GREENHOUSE, loginEmail: "person@example.test", password: "synthetic-ticketless-pass",
      state: "pending", versionId: saved.versionId, source: "ae_signup" });
    // The autofill audit uses the worker's leased ticket, so the worker outcome can follow.
    const audit = await state.client.query("SELECT application_id,actor_worker_id FROM candidate_employer_credential_version_events WHERE version_id=$1 AND action='credential_autofilled'", [saved.versionId]);
    expect(audit.rows).toEqual([{ application_id: application, actor_worker_id: worker }]);
    expect(await recordBrowserWorkerCredentialOutcome(workerRequest, requestId, { versionId: saved.versionId, outcome: "worked" }))
      .toEqual({ versionId: saved.versionId, state: "confirmed" });
  });

  it("a different candidate on the same site does not see it", async () => {
    await capture();
    state.job = { ...state.job, candidate_id: otherCandidate };
    try { expect((await getBrowserWorkerCredential(workerRequest, requestId, GREENHOUSE)).credential).toBeNull(); }
    finally { state.job = { ...state.job, candidate_id: candidate }; }
  });

  it("an AE outcome without a ticket confirms the version, and cannot touch a ticket-bound version", async () => {
    const saved = await capture();
    await expect(recordAeCredentialOutcome({ candidateId: candidate, portalOrigin: GREENHOUSE, versionId: saved.versionId, outcome: "worked", actorUserId: actor }))
      .resolves.toEqual({ versionId: saved.versionId, state: "confirmed", attestation: "ae_confirmed" });
    expect((await state.client.query("SELECT state,confirmed_at IS NOT NULL AS confirmed FROM candidate_employer_credential_versions WHERE id=$1", [saved.versionId])).rows[0])
      .toEqual({ state: "confirmed", confirmed: true });
    const events = await state.client.query("SELECT action,application_id FROM candidate_employer_credential_version_events WHERE version_id=$1 ORDER BY action", [saved.versionId]);
    expect(events.rows).toEqual([{ action: "credential_captured", application_id: null }, { action: "credential_promoted", application_id: null }]);

    const bound = await capture({ applicationId: application });
    await expect(recordAeCredentialOutcome({ candidateId: candidate, portalOrigin: GREENHOUSE, versionId: bound.versionId, outcome: "worked", actorUserId: actor }))
      .rejects.toMatchObject({ code: "credential_state_conflict" });
  });

  it("refuses LinkedIn and Indeed origins, a mismatched email, a ticketless reset and an unlisted ATS origin", async () => {
    for (const origin of ["https://www.linkedin.com", "https://www.indeed.com"]) {
      await expect(capture({ portalOrigin: origin })).rejects.toMatchObject({ code: "portal_excluded" });
      await expect(recordAeCredentialOutcome({ candidateId: candidate, portalOrigin: origin, versionId: randomUUID(), outcome: "worked", actorUserId: actor }))
        .rejects.toMatchObject({ code: "portal_excluded" });
    }
    await expect(capture({ loginEmail: "other@example.test" })).rejects.toMatchObject({ code: "email_mismatch", status: 422 });
    await expect(capture({ source: "ae_reset" })).rejects.toMatchObject({ code: "application_required" });
    await expect(capture({ portalOrigin: "https://jobs.lever.co" })).rejects.toMatchObject({ code: "origin_not_allowed" });
    // An approved alias fact is accepted for ticket-bound capture only; ticketless needs the profile email itself.
    await state.client.query(`INSERT INTO candidate_application_facts(candidate_id,section,question_key,value_kind,disposition,source_kind,review_state,answer_value)
      VALUES($1,'Employer account','employer portal login email alias','text','known','candidate_attested','approved','"alias@example.test"')`, [candidate]);
    await expect(capture({ loginEmail: "alias@example.test" })).rejects.toMatchObject({ code: "email_mismatch" });
    expect((await state.client.query("SELECT count(*)::int n FROM candidate_employer_credential_versions")).rows[0].n).toBe(0);
  });

  it("an inactive candidate has no approved email, and the feature stays off by default", async () => {
    await state.client.query("UPDATE candidates SET status='inactive' WHERE id=$1", [candidate]);
    try { await expect(capture()).rejects.toMatchObject({ code: "email_mismatch" }); }
    finally { await state.client.query("UPDATE candidates SET status='active' WHERE id=$1", [candidate]); }
    vi.stubEnv("EXTENSION_TICKETLESS_CREDENTIALS_ENABLED", "false");
    await expect(capture()).rejects.toMatchObject({ code: "application_required" });
  });

  it("ticket-bound capture keeps working: pinned origin, alias facts allowed, application stored", async () => {
    vi.stubEnv("EXTENSION_TICKETLESS_CREDENTIALS_ENABLED", "false");
    const saved = await capture({ applicationId: application, loginEmail: "person@example.test" });
    expect((await state.client.query("SELECT application_id FROM candidate_employer_credential_versions WHERE id=$1", [saved.versionId])).rows[0].application_id).toBe(application);
    await expect(capture({ applicationId: application, portalOrigin: "https://jobs.lever.co" })).rejects.toMatchObject({ code: "origin_mismatch" });
    await state.client.query(`INSERT INTO candidate_application_facts(candidate_id,section,question_key,value_kind,disposition,source_kind,review_state,answer_value)
      VALUES($1,'Employer account','employer portal login email alias','text','known','candidate_attested','approved','"alias@example.test"')`, [candidate]);
    await expect(capture({ applicationId: application, loginEmail: "alias@example.test" })).resolves.toMatchObject({ state: "pending" });
    await state.client.query("DELETE FROM candidate_application_facts");
  });
});
