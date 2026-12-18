import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { pruneEmployerCredentialHistorySql } from "@/server/services/employerCredentialHistory";

const workerServiceDb = vi.hoisted(() => ({ client: null as any, job: null as any, failLegacyMirror: false, failPrune: false }));
vi.mock("@/server/db/neon", () => ({
  query: async (text: string, params: unknown[] = []) => {
    if (workerServiceDb.failPrune && text.includes("WITH ranked AS")) throw new Error("synthetic credential prune failure");
    const result = await workerServiceDb.client.query(text, params);
    return result.rows;
  },
  queryOne: async (text: string, params: unknown[] = []) => {
    if (text.includes("information_schema.columns")) return { ready: true };
    if (text.includes("FROM browser_worker_queue_jobs q")) return workerServiceDb.job;
    if (workerServiceDb.failLegacyMirror && text.includes("ledger_event")) throw new Error("synthetic legacy mirror failure");
    const result = await workerServiceDb.client.query(text, params);
    return result.rows[0] ?? null;
  },
  sql: () => { throw new Error("unexpected SQL transaction in credential save test"); },
}));
vi.mock("@/server/security/secretCrypto", () => ({
  isEncryptionAvailable: () => true,
  encryptSecret: async (value: string) => `enc:${Buffer.from(value).toString("base64url")}`,
  decryptSecret: async (value: string) => Buffer.from(value.slice(4), "base64url").toString("utf8"),
}));
vi.mock("@/server/services/automationControls", () => ({
  isAiApplyPaused: async () => false,
  refreshAutomationSnapshot: async () => undefined,
}));

let saveBrowserWorkerCredential: typeof import("@/server/services/browserWorkerQueueService").saveBrowserWorkerCredential;
let getBrowserWorkerCredential: typeof import("@/server/services/browserWorkerQueueService").getBrowserWorkerCredential;

const url = process.env.AI_APPLY_TICKET_TEST_DB;
const suite = url && ["127.0.0.1","localhost"].includes(new URL(url).hostname) ? describe : describe.skip;

suite("employer credential migration on disposable local Postgres", () => {
  const schema = `employer_credential_${randomUUID().replaceAll("-", "")}`;
  let db: Client;
  const candidate = randomUUID(), worker = randomUUID(), request = randomUUID(), application = randomUUID(), actor = randomUUID();
  let connected = false;

  beforeAll(async () => {
    db = new Client({ connectionString: url });
    await db.connect();
    connected = true;
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET search_path=${schema};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY);
      CREATE TABLE extension_api_keys(id uuid PRIMARY KEY);
      CREATE TABLE candidates(id uuid PRIMARY KEY);
      CREATE TABLE applications(id uuid PRIMARY KEY);
      CREATE TABLE browser_worker_queue_workers(id uuid PRIMARY KEY);
      CREATE TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY);
    `);
    await db.query(await readFile("sql/neon_fixes/163_candidate_employer_account_ledger.sql", "utf8"));
    await db.query(await readFile("sql/neon_fixes/168_candidate_employer_credentials.sql", "utf8"));
    const migration171=await readFile("sql/neon_fixes/171_ae_employer_credential_versions.sql", "utf8");
    await db.query(migration171);
    await db.query(migration171);
    await db.query("INSERT INTO candidates VALUES($1)",[candidate]);
    await db.query("INSERT INTO applications VALUES($1)",[application]);
    await db.query("INSERT INTO profiles VALUES($1)",[actor]);
    await db.query("INSERT INTO browser_worker_queue_workers VALUES($1)",[worker]);
    await db.query("INSERT INTO browser_worker_queue_jobs VALUES($1)",[request]);
    workerServiceDb.client = db;
    ({ saveBrowserWorkerCredential, getBrowserWorkerCredential } = await import("@/server/services/browserWorkerQueueService"));
  });

  afterAll(async () => {
    if (!connected) return;
    await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await db.end();
    vi.unstubAllEnvs();
  });

  it("stores pending ciphertext without a confirmed account, then records explicit signup confirmation", async () => {
    await db.query(`INSERT INTO candidate_employer_credentials
      (candidate_id,portal_origin,login_email,encrypted_password,state,created_by_worker_id)
      VALUES($1,'https://jobs.example.test','candidate@example.test','enc:synthetic-ciphertext','pending',$2)`,[candidate,worker]);
    let stored = (await db.query("SELECT encrypted_password,state,confirmed_at FROM candidate_employer_credentials WHERE candidate_id=$1",[candidate])).rows[0];
    expect(stored).toEqual({ encrypted_password: "enc:synthetic-ciphertext", state: "pending", confirmed_at: null });
    await expect(db.query(`INSERT INTO candidate_employer_credentials
      (candidate_id,portal_origin,login_email,encrypted_password,state,created_by_worker_id)
      VALUES($1,'https://other.example.test','candidate@example.test','synthetic-password','pending',$2)`,[candidate,worker]))
      .rejects.toThrow();
    await db.query(`UPDATE candidate_employer_credentials SET state='confirmed',confirmed_at=now()
      WHERE candidate_id=$1 AND portal_origin='https://jobs.example.test'`,[candidate]);
    stored = (await db.query("SELECT encrypted_password,state,confirmed_at FROM candidate_employer_credentials WHERE candidate_id=$1",[candidate])).rows[0];
    expect(stored.encrypted_password).toBe("enc:synthetic-ciphertext");
    expect(stored.state).toBe("confirmed");
    expect(stored.confirmed_at).toBeTruthy();
  });

  it("preserves confirmed credentials and caps encrypted history at three", async()=>{
    await db.query("INSERT INTO candidate_employer_credential_versions(candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,created_by_user_id,idempotency_key,confirmed_at) VALUES($1,$2,'https://jobs.example.test','candidate@example.test','enc:known-good','worker_signup','confirmed',$3,$4,now())",[candidate,application,actor,randomUUID()]);
    for(let i=0;i<4;i++) await db.query("INSERT INTO candidate_employer_credential_versions(candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,created_by_user_id,idempotency_key,created_at) VALUES($1,$2,'https://jobs.example.test','candidate@example.test',$3,'ae_reset','pending',$4,$5,now()+($6::int*interval '1 second'))",[candidate,application,"enc:pending-"+i,actor,randomUUID(),i+1]);
    const good=(await db.query("SELECT encrypted_password,state FROM candidate_employer_credential_versions WHERE candidate_id=$1 AND source='worker_signup'",[candidate])).rows[0];
    expect(good).toEqual({encrypted_password:"enc:known-good",state:"confirmed"});
    await db.query(pruneEmployerCredentialHistorySql,[candidate,"https://jobs.example.test"]);
    const count=await db.query("SELECT count(*)::int AS n FROM candidate_employer_credential_versions WHERE candidate_id=$1 AND portal_origin='https://jobs.example.test'",[candidate]);
    expect(count.rows[0].n).toBe(3);
    const survivor=(await db.query("SELECT encrypted_password,state FROM candidate_employer_credential_versions WHERE candidate_id=$1 AND source='worker_signup'",[candidate])).rows[0];
    expect(survivor).toEqual({encrypted_password:"enc:known-good",state:"confirmed"});
    const pending=(await db.query("SELECT encrypted_password FROM candidate_employer_credential_versions WHERE candidate_id=$1 AND state='pending' ORDER BY created_at",[candidate])).rows.map(row=>row.encrypted_password);
    expect(pending).toEqual(["enc:pending-2","enc:pending-3"]);
    const plaintext=await db.query("SELECT count(*)::int AS n FROM candidate_employer_credential_versions WHERE encrypted_password NOT LIKE 'enc:%'");
    expect(plaintext.rows[0].n).toBe(0);
  });

  async function saveForTicket(ticket: { candidate: string; worker: string; request: string; application: string }, password: string, signupConfirmed: boolean) {
    workerServiceDb.job = { id: ticket.request, application_id: ticket.application, candidate_id: ticket.candidate,
      worker_id: ticket.worker, queue_lane: "ai_apply", job_url: "https://jobs.example.test/role" };
    const request = new Request("https://talentos.example.test/credential", { headers: {
      Authorization: `Bearer tbwq_${"a".repeat(64)}`, "X-Browser-Worker-Lease": `tblq_${"b".repeat(64)}`,
    } });
    return saveBrowserWorkerCredential(request, ticket.request, { portalOrigin: "https://jobs.example.test",
      loginEmail: "candidate@example.test", password, signupConfirmed });
  }

  async function createTicket() {
    const ticket = { candidate: randomUUID(), worker: randomUUID(), request: randomUUID(), application: randomUUID() };
    await db.query("INSERT INTO candidates VALUES($1)", [ticket.candidate]);
    await db.query("INSERT INTO applications VALUES($1)", [ticket.application]);
    await db.query("INSERT INTO browser_worker_queue_workers VALUES($1)", [ticket.worker]);
    await db.query("INSERT INTO browser_worker_queue_jobs VALUES($1)", [ticket.request]);
    return ticket;
  }

  it("a pending worker save never overwrites a confirmed credential and never claims account creation", async () => {
    const ticket = await createTicket();
    await db.query(`INSERT INTO candidate_employer_credentials
      (candidate_id,portal_origin,login_email,encrypted_password,state,confirmed_at,created_by_worker_id)
      VALUES($1,'https://jobs.example.test','candidate@example.test','enc:known-confirmed','confirmed',now(),$2)`,
      [ticket.candidate, ticket.worker]);
    const result = await saveForTicket(ticket, "synthetic-pending-password", false);
    expect(result).toEqual({ saved: true, state: "pending", accountCreated: false });
    const legacy = await db.query("SELECT encrypted_password,state FROM candidate_employer_credentials WHERE candidate_id=$1", [ticket.candidate]);
    expect(legacy.rows).toEqual([{ encrypted_password: "enc:known-confirmed", state: "confirmed" }]);
    const version = await db.query(`SELECT application_id,portal_origin,login_email,encrypted_password,source,state,
        created_by_worker_id,worker_request_id FROM candidate_employer_credential_versions WHERE candidate_id=$1`, [ticket.candidate]);
    expect(version.rows).toEqual([{ application_id: ticket.application, portal_origin: "https://jobs.example.test",
      login_email: "candidate@example.test", encrypted_password: `enc:${Buffer.from("synthetic-pending-password").toString("base64url")}`,
      source: "worker_signup", state: "pending", created_by_worker_id: ticket.worker, worker_request_id: ticket.request }]);
    const event = await db.query(`SELECT action FROM candidate_employer_credential_version_events
      WHERE candidate_id=$1 AND worker_request_id=$2`, [ticket.candidate, ticket.request]);
    expect(event.rows).toEqual([{ action: "credential_captured" }]);
  });

  it("worker signup creates a pending version that signupConfirmed promotes", async () => {
    const ticket = await createTicket();
    const pending = await saveForTicket(ticket, "synthetic-worker-password", false);
    expect(pending).toEqual({ saved: true, state: "pending", accountCreated: false });
    const confirmed = await saveForTicket(ticket, "synthetic-worker-password", true);
    expect(confirmed).toEqual({ saved: true, state: "confirmed", accountCreated: true });
    const version = await db.query(`SELECT state,confirmed_at FROM candidate_employer_credential_versions
      WHERE candidate_id=$1 AND application_id=$2 AND source='worker_signup'`, [ticket.candidate, ticket.application]);
    expect(version.rows).toHaveLength(1);
    expect(version.rows[0].state).toBe("confirmed");
    expect(version.rows[0].confirmed_at).toBeTruthy();
    const events = await db.query(`SELECT action FROM candidate_employer_credential_version_events
      WHERE candidate_id=$1 AND worker_request_id=$2 ORDER BY occurred_at,action`, [ticket.candidate, ticket.request]);
    expect(events.rows.map((row: { action: string }) => row.action).sort()).toEqual(["credential_captured", "credential_promoted"]);
    const legacy = await db.query("SELECT encrypted_password,state FROM candidate_employer_credentials WHERE candidate_id=$1", [ticket.candidate]);
    expect(legacy.rows).toEqual([{ encrypted_password: `enc:${Buffer.from("synthetic-worker-password").toString("base64url")}`, state: "confirmed" }]);
  });

  it("supersedes older pending worker passwords and retrieves the confirmed retry", async () => {
    const ticket = await createTicket();
    const firstRejectedPassword = "synthetic-first-rejected-password";
    const successfulRetryPassword = "synthetic-successful-retry-password";
    await saveForTicket(ticket, firstRejectedPassword, false);
    await db.query(`UPDATE candidate_employer_credential_versions SET created_at=now()-interval '1 minute'
      WHERE candidate_id=$1 AND portal_origin='https://jobs.example.test' AND source='worker_signup'`, [ticket.candidate]);
    await saveForTicket(ticket, successfulRetryPassword, false);
    await db.query(`UPDATE candidate_employer_credential_versions SET created_at=now()
      WHERE candidate_id=$1 AND portal_origin='https://jobs.example.test' AND source='worker_signup'
        AND encrypted_password=$2`, [ticket.candidate, `enc:${Buffer.from(successfulRetryPassword).toString("base64url")}`]);

    const earlierApplication = randomUUID(), earlierRequest = randomUUID();
    await db.query("INSERT INTO applications VALUES($1)", [earlierApplication]);
    await db.query("INSERT INTO browser_worker_queue_jobs VALUES($1)", [earlierRequest]);
    await db.query(`INSERT INTO candidate_employer_credential_versions
      (candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,
       created_by_worker_id,worker_request_id,idempotency_key,created_at)
      VALUES($1,$2,'https://jobs.example.test','candidate@example.test','enc:other-ticket-password',
        'worker_signup','pending',$3,$4,$5,now()-interval '2 minutes')`,
      [ticket.candidate,earlierApplication,ticket.worker,earlierRequest,randomUUID()]);

    const unrelated = await createTicket();
    await saveForTicket(unrelated, "synthetic-other-candidate-password", false);
    await db.query(`INSERT INTO candidate_employer_credential_versions
      (candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,
       created_by_worker_id,worker_request_id,idempotency_key)
      VALUES($1,$2,'https://other.example.test','candidate@example.test','enc:other-site-password',
        'worker_signup','pending',$3,$4,$5)`, [ticket.candidate,ticket.application,ticket.worker,ticket.request,randomUUID()]);

    const confirmed = await saveForTicket(ticket, successfulRetryPassword, true);
    expect(confirmed).toEqual({ saved: true, state: "confirmed", accountCreated: true });
    const versions = await db.query(`SELECT encrypted_password,state FROM candidate_employer_credential_versions
      WHERE candidate_id=$1 AND portal_origin='https://jobs.example.test' AND source='worker_signup'
      ORDER BY created_at,id`, [ticket.candidate]);
    expect(versions.rows).toEqual([
      { encrypted_password: "enc:other-ticket-password", state: "superseded" },
      { encrypted_password: `enc:${Buffer.from(firstRejectedPassword).toString("base64url")}`, state: "superseded" },
      { encrypted_password: `enc:${Buffer.from(successfulRetryPassword).toString("base64url")}`, state: "confirmed" },
    ]);
    const unrelatedCandidate = await db.query(`SELECT state FROM candidate_employer_credential_versions
      WHERE candidate_id=$1 AND source='worker_signup'`, [unrelated.candidate]);
    expect(unrelatedCandidate.rows).toEqual([{ state: "pending" }]);
    const unrelatedSite = await db.query(`SELECT state FROM candidate_employer_credential_versions
      WHERE candidate_id=$1 AND portal_origin='https://other.example.test' AND source='worker_signup'`, [ticket.candidate]);
    expect(unrelatedSite.rows).toEqual([{ state: "pending" }]);

    const request = new Request("https://talentos.example.test/credential", { headers: {
      Authorization: `Bearer tbwq_${"a".repeat(64)}`, "X-Browser-Worker-Lease": `tblq_${"b".repeat(64)}`,
    } });
    const lookup = await getBrowserWorkerCredential(request, ticket.request, "https://jobs.example.test");
    expect(lookup.credential).toMatchObject({
      loginEmail: "candidate@example.test", password: successfulRetryPassword, state: "confirmed", accountCreated: true,
    });
    const promotedAudit = await db.query(`SELECT action FROM candidate_employer_credential_version_events e
      JOIN candidate_employer_credential_versions v ON v.id=e.version_id
      WHERE v.candidate_id=$1 AND v.encrypted_password=$2 ORDER BY e.occurred_at,e.action`,
      [ticket.candidate, `enc:${Buffer.from(successfulRetryPassword).toString("base64url")}`]);
    expect(promotedAudit.rows.map((row: { action: string }) => row.action).sort())
      .toEqual(["credential_autofilled", "credential_captured", "credential_promoted"]);
    const staleAudit = await db.query(`SELECT action FROM candidate_employer_credential_version_events e
      JOIN candidate_employer_credential_versions v ON v.id=e.version_id
      WHERE v.candidate_id=$1 AND v.encrypted_password=$2 ORDER BY e.occurred_at,e.action`,
      [ticket.candidate, `enc:${Buffer.from(firstRejectedPassword).toString("base64url")}`]);
    expect(staleAudit.rows.map((row: { action: string }) => row.action).sort())
      .toEqual(["credential_captured", "credential_invalidated"]);
  });

  it("does not supersede a worker password bound to another login email at the same site", async () => {
    const ticket=await createTicket();
    await saveForTicket(ticket,"synthetic-current-account-password",false);
    await db.query(`INSERT INTO candidate_employer_credential_versions
      (candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,
       created_by_worker_id,worker_request_id,idempotency_key)
      VALUES($1,$2,'https://jobs.example.test','other-email@example.test','enc:synthetic-other-email-password',
        'worker_signup','pending',$3,$4,$5)`,[ticket.candidate,ticket.application,ticket.worker,ticket.request,randomUUID()]);

    await saveForTicket(ticket,"synthetic-current-account-password",true);
    const scoped=await db.query(`SELECT login_email,state FROM candidate_employer_credential_versions
      WHERE candidate_id=$1 AND portal_origin='https://jobs.example.test' AND source='worker_signup'
      ORDER BY login_email`,[ticket.candidate]);
    expect(scoped.rows).toEqual([
      {login_email:"candidate@example.test",state:"confirmed"},
      {login_email:"other-email@example.test",state:"pending"},
    ]);
  });

  it("confirms AE and worker versions together, updates the legacy mirror, and prunes old confirmed versions", async () => {
    const ticket = await createTicket();
    await db.query(`INSERT INTO candidate_employer_credentials
      (candidate_id,portal_origin,login_email,encrypted_password,state,created_by_worker_id)
      VALUES($1,'https://jobs.example.test','candidate@example.test','enc:old-pending','pending',$2)`,
      [ticket.candidate,ticket.worker]);
    for (const source of ["ae_signup","ae_reset","ae_login"] as const) {
      await db.query(`INSERT INTO candidate_employer_credential_versions
        (candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,
         created_by_worker_id,worker_request_id,idempotency_key)
        VALUES($1,$2,'https://jobs.example.test','candidate@example.test','enc:synthetic-ae','${source}','pending',$3,$4,$5)`,
        [ticket.candidate,ticket.application,ticket.worker,ticket.request,randomUUID()]);
    }
    await db.query(`INSERT INTO candidate_employer_credential_versions
      (candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,
       created_by_worker_id,worker_request_id,idempotency_key)
      VALUES($1,$2,'https://jobs.example.test','candidate@example.test','enc:synthetic-worker','worker_signup','pending',$3,$4,$5)`,
      [ticket.candidate,ticket.application,ticket.worker,ticket.request,randomUUID()]);

    const result = await saveForTicket(ticket,"synthetic-confirmed-password",true);
    expect(result).toEqual({ saved: true, state: "confirmed", accountCreated: true });
    const legacy = await db.query("SELECT encrypted_password,state FROM candidate_employer_credentials WHERE candidate_id=$1",[ticket.candidate]);
    expect(legacy.rows).toEqual([{ encrypted_password: `enc:${Buffer.from("synthetic-confirmed-password").toString("base64url")}`, state: "confirmed" }]);
    const versions = await db.query(`SELECT source,state FROM candidate_employer_credential_versions
      WHERE candidate_id=$1 AND portal_origin='https://jobs.example.test'`,[ticket.candidate]);
    expect(versions.rows).toHaveLength(1);
    expect(versions.rows[0].state).toBe("confirmed");
  });

  it("keeps confirmed version lookup safe and repairs the legacy mirror after a mirror failure", async () => {
    const ticket = await createTicket();
    await saveForTicket(ticket,"synthetic-stale-password",false);
    await db.query(`UPDATE candidate_employer_credential_versions SET created_at=now()-interval '1 minute'
      WHERE candidate_id=$1 AND source='worker_signup'`,[ticket.candidate]);
    await saveForTicket(ticket,"synthetic-current-password",false);
    await db.query(`UPDATE candidate_employer_credential_versions SET created_at=now()
      WHERE candidate_id=$1 AND source='worker_signup' AND encrypted_password=$2`,
      [ticket.candidate,`enc:${Buffer.from("synthetic-current-password").toString("base64url")}`]);
    await db.query(`INSERT INTO candidate_employer_credential_versions
      (candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,
       created_by_worker_id,worker_request_id,idempotency_key)
      VALUES($1,$2,'https://jobs.example.test','candidate@example.test',$6,
        'ae_signup','pending',$3,$4,$5)`,[ticket.candidate,ticket.application,ticket.worker,ticket.request,randomUUID(),
          `enc:${Buffer.from("synthetic-current-password").toString("base64url")}`]);

    workerServiceDb.failLegacyMirror=true;
    await expect(saveForTicket(ticket,"synthetic-current-password",true)).rejects.toThrow("synthetic legacy mirror failure");
    workerServiceDb.failLegacyMirror=false;

    const states=await db.query(`SELECT source,encrypted_password,state FROM candidate_employer_credential_versions
      WHERE candidate_id=$1 AND portal_origin='https://jobs.example.test' ORDER BY source,created_at`,[ticket.candidate]);
    expect(states.rows).toEqual([
      { source:"ae_signup",encrypted_password:`enc:${Buffer.from("synthetic-current-password").toString("base64url")}`,state:"confirmed" },
      { source:"worker_signup",encrypted_password:`enc:${Buffer.from("synthetic-stale-password").toString("base64url")}`,state:"superseded" },
      { source:"worker_signup",encrypted_password:`enc:${Buffer.from("synthetic-current-password").toString("base64url")}`,state:"confirmed" },
    ]);

    const request = new Request("https://talentos.example.test/credential", { headers: {
      Authorization: `Bearer tbwq_${"a".repeat(64)}`, "X-Browser-Worker-Lease": `tblq_${"b".repeat(64)}`,
    } });
    await expect(getBrowserWorkerCredential(request,ticket.request,"https://jobs.example.test"))
      .rejects.toMatchObject({ status:409 });

    await expect(saveForTicket(ticket,"synthetic-current-password",true)).resolves.toEqual({ saved:true,state:"confirmed",accountCreated:true });
    const legacy=await db.query("SELECT encrypted_password,state FROM candidate_employer_credentials WHERE candidate_id=$1",[ticket.candidate]);
    expect(legacy.rows).toEqual([{ encrypted_password:`enc:${Buffer.from("synthetic-current-password").toString("base64url")}`,state:"confirmed" }]);
    const lookup=await getBrowserWorkerCredential(request,ticket.request,"https://jobs.example.test");
    expect(lookup.credential).toMatchObject({ password:"synthetic-current-password",state:"confirmed",accountCreated:true });
    const pending=await db.query(`SELECT count(*)::int AS n FROM candidate_employer_credential_versions
      WHERE candidate_id=$1 AND portal_origin='https://jobs.example.test' AND state='pending'`,[ticket.candidate]);
    expect(pending.rows[0].n).toBe(0);
  });

  it("keeps version and mirror confirmation safe and retries pruning after a prune failure", async () => {
    const ticket=await createTicket();
    await saveForTicket(ticket,"synthetic-prune-retry-password",false);
    workerServiceDb.failPrune=true;
    await expect(saveForTicket(ticket,"synthetic-prune-retry-password",true)).rejects.toThrow("synthetic credential prune failure");
    workerServiceDb.failPrune=false;

    const version=await db.query(`SELECT state FROM candidate_employer_credential_versions
      WHERE candidate_id=$1 AND source='worker_signup'`,[ticket.candidate]);
    expect(version.rows).toEqual([{state:"confirmed"}]);
    const mirror=await db.query("SELECT state FROM candidate_employer_credentials WHERE candidate_id=$1",[ticket.candidate]);
    expect(mirror.rows).toEqual([{state:"confirmed"}]);

    const request=new Request("https://talentos.example.test/credential",{headers:{
      Authorization:`Bearer tbwq_${"a".repeat(64)}`,"X-Browser-Worker-Lease":`tblq_${"b".repeat(64)}`,
    }});
    const lookup=await getBrowserWorkerCredential(request,ticket.request,"https://jobs.example.test");
    expect(lookup.credential).toMatchObject({password:"synthetic-prune-retry-password",state:"confirmed",accountCreated:true});
    await expect(saveForTicket(ticket,"synthetic-prune-retry-password",true)).resolves.toEqual({saved:true,state:"confirmed",accountCreated:true});
    const pending=await db.query(`SELECT count(*)::int AS n FROM candidate_employer_credential_versions
      WHERE candidate_id=$1 AND portal_origin='https://jobs.example.test' AND state='pending'`,[ticket.candidate]);
    expect(pending.rows[0].n).toBe(0);
  });
});
