/**
 * Synthetic end-to-end server lifecycle of one Workday employer account:
 * sign-up save, inbox verification, sign-in read, password reset, sign-in read.
 * Real SQL migrations and the real mail matcher on loopback PostgreSQL; Gmail,
 * encryption and automation switches are fixtures. No real tenant is contacted.
 */
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ client: null as any, job: null as any, mail: null as any, controlOn: true }));
vi.mock("@/server/db/neon", () => ({
  query: async (text: string, params: unknown[] = []) => (await db.client.query(text, params)).rows,
  queryOne: async (text: string, params: unknown[] = []) => {
    if (text.includes("information_schema.columns")) return { ready: true };
    if (text.includes("JOIN browser_worker_queue_workers w ON w.id = q.worker_id")) return db.job;
    return (await db.client.query(text, params)).rows[0] ?? null;
  },
  sql: () => ({
    transaction: async (input: any) => {
      const items = input({ query: (text: string, params: unknown[] = []) => ({ text, params }) });
      const results = [];
      await db.client.query("BEGIN");
      try {
        for (const item of items) results.push((await db.client.query(item.text, item.params)).rows);
        await db.client.query("COMMIT");
      } catch (error) { await db.client.query("ROLLBACK"); throw error; }
      return results;
    },
  }),
}));
vi.mock("@/server/security/secretCrypto", () => ({
  isEncryptionAvailable: () => true,
  // Like the real cipher, the same password never encrypts to the same text twice.
  encryptSecret: async (value: string) => `enc:${Buffer.from(value).toString("base64url")}.${Math.random().toString(36).slice(2)}`,
  decryptSecret: async (value: string) => Buffer.from(value.slice(4).split(".")[0], "base64url").toString("utf8"),
}));
vi.mock("@/server/services/automationControls", () => ({
  isAutomationEffective: async () => db.controlOn,
  isAutomationEnabledIgnoringPause: async () => db.controlOn,
  isAiApplyPaused: async () => false,
  refreshAutomationSnapshot: async () => undefined,
}));
const mailbox = { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", candidate_id: null, status: "active", email: "shared-inbox@agency.example.test" };
vi.mock("@/server/repositories/gmailIntegrationRepository", () => ({
  listActiveSharedGmailAccount: async () => mailbox,
  getDecryptedGmailAccount: async () => mailbox,
}));
vi.mock("@/server/services/gmailSyncService", () => ({ ensureFreshAccessToken: async () => "synthetic-token" }));
vi.mock("@/lib/integrations/gmailApi", () => ({
  gmailFetch: async (path: string) => {
    const reply = (value: unknown) => ({ json: async () => value });
    if (path.startsWith("/messages?")) return reply({ messages: db.mail ? [{ id: db.mail.id }] : [] });
    if (path.includes("format=full")) return reply({ id: db.mail.id, payload: { mimeType: "text/plain",
      body: { data: Buffer.from(db.mail.text).toString("base64url") } } });
    return reply(db.mail.metadata);
  },
}));
vi.mock("@/server/services/aiApplyAgents/recoveryLinkSelectorService", () => ({
  runRecoveryLinkSelector: async () => ({ mode: "off", outcome: "skipped" }),
}));

const tenant = "https://example.wd5.myworkdayjobs.com";
const jobUrl = `${tenant}/external/job/CAD-Technician_JR100`;
const login = "person@candidate.example.test";

/** A Gmail-authenticated message forwarded from the candidate's address to the shared inbox. */
function forwardedMail(subject: string, link: string) {
  const sender = subject === "Verify your candidate account" ? "myworkday.com" : "otp.workday.com";
  const id = randomUUID().replaceAll("-", "");
  const auth = (i: number) => ({ name: "ARC-Authentication-Results",
    value: `i=${i}; mx.google.com; dmarc=pass header.from=${sender}; dkim=pass header.i=@${sender}` });
  return { id, text: `Use this link: ${link}`, metadata: { id, internalDate: String(Date.now()), labelIds: ["INBOX"], payload: { headers: [
    { name: "Delivered-To", value: login },
    { name: "Delivered-To", value: mailbox.email },
    { name: "X-Forwarded-To", value: mailbox.email },
    { name: "Authentication-Results", value: `mx.google.com; arc=pass; dmarc=pass header.from=${sender}; dkim=pass header.i=@${sender} header.s=mail header.b=AbcDef12` },
    { name: "DKIM-Signature", value: `v=1; d=${sender}; s=mail; b=AbcDef12more; h=From:To:Subject:Date` },
    { name: "ARC-Seal", value: "i=1; d=google.com; cv=pass; b=SyntheticSeal" },
    { name: "ARC-Message-Signature", value: "i=1; d=google.com; b=SyntheticSignature" },
    auth(1),
    { name: "From", value: `Workday <no-reply@${sender}>` },
    { name: "To", value: login },
    { name: "Subject", value: subject },
    { name: "Date", value: new Date().toUTCString() },
  ] } } };
}

const url = process.env.AI_APPLY_TICKET_TEST_DB;
const suite = url && ["127.0.0.1", "localhost"].includes(new URL(url).hostname) ? describe : describe.skip;

suite("Workday account lifecycle on disposable local Postgres (synthetic)", () => {
  const schema = `workday_account_${randomUUID().replaceAll("-", "")}`;
  const ids = { candidate: randomUUID(), worker: randomUUID(), request: randomUUID(), application: randomUUID() };
  let queue: typeof import("@/server/services/browserWorkerQueueService");
  let broker: typeof import("@/server/services/accountRecoveryBroker");
  let connected = false;

  const request = (method = "GET") => new Request("https://talentos.example.test/worker", { method, headers: {
    Authorization: `Bearer tbwq_${"a".repeat(64)}`, "X-Browser-Worker-Lease": `tblq_${"b".repeat(64)}` } });
  const save = (password: string, signupConfirmed: boolean) => queue.saveBrowserWorkerCredential(request("POST"), ids.request,
    { portalOrigin: tenant, loginEmail: login, password, signupConfirmed });
  const read = () => queue.getBrowserWorkerCredential(request(), ids.request, tenant);
  const recover = (kind: string) => broker.requestEmployerAccountRecovery(request("POST"), ids.request, { origin: tenant, kind });

  beforeAll(async () => {
    db.client = new Client({ connectionString: url });
    await db.client.connect();
    connected = true;
    await db.client.query(`CREATE SCHEMA ${schema}`);
    await db.client.query(`SET search_path=${schema};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY);
      CREATE TABLE extension_api_keys(id uuid PRIMARY KEY);
      CREATE TABLE candidates(id uuid PRIMARY KEY,status text NOT NULL,email text,account_email text);
      CREATE TABLE applications(id uuid PRIMARY KEY,candidate_id uuid NOT NULL,application_stage text,ae_stage text,applied_at timestamptz,ae_applied_at timestamptz,job_id uuid);
      CREATE TABLE browser_worker_queue_workers(id uuid PRIMARY KEY,label text,revoked_at timestamptz);
      CREATE TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY,application_id uuid NOT NULL,queue_lane text NOT NULL,job_url text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE browser_worker_submission_attempts(application_id uuid NOT NULL);
      CREATE TABLE candidate_application_facts(id uuid,revision int,candidate_id uuid,job_id uuid,section text,question_key text,value_kind text,disposition text,source_kind text,review_state text,expires_at timestamptz,answer_value jsonb);
    `);
    for (const file of ["163_candidate_employer_account_ledger", "168_candidate_employer_credentials",
      "171_ae_employer_credential_versions", "177_employer_account_recovery", "193_recovery_verification_link"]) {
      await db.client.query(await readFile(`sql/neon_fixes/${file}.sql`, "utf8"));
    }
    await db.client.query("INSERT INTO candidates VALUES($1,'active',$2,NULL)", [ids.candidate, login]);
    await db.client.query("INSERT INTO applications(id,candidate_id,application_stage) VALUES($1,$2,'ready_for_application')", [ids.application, ids.candidate]);
    await db.client.query("INSERT INTO browser_worker_queue_workers(id) VALUES($1)", [ids.worker]);
    await db.client.query("INSERT INTO browser_worker_queue_jobs(id,application_id,queue_lane,job_url) VALUES($1,$2,'ai_apply',$3)", [ids.request, ids.application, jobUrl]);
    db.job = { id: ids.request, application_id: ids.application, candidate_id: ids.candidate, worker_id: ids.worker,
      queue_lane: "ai_apply", job_url: jobUrl };
    vi.stubEnv("ACCOUNT_RECOVERY_ENABLED", "true");
    vi.stubEnv("ACCOUNT_RECOVERY_VERIFICATION_LINKS_ENABLED", "true");
    vi.stubEnv("ACCOUNT_RECOVERY_ORIGINS", "");
    vi.stubEnv("LAB_SIGNUP_VERIFICATION", "");
    vi.stubEnv("AI_APPLY_EMAIL_MOCK", "");
    queue = await import("@/server/services/browserWorkerQueueService");
    broker = await import("@/server/services/accountRecoveryBroker");
  });

  afterAll(async () => {
    if (!connected) return;
    await db.client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await db.client.end();
    vi.unstubAllEnvs();
  });

  it("refuses mail recovery for a Workday tenant until the Workday switch is on", async () => {
    vi.stubEnv("AI_APPLY_WORKDAY_ACCOUNTS_ENABLED", "");
    await expect(recover("email_verification")).rejects.toMatchObject({ status: 403 });
    vi.stubEnv("AI_APPLY_WORKDAY_ACCOUNTS_ENABLED", "true");
  });

  it("verifies a new account from the forwarded inbox mail and keeps the credential readable", async () => {
    await expect(save("Synthetic!Signup-1", false)).resolves.toMatchObject({ state: "pending", accountCreated: false });
    const created = await recover("email_verification");
    db.mail = forwardedMail("Verify your candidate account", `${tenant}/external/activate/synthetic-token`);
    await expect(broker.reportEmployerRecoveryRequested(request("POST"), ids.request, created.recoveryId)).resolves.toEqual({ status: "ready" });
    await expect(broker.fetchEmployerRecoverySecret(request(), ids.request, created.recoveryId))
      .resolves.toMatchObject({ kind: "verification_link", value: `${tenant}/external/activate/synthetic-token` });
    await broker.reportEmployerRecoveryOutcome(request("POST"), ids.request, created.recoveryId, { outcome: "verified" });
    const stored = await read();
    expect(stored.credential).toMatchObject({ password: "Synthetic!Signup-1", state: "confirmed", accountCreated: true });
  });

  it("hands back a password that a sign-in confirmed, though the mirror encrypted it separately", async () => {
    const copies = async () => (await db.client.query(`SELECT v.encrypted_password AS version,c.encrypted_password AS mirror
      FROM candidate_employer_credential_versions v JOIN candidate_employer_credentials c USING(candidate_id,portal_origin)
      WHERE v.state='confirmed'`)).rows[0];
    await expect(save("Synthetic!Signup-1", true)).resolves.toMatchObject({ state: "confirmed" });
    let stored = await copies();
    expect(stored.mirror).not.toBe(stored.version);
    await expect(read()).resolves.toMatchObject({ credential: { password: "Synthetic!Signup-1", state: "confirmed" } });
    stored = await copies();
    expect(stored.mirror).toBe(stored.version);

    await db.client.query("UPDATE candidate_employer_credentials SET encrypted_password=$1", [`enc:${Buffer.from("Synthetic!Other-9").toString("base64url")}`]);
    await expect(read()).rejects.toMatchObject({ status: 409 });
    await db.client.query("UPDATE candidate_employer_credentials SET encrypted_password=$1", [stored.version]);
  });

  it("resets a rejected password and serves the new one on the next sign-in", async () => {
    const before = await read();
    await queue.recordBrowserWorkerCredentialOutcome(request("POST"), ids.request,
      { versionId: (before.credential as { versionId: string }).versionId, outcome: "invalid_password" });
    const created = await recover("password_reset");
    db.mail = forwardedMail("Reset your password", `${tenant}/external/passwordreset/synthetic-token`);
    await expect(broker.reportEmployerRecoveryRequested(request("POST"), ids.request, created.recoveryId)).resolves.toEqual({ status: "ready" });
    await expect(broker.fetchEmployerRecoverySecret(request(), ids.request, created.recoveryId)).resolves.toMatchObject({ kind: "reset_link" });
    await broker.saveEmployerResetPassword(request("POST"), ids.request, created.recoveryId, { password: "Synthetic!Reset-2" });
    await broker.reportEmployerRecoveryOutcome(request("POST"), ids.request, created.recoveryId, { outcome: "verified" });
    const stored = await read();
    expect(stored.credential).toMatchObject({ password: "Synthetic!Reset-2", state: "confirmed", accountCreated: true });
    // Older workers accept no source for a bot-owned password.
    expect(stored.credential).not.toHaveProperty("source");
    // The new password keeps working with the version-bound outcome the worker reports.
    await expect(queue.recordBrowserWorkerCredentialOutcome(request("POST"), ids.request,
      { versionId: (stored.credential as { versionId: string }).versionId, outcome: "invalid_password" }))
      .resolves.toMatchObject({ state: "invalid" });
  });

  it("reports a past sign-in after two refused sign-ups, so the worker does not register a third time", async () => {
    await db.client.query("DELETE FROM employer_account_recovery_requests");
    for (const table of ["credential_versions", "credentials", "accounts"]) await db.client.query(`DELETE FROM candidate_employer_${table}`);
    for (const [password, accountState] of [["Synthetic!First-1", null], ["Synthetic!Second-2", "signin_submitted"]] as const) {
      await save(password, false);
      const stored = await read();
      await queue.recordBrowserWorkerCredentialOutcome(request("POST"), ids.request,
        { versionId: (stored.credential as { versionId: string }).versionId, outcome: "invalid_password" });
      await expect(read()).resolves.toEqual({ credential: null, accountState });
    }
  });

  it("never follows a link to another Workday tenant or a look-alike host", async () => {
    await db.client.query("DELETE FROM employer_account_recovery_requests");
    for (const link of [
      "https://other.wd5.myworkdayjobs.com/external/passwordreset/synthetic-token",
      "https://example.wd5.myworkdayjobs.com.evil.example/passwordreset/synthetic-token",
      "https://example.wd5.myworkdayjobs-login.com/passwordreset/synthetic-token",
    ]) {
      const created = await recover("password_reset");
      db.mail = forwardedMail("Reset your password", link);
      await expect(broker.reportEmployerRecoveryRequested(request("POST"), ids.request, created.recoveryId), link)
        .resolves.toEqual({ status: "waiting" });
      await db.client.query("DELETE FROM employer_account_recovery_requests");
    }
  });
});
