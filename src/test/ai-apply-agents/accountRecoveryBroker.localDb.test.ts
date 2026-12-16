import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
// The automation controls default off; these tests exercise the feature itself, so turn the dial on.
vi.mock("@/server/services/automationControls", () => ({
  isAutomationEffective: async () => true,
  isAutomationEnabledIgnoringPause: async () => true,
  isAutomationEffectiveCached: () => true,
  isAiApplyPaused: async () => false,
  refreshAutomationSnapshot: async () => undefined,
  dbPilotCandidateIdsCached: () => null,
  dbPilotEnrollmentActiveCached: () => false,
}));

const dbState = vi.hoisted(() => ({ pool: null as any, jobs: new Map<string, any>(), body: { text: "Reset your password: https://boards.greenhouse.io/reset?fixture=opaque", html: "" } }));

vi.mock("@/server/db/neon", () => ({
  queryOne: async (query: string, params: unknown[] = []) => {
    const result = await dbState.pool.query(query, params);
    return result.rows[0] ?? null;
  },
  sql: () => ({
    transaction: async (input: any) => {
      const client = await dbState.pool.connect();
      try {
        await client.query("BEGIN");
        const tx = { query: (text: string, params: unknown[] = []) => ({ text, params }) };
        const descriptors = typeof input === "function" ? input(tx) : input;
        const results = [];
        for (const item of descriptors ?? []) results.push((await client.query(item.text, item.params)).rows);
        await client.query("COMMIT");
        return results;
      } catch (error) { await client.query("ROLLBACK"); throw error; }
      finally { client.release(); }
    },
  }),
}));

vi.mock("@/server/repositories/gmailIntegrationRepository", () => ({ listActiveSharedGmailAccount: async () => ({ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", status: "active" }) }));
vi.mock("@/server/services/employerAccountRecoveryEmailLocator", () => ({
  locateEmployerAccountRecoveryEmail: async (target: any) => ({ status: "verified", evidence: {
    gmailMessageId: "synthetic-message", mailboxAccountId: target.mailboxAccountId, ticketId: target.ticketId,
    sourceObservationId: target.sourceObservationId, portalDomain: "boards.greenhouse.io", recipient: "person@example.test",
    sender: "no-reply@greenhouse.io", subject: "password_reset", receivedAt: new Date().toISOString(),
  } }),
  readVerifiedEmployerAccountRecoveryMessage: async () => ({ status: "verified", ...dbState.body }),
}));
vi.mock("@/server/services/aiApplyAgents/recoveryLinkSelectorService", () => ({ runRecoveryLinkSelector: async (input: any) => ({
  mode: "auto", outcome: "ok", output: { candidateKey: input.candidates[0]?.candidateKey, confidence: 0.99, reason: "best_reset_link" },
}) }));
vi.mock("@/server/security/secretCrypto", () => ({
  isEncryptionAvailable: () => true,
  encryptSecret: async (value: string) => `enc:${Buffer.from(value).toString("base64url")}`,
  decryptSecret: async (value: string) => Buffer.from(value.slice(4), "base64url").toString("utf8"),
}));
vi.mock("@/server/services/browserWorkerQueueService", async importOriginal => {
  const actual = await importOriginal<any>();
  return { ...actual,
    leaseHash: (request: Request) => createHashHex(request.headers.get("X-Browser-Worker-Lease") ?? ""),
    withQueueLease: async (request: Request, requestId: unknown, callback: (job: any) => unknown) => {
      const job = dbState.jobs.get(String(requestId));
      if (!job || request.headers.get("X-Browser-Worker-Lease") !== job.lease) throw new actual.BrowserWorkerQueueError(401, "Invalid worker lease");
      return callback(job);
    },
  };
});

function createHashHex(value: string): string {
  return require("node:crypto").createHash("sha256").update(value).digest("hex");
}

const connectionString = process.env.AI_APPLY_TICKET_TEST_DB;
const enabled = Boolean(connectionString);
const hostAllowed = connectionString ? ["localhost", "127.0.0.1", "::1"].includes(new URL(connectionString).hostname) : true;
const basePool = enabled && hostAllowed ? new Pool({ connectionString }) : null;
let dbPool: Pool | null = null;
let schema = "";
let requestEmployerAccountRecovery: typeof import("@/server/services/accountRecoveryBroker").requestEmployerAccountRecovery;
let reportEmployerRecoveryRequested: typeof import("@/server/services/accountRecoveryBroker").reportEmployerRecoveryRequested;
let fetchEmployerRecoverySecret: typeof import("@/server/services/accountRecoveryBroker").fetchEmployerRecoverySecret;
let saveEmployerResetPassword: typeof import("@/server/services/accountRecoveryBroker").saveEmployerResetPassword;
let reportEmployerRecoveryOutcome: typeof import("@/server/services/accountRecoveryBroker").reportEmployerRecoveryOutcome;
let expireEmployerAccountRecovery: typeof import("@/server/services/accountRecoveryBroker").expireEmployerAccountRecovery;

function leaseRequest(lease = "lease-a") { return new Request("https://talent.example.test", { headers: { "X-Browser-Worker-Lease": lease } }); }
function addTicket(candidateId = randomUUID()) {
  const applicationId = randomUUID(), requestId = randomUUID(), workerId = randomUUID();
  const job = { id: requestId, application_id: applicationId, candidate_id: candidateId, worker_id: workerId,
    queue_lane: "ai_apply", job_url: "https://boards.greenhouse.io/jobs/1", lease: "lease-a" };
  dbState.jobs.set(requestId, job);
  return { applicationId, requestId, workerId, candidateId, job };
}
async function seedTicket(ticket: ReturnType<typeof addTicket>, newCandidate = true) {
  if (newCandidate) await dbPool!.query("INSERT INTO candidates(id,status,email,account_email) VALUES($1,'active','person@example.test',NULL)", [ticket.candidateId]);
  await dbPool!.query("INSERT INTO applications(id,candidate_id,application_stage) VALUES($1,$2,'ready_for_application')", [ticket.applicationId,ticket.candidateId]);
  await dbPool!.query("INSERT INTO browser_worker_queue_workers(id) VALUES($1)", [ticket.workerId]);
  await dbPool!.query("INSERT INTO browser_worker_queue_jobs(id,application_id,queue_lane,job_url) VALUES($1,$2,'ai_apply',$3)",
    [ticket.requestId,ticket.applicationId,ticket.job.job_url]);
}
async function startRecovery(ticket: ReturnType<typeof addTicket>, kind: "password_reset" | "email_verification" = "password_reset") {
  return requestEmployerAccountRecovery(leaseRequest(ticket.job.lease), ticket.requestId, { origin: ticket.job.job_url.split("/jobs/")[0], kind });
}
async function receiveLink(ticket: ReturnType<typeof addTicket>, recoveryId: string) {
  await reportEmployerRecoveryRequested(leaseRequest(ticket.job.lease), ticket.requestId, recoveryId);
  return fetchEmployerRecoverySecret(leaseRequest(ticket.job.lease), ticket.requestId, recoveryId);
}

describe("account recovery broker (loopback PostgreSQL, fake Gmail and crypto)", () => {
  it.skipIf(!enabled)("refuses non-loopback DB URLs before connecting", () => expect(hostAllowed).toBe(true));

  beforeAll(async () => {
    if (!enabled || !hostAllowed) return;
    schema = `recovery_broker_${randomUUID().replace(/-/g, "")}`;
    const admin = await basePool!.connect();
    try { await admin.query(`CREATE SCHEMA ${schema}`); }
    finally { admin.release(); }
    const scoped = new URL(connectionString!);
    scoped.searchParams.set("options", `-c search_path=${schema},public`);
    dbPool = new Pool({ connectionString: scoped.toString() });
    dbState.pool = dbPool;
    await dbPool.query(`
      CREATE TABLE candidates(id uuid PRIMARY KEY,status text NOT NULL,email text,account_email text);
      CREATE TABLE applications(id uuid PRIMARY KEY,candidate_id uuid NOT NULL REFERENCES candidates(id),application_stage text,ae_stage text,applied_at timestamptz,ae_applied_at timestamptz,job_id uuid);
      CREATE TABLE browser_worker_queue_workers(id uuid PRIMARY KEY);
      CREATE TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY,application_id uuid NOT NULL REFERENCES applications(id),queue_lane text NOT NULL,job_url text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE browser_worker_submission_attempts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),application_id uuid NOT NULL);
      CREATE TABLE candidate_employer_credential_versions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),candidate_id uuid NOT NULL REFERENCES candidates(id),application_id uuid NOT NULL REFERENCES applications(id),portal_origin text NOT NULL,login_email text NOT NULL,encrypted_password text NOT NULL,source text NOT NULL,state text NOT NULL,created_by_worker_id uuid REFERENCES browser_worker_queue_workers(id),worker_request_id uuid REFERENCES browser_worker_queue_jobs(id),idempotency_key uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),confirmed_at timestamptz,invalidated_at timestamptz,UNIQUE(candidate_id,portal_origin,idempotency_key));
      CREATE TABLE candidate_employer_credential_version_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),version_id uuid NOT NULL REFERENCES candidate_employer_credential_versions(id),candidate_id uuid NOT NULL,application_id uuid NOT NULL,actor_worker_id uuid,worker_request_id uuid,action text NOT NULL);
      CREATE TABLE candidate_employer_account_events(id uuid PRIMARY KEY,event_id uuid NOT NULL,candidate_id uuid NOT NULL REFERENCES candidates(id),instance_id uuid NOT NULL,portal_key text NOT NULL,portal_origin text NOT NULL,page_url text NOT NULL,login_email text NOT NULL,event_type text NOT NULL,password_field_seen boolean NOT NULL,occurred_at timestamptz NOT NULL,content_hash text NOT NULL,UNIQUE(instance_id,event_id));
      CREATE TABLE candidate_employer_accounts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),candidate_id uuid NOT NULL REFERENCES candidates(id),portal_key text NOT NULL,portal_origin text NOT NULL,login_email text NOT NULL,state text NOT NULL,password_field_seen boolean NOT NULL,last_event_id uuid NOT NULL,last_event_at timestamptz NOT NULL,last_page_url text NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),UNIQUE(candidate_id,portal_key));
    `);
    const migration = await import("node:fs/promises").then(fs => fs.readFile("sql/neon_fixes/177_employer_account_recovery.sql", "utf8"));
    await dbPool.query(migration);
    process.env.ACCOUNT_RECOVERY_ENABLED = "true";
    process.env.ACCOUNT_RECOVERY_ORIGINS = "https://boards.greenhouse.io,https://www.linkedin.com,https://www.indeed.com";
    ({ requestEmployerAccountRecovery, reportEmployerRecoveryRequested, fetchEmployerRecoverySecret,
      saveEmployerResetPassword, reportEmployerRecoveryOutcome, expireEmployerAccountRecovery } = await import("@/server/services/accountRecoveryBroker"));
  });

  afterAll(async () => {
    await dbPool?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => undefined);
    await dbPool?.end(); await basePool?.end(); dbState.pool = null;
  });

  it.skipIf(!enabled || !hostAllowed)("binds one-use link to the lease, stores password pending, then confirms or invalidates", async () => {
    const success = addTicket(); await seedTicket(success);
    const ticket = await startRecovery(success);
    const secret = await receiveLink(success,ticket.recoveryId);
    expect(secret.value).toContain("fixture=opaque");
    await expect(fetchEmployerRecoverySecret(leaseRequest(success.job.lease),success.requestId,ticket.recoveryId)).rejects.toThrow();
    await expect(fetchEmployerRecoverySecret(leaseRequest("other-lease"),success.requestId,ticket.recoveryId)).rejects.toThrow();
    await saveEmployerResetPassword(leaseRequest(success.job.lease),success.requestId,ticket.recoveryId,{password:"FixturePass123!"});
    const pending = await dbPool!.query("SELECT state,source FROM candidate_employer_credential_versions WHERE application_id=$1",[success.applicationId]);
    expect(pending.rows).toEqual([{state:"pending",source:"worker_reset"}]);
    await reportEmployerRecoveryOutcome(leaseRequest(success.job.lease),success.requestId,ticket.recoveryId,{outcome:"verified"});
    const confirmed = await dbPool!.query("SELECT state FROM candidate_employer_credential_versions WHERE application_id=$1",[success.applicationId]);
    expect(confirmed.rows[0].state).toBe("confirmed");

    const failed = addTicket(); await seedTicket(failed);
    const rejected = await startRecovery(failed); await receiveLink(failed,rejected.recoveryId);
    await saveEmployerResetPassword(leaseRequest(failed.job.lease),failed.requestId,rejected.recoveryId,{password:"FixturePass456!"});
    await reportEmployerRecoveryOutcome(leaseRequest(failed.job.lease),failed.requestId,rejected.recoveryId,{outcome:"rejected"});
    const invalid = await dbPool!.query("SELECT state,invalidated_at IS NOT NULL AS invalidated FROM candidate_employer_credential_versions WHERE application_id=$1",[failed.applicationId]);
    expect(invalid.rows).toEqual([{state:"invalid",invalidated:true}]);
  });

  it.skipIf(!enabled || !hostAllowed)("enforces two recoveries per candidate per portal per 24 hours", async () => {
    const candidateId = randomUUID();
    for (let i=0;i<2;i++) {
      const ticket = addTicket(candidateId); await seedTicket(ticket,i===0);
      const recovery = await startRecovery(ticket); await receiveLink(ticket,recovery.recoveryId);
      await reportEmployerRecoveryOutcome(leaseRequest(ticket.job.lease),ticket.requestId,recovery.recoveryId,{outcome:"needs_human"});
    }
    const third = addTicket(candidateId); await seedTicket(third,false);
    await expect(startRecovery(third)).rejects.toThrow(/active, rate-limited|Recovery is active/);
    // Advance the test clock by backdating the first two rows; the next attempt may proceed after 24 hours.
    await dbPool!.query("UPDATE employer_account_recovery_requests SET requested_at=now()-interval '25 hours' WHERE candidate_id=$1",[candidateId]);
    expect((await startRecovery(third)).status).toBe("requested");
  });

  it.skipIf(!enabled || !hostAllowed)("expires encrypted links and refuses LinkedIn/Indeed", async () => {
    const ticket = addTicket(); await seedTicket(ticket);
    const recovery = await startRecovery(ticket);
    await reportEmployerRecoveryRequested(leaseRequest(ticket.job.lease),ticket.requestId,recovery.recoveryId);
    await dbPool!.query("UPDATE employer_account_recovery_secrets SET expires_at=now()-interval '1 second' WHERE recovery_id=$1",[recovery.recoveryId]);
    await expect(fetchEmployerRecoverySecret(leaseRequest(ticket.job.lease),ticket.requestId,recovery.recoveryId)).rejects.toThrow();
    const expired = await expireEmployerAccountRecovery(); expect(expired.expired).toBe(1);
    const rows = await dbPool!.query("SELECT state FROM employer_account_recovery_requests WHERE id=$1",[recovery.recoveryId]);
    const secrets = await dbPool!.query("SELECT count(*)::int AS count FROM employer_account_recovery_secrets WHERE recovery_id=$1",[recovery.recoveryId]);
    expect(rows.rows[0].state).toBe("expired"); expect(secrets.rows[0].count).toBe(0);

    for (const origin of ["https://www.linkedin.com","https://www.indeed.com"]) {
      await expect(requestEmployerAccountRecovery(leaseRequest("unbound"),randomUUID(),{origin,kind:"password_reset"})).rejects.toThrow();
    }
  });

  it.skipIf(!enabled || !hostAllowed)("email verification links a pending worker signup and confirms its version after verification", async () => {
    const ticket = addTicket(); await seedTicket(ticket);
    const versionId = randomUUID();
    await dbPool!.query(`INSERT INTO candidate_employer_credential_versions
      (id,candidate_id,application_id,portal_origin,login_email,encrypted_password,source,state,
       created_by_worker_id,worker_request_id,idempotency_key)
      VALUES($1,$2,$3,'https://boards.greenhouse.io','person@example.test','enc:synthetic-worker-password',
       'worker_signup','pending',$4,$5,$6)`, [versionId,ticket.candidateId,ticket.applicationId,ticket.workerId,ticket.requestId,randomUUID()]);
    await dbPool!.query(`INSERT INTO candidate_employer_credential_version_events
      (version_id,candidate_id,application_id,actor_worker_id,worker_request_id,action)
      VALUES($1,$2,$3,$4,$5,'credential_captured')`, [versionId,ticket.candidateId,ticket.applicationId,ticket.workerId,ticket.requestId]);

    const recovery = await startRecovery(ticket,"email_verification");
    const linked = await dbPool!.query("SELECT credential_version_id FROM employer_account_recovery_requests WHERE id=$1", [recovery.recoveryId]);
    expect(linked.rows).toEqual([{credential_version_id:versionId}]);
    dbState.body.text = "Your email verification code is 123456";
    dbState.body.html = "";
    const secret = await receiveLink(ticket,recovery.recoveryId);
    expect(secret.kind).toBe("verification_code");
    await reportEmployerRecoveryOutcome(leaseRequest(ticket.job.lease),ticket.requestId,recovery.recoveryId,{outcome:"verified"});

    const confirmed = await dbPool!.query("SELECT state,confirmed_at FROM candidate_employer_credential_versions WHERE id=$1",[versionId]);
    expect(confirmed.rows[0].state).toBe("confirmed");
    expect(confirmed.rows[0].confirmed_at).toBeTruthy();
    const events = await dbPool!.query("SELECT action FROM candidate_employer_credential_version_events WHERE version_id=$1",[versionId]);
    expect(events.rows.map((row: {action:string})=>row.action).sort()).toEqual(["credential_captured","credential_promoted"]);
  });
});
