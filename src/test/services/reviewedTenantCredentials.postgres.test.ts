import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getBrowserWorkerCredential, recordBrowserWorkerCredentialOutcome,
  saveBrowserWorkerCredential } from "@/server/services/browserWorkerQueueService";
import { accountVaultKey, reviewedAccountWorkerSql, reviewedLinkedInEmployers } from "@/server/services/reviewedLinkedInEmployers";

const localPostgres = process.env.AI_APPLY_PGLITE_PATH;
const fake = vi.hoisted(() => ({ queryOne: vi.fn(), paused: false, changeEmailOnRead: false }));
vi.mock("@/server/db/neon", () => ({ queryOne: fake.queryOne, query: vi.fn(), sql: vi.fn() }));
vi.mock("@/server/services/automationControls", () => ({
  isAutomationEffectiveCached: () => true, isAiApplyPaused: async () => fake.paused,
  refreshAutomationSnapshot: async () => undefined, dbPilotCandidateIdsCached: () => null,
  dbPilotEnrollmentActiveCached: () => false,
}));
vi.mock("@/server/services/portalProfileResolver", async importOriginal => ({
  ...await importOriginal<typeof import("@/server/services/portalProfileResolver")>(),
  resolveApprovedPortalProfile: async () => ({status:"not_enrolled"}),
}));
let db: { query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  exec(sql: string): Promise<unknown>; close(): Promise<void> };
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const candidate = randomUUID(), app = randomUUID(), job = randomUUID(), worker = randomUUID(), requestId = randomUUID();
const origin = "https://www.linkedin.com", jobUrl = origin + "/jobs/view/9999";
const accountRoute = { version: 1, origin: "https://career5.successfactors.eu", kind: "successfactors",
  tenant: "Bunge", requisition: "47732" } as const;
const portalOrigin = accountRoute.origin, key = accountVaultKey(accountRoute);
const digest = sha(JSON.stringify([app, candidate, job, "v1", jobUrl]));
const loginEmail = "approved@example.test", password = "synthetic-only";
const label = "Skarion Lab - 1 VM HOST", bearer = "tbwq_" + "a".repeat(64), lease = "tblq_" + "b".repeat(64);
const request = new Request("https://app.example.test", { headers: {
  Authorization: "Bearer " + bearer, "X-Browser-Worker-Lease": lease, "X-TalentOS-Account-Route": "reviewed-v1",
} });
const get = (site = portalOrigin as string) => getBrowserWorkerCredential(request, requestId, site);
const save = (signupConfirmed = false, patch = {}) =>
  saveBrowserWorkerCredential(request, requestId, { portalOrigin, loginEmail, password, signupConfirmed, ...patch });
const outcome = (versionId: string, worked = false) =>
  recordBrowserWorkerCredentialOutcome(request, requestId, { versionId, outcome: worked ? "worked" : "invalid_password" });

describe.skipIf(!localPostgres)("reviewed employer credentials on in-memory PostgreSQL", () => {
  beforeAll(async () => {
    const { PGlite } = createRequire(import.meta.url)(localPostgres!);
    db = new PGlite();
    await db.exec(`CREATE TABLE candidates(id uuid PRIMARY KEY, status text, email text, account_email text, name text, phone text, country text);
      CREATE TABLE profiles(user_id uuid PRIMARY KEY);
      CREATE TABLE applications(id uuid PRIMARY KEY);
      CREATE TABLE browser_worker_queue_workers(id uuid PRIMARY KEY, label text, credential_hash text, revoked_at timestamptz,
        lab_controls jsonb, advertised_candidate_ids uuid[], ats_preparation_origins text[], browser_submission_origins text[]);
      CREATE TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY, application_id uuid, candidate_id uuid, job_id uuid,
        worker_id uuid, status text, queue_lane text, profile_version text, job_url text, browser_policy jsonb,
        lease_token_hash text, lease_expires_at timestamptz, portal_profile_id uuid);
      CREATE TABLE browser_handoff_tickets(request_id uuid, park_lease_token_hash text);`);
    // Use the real credential schema, deliberately leaving the legacy vault absent.
    await db.exec(readFileSync("sql/neon_fixes/171_ae_employer_credential_versions.sql", "utf8"));
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ROLLOUT", "all");
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", JSON.stringify([{ origin, portal: "linkedin" }]));
    vi.stubEnv("AI_APPLY_LINKEDIN_EMPLOYER_HANDOFF", "lab1-reviewed-v1");
    vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", "false");
    vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED", "false");
    vi.stubEnv("AI_KEYS_ENCRYPTION_SECRET", randomUUID());
    vi.spyOn(reviewedLinkedInEmployers, "get").mockImplementation(url => url === jobUrl
      ? { digest, landingUrl: "https://jobs.bunge.com/job/1", accountRoute } : undefined);
    fake.queryOne.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.includes("to_regclass('portal_profiles')")) return {ready:true};
      if (sql.includes("FROM browser_worker_queue_jobs q")) {
        // The unrelated application/PDF joins are covered by the queue tests.
        const projection = sql.includes(reviewedAccountWorkerSql)
          ? ", " + reviewedAccountWorkerSql + " AS reviewed_employer_worker" : "";
        sql = `SELECT q.*${projection} FROM browser_worker_queue_jobs q
          JOIN browser_worker_queue_workers w ON q.worker_id=w.id WHERE q.id=$1 AND w.credential_hash=$2
           AND w.revoked_at IS NULL AND q.status='leased' AND q.lease_token_hash=$3 AND q.lease_expires_at>now()`;
      }
      const result = (await db.query(sql, params)).rows[0] ?? null;
      if (fake.changeEmailOnRead && sql.includes("credential_autofilled")) {
        await db.query("UPDATE candidates SET account_email='changed@example.test'");
      }
      return result;
    });
  }, 30000);
  beforeEach(async () => {
    vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED","false");
    vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","false");
    fake.paused = false;
    fake.changeEmailOnRead = false;
    await db.exec("TRUNCATE candidates,applications,browser_worker_queue_workers,browser_worker_queue_jobs,browser_handoff_tickets CASCADE");
    await db.query("INSERT INTO candidates VALUES($1,'active','other@example.test',$2,'Test Example','202-555-0143','US')", [candidate, loginEmail]);
    await db.query("INSERT INTO applications VALUES($1)", [app]);
    await db.query(`INSERT INTO browser_worker_queue_workers VALUES
      ($1,$2,$3,NULL,'{}',ARRAY[$4::uuid],ARRAY[$5],ARRAY[]::text[])`, [worker, label, sha(bearer), candidate, origin]);
    await db.query(`INSERT INTO browser_worker_queue_jobs VALUES
      ($1,$2,$3,$4,$5,'leased','ai_apply','v1',$6,$7,$8,now()+interval '5 minutes',NULL)`,
    [requestId, app, candidate, job, worker, jobUrl, JSON.stringify({ kind: "ats_preparation", portal: "linkedin", origin, jobUrl }), sha(lease)]);
  });
  afterAll(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await db?.close(); });

  it("requires worker and lease authentication and never treats the routing marker as account access", async () => {
    const without = new Request(request);
    without.headers.delete("x-talentos-account-route");
    await expect(getBrowserWorkerCredential(without, requestId, portalOrigin)).rejects.toMatchObject({ status: 403 });
    for (const header of ["authorization", "x-browser-worker-lease"]) {
      const bad = new Request(request);
      bad.headers.set(header, bad.headers.get(header)!.slice(0, -1) + "f");
      await expect(getBrowserWorkerCredential(bad, requestId, portalOrigin)).rejects.toMatchObject({ status: 409 });
    }
    await db.query("UPDATE browser_worker_queue_jobs SET job_url=$1,browser_policy=NULL", ["https://other.example.org/job"]);
    await expect(get("https://other.example.org")).rejects.toMatchObject({ status: 403 });
  });
  it("keeps the reviewed tenant vault available with compatible route and playbook flags, but rejects a portal-managed lease", async () => {
    vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED","verified-external");
    vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","true");
    expect(await get()).toEqual({credential:null,accountState:null});
    expect(await save()).toEqual({saved:true,state:"pending",accountCreated:false});
    expect(await get()).toMatchObject({credential:{portalOrigin,loginEmail,password,state:"pending"}});
    await db.query("UPDATE browser_worker_queue_jobs SET portal_profile_id=$1 WHERE id=$2",[randomUUID(),requestId]);
    await expect(get()).rejects.toMatchObject({status:403});
  });
  it("provides only the approved registration contact to an opted-in new account on this lease", async () => {
    const registration = new Request(request);
    registration.headers.set("x-talentos-registration-contact","profile-v1");
    const contact = () => getBrowserWorkerCredential(registration,requestId,portalOrigin);
    expect(await get()).not.toHaveProperty("registrationContact");
    await db.query("INSERT INTO candidates VALUES($1,'active','other@example.test',$2,'Someone Else','202-555-0123','CA')",
      [randomUUID(),loginEmail]);
    expect(await contact()).toEqual({credential:null,accountState:null,registrationContact:{
      candidateId:candidate,applicationId:app,fullName:"Test Example",phone:"202-555-0143",country:"US",
    }});
    await db.query("UPDATE candidates SET country='unknown' WHERE id=$1",[candidate]);
    expect(await contact()).not.toHaveProperty("registrationContact");
    await db.query("UPDATE candidates SET country='US' WHERE id=$1",[candidate]);
    await save();
    expect(await contact()).not.toHaveProperty("registrationContact");
    fake.paused=true;
    await expect(contact()).rejects.toMatchObject({status:403});
  });
  it("stores only an encrypted tenant version and confirms only the previously captured secret", async () => {
    expect(await get()).toEqual({ credential: null, accountState: null });
    await expect(save(true)).rejects.toMatchObject({ status: 409 });
    expect(await save()).toEqual({ saved: true, state: "pending", accountCreated: false });
    await expect(save()).rejects.toMatchObject({ status: 409 });
    await expect(save(true, { password: "wrong" })).rejects.toMatchObject({ status: 409 });
    expect(await save(true)).toEqual({ saved: true, state: "confirmed", accountCreated: true });
    const record = await get();
    expect(record).toMatchObject({ credential: { portalOrigin, loginEmail, password, accountCreated: true,
      state: "confirmed" }, accountState: "signup_confirmed" });
    expect(JSON.stringify(record)).not.toContain(key);
    const rows = (await db.query("SELECT portal_origin,encrypted_password FROM candidate_employer_credential_versions")).rows;
    expect(rows).toEqual([{ portal_origin: key, encrypted_password: expect.stringMatching(/^enc:/) }]);
    expect(JSON.stringify(rows)).not.toContain(password);
    expect((await db.query("SELECT action FROM candidate_employer_credential_version_events ORDER BY occurred_at")).rows
      .map(row => row.action)).toEqual(["credential_captured","credential_promoted","credential_autofilled"]);
  });
  it("requires prior retrieval on the lease for sign-in outcomes and never reuses a rejected credential", async () => {
    await save();
    const version = String((await db.query("SELECT id FROM candidate_employer_credential_versions")).rows[0].id);
    await expect(outcome(version, true)).rejects.toMatchObject({ status: 409 });
    expect(await get()).toMatchObject({ credential: { state: "pending", versionId: version } });
    expect(await outcome(version, true)).toEqual({ versionId: version, state: "confirmed" });
    expect(await outcome(version)).toEqual({ versionId: version, state: "invalid" });
    await expect(get()).rejects.toMatchObject({ status: 409 });
    await expect(save()).rejects.toMatchObject({ status: 409 });
  });
  it("withholds the response if the approved account changes before disclosure", async () => {
    await save();
    fake.changeEmailOnRead = true;
    await expect(get()).rejects.toMatchObject({ status: 409 });
    await expect(get()).rejects.toMatchObject({ status: 409 });
    await expect(save(true)).rejects.toMatchObject({ status: 403 });
  });
  it("fails closed on parked attempts, submission capabilities, stale posting pins and revoked registrations", async () => {
    await save();
    await db.query("INSERT INTO browser_handoff_tickets VALUES($1,'parked')", [requestId]);
    await expect(get()).rejects.toMatchObject({ status: 403 });
    await db.query("DELETE FROM browser_handoff_tickets");
    await db.query("UPDATE browser_worker_queue_workers SET browser_submission_origins=ARRAY[$1]", [origin]);
    await expect(get()).rejects.toMatchObject({ status: 403 });
    await db.query("UPDATE browser_worker_queue_workers SET browser_submission_origins='{}',ats_preparation_origins='{}'");
    await expect(get()).rejects.toMatchObject({ status: 403 });
    await db.query("UPDATE browser_worker_queue_workers SET ats_preparation_origins=ARRAY[$1]", [origin]);
    await db.query("UPDATE browser_worker_queue_jobs SET application_id=$1", [randomUUID()]);
    await expect(get()).rejects.toMatchObject({ status: 403 });
    await db.query("UPDATE browser_worker_queue_jobs SET application_id=$1,job_id=$2", [app, randomUUID()]);
    await expect(get()).rejects.toMatchObject({ status: 403 });
    await db.query("UPDATE browser_worker_queue_jobs SET job_id=$1", [job]);
    expect((await get()).credential?.loginEmail).toBe(loginEmail);
    await db.query("UPDATE browser_worker_queue_workers SET revoked_at=now()");
    await expect(get()).rejects.toMatchObject({ status: 409 });
  });
  it("rejects a requester-selected site, tenant, source credential, login mismatch and direct vault access", async () => {
    await expect(get(origin)).rejects.toMatchObject({ status: 403 });
    await expect(get(key)).rejects.toMatchObject({ status: 400 });
    await expect(get(portalOrigin + "/careers?company=Other")).rejects.toMatchObject({ status: 400 });
    await expect(save(false, { tenant: "Other" })).rejects.toMatchObject({ status: 400 });
    await expect(save(false, { loginEmail: "other@example.test" })).rejects.toMatchObject({ status: 403 });
    await save();
    for (const foreign of [portalOrigin, accountVaultKey({ ...accountRoute, tenant: "Other" })]) {
      await db.query("UPDATE candidate_employer_credential_versions SET portal_origin=$1", [foreign]);
      expect(await get()).toEqual({ credential: null, accountState: null });
    }
    for (const foreign of [key, portalOrigin]) {
      await db.query("UPDATE browser_worker_queue_jobs SET job_url=$1,browser_policy=NULL", [foreign + "/job"]);
      await expect(get(foreign)).rejects.toMatchObject({ status: expect.any(Number) });
      await expect(outcome(randomUUID())).rejects.toMatchObject({ status: 403 });
    }
  });
  it("checks the lease, lab controls, membership, pause and active worker on every operation", async () => {
    await save();
    const id = (await get()).credential!.versionId;
    fake.paused = true;
    for (const attempt of [() => get(), () => save(true), () => outcome(id)]) {
      await expect(attempt()).rejects.toMatchObject({ status: 403 });
    }
    fake.paused = false;
    await db.query("INSERT INTO browser_worker_queue_workers(id,label) VALUES($1,$2)", [randomUUID(), label.toLowerCase()]);
    await expect(get()).rejects.toMatchObject({ status: 403 });
    await db.query("DELETE FROM browser_worker_queue_workers WHERE id<>$1", [worker]);
    for (const controls of [{ paused: true }, { profiles: { [candidate]: { state: "paused" } } }]) {
      await db.query("UPDATE browser_worker_queue_workers SET lab_controls=$1", [JSON.stringify(controls)]);
      await expect(get()).rejects.toMatchObject({ status: 403 });
    }
    await db.query("UPDATE browser_worker_queue_workers SET lab_controls='{}', advertised_candidate_ids='{}'");
    await expect(get()).rejects.toMatchObject({ status: 403 });
    await db.query("UPDATE browser_worker_queue_workers SET advertised_candidate_ids=ARRAY[$1::uuid]", [candidate]);
    expect((await get()).credential?.versionId).toBe(id);
    await db.query("UPDATE browser_worker_queue_jobs SET profile_version='different'");
    await expect(get()).rejects.toMatchObject({ status: 403 });
    await db.query("UPDATE browser_worker_queue_jobs SET profile_version='v1', lease_expires_at=now()");
    await expect(get()).rejects.toMatchObject({ status: 409 });
  });
});
