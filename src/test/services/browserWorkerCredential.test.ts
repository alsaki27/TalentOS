import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn() }));
const crypto = vi.hoisted(() => ({ encryptSecret: vi.fn(), decryptSecret: vi.fn(), isEncryptionAvailable: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ query: db.query, queryOne: db.queryOne, sql: vi.fn() }));
vi.mock("@/server/security/secretCrypto", () => crypto);

import { getBrowserWorkerCredential, saveBrowserWorkerCredential } from "@/server/services/browserWorkerQueueService";

const requestId = "10000000-0000-4000-8000-000000000001";
const candidateId = "10000000-0000-4000-8000-000000000002";
const workerId = "10000000-0000-4000-8000-000000000003";
const workerRequest = new Request("https://talentos.test/credential", { headers: {
  Authorization: `Bearer tbwq_${"a".repeat(64)}`, "X-Browser-Worker-Lease": `tblq_${"b".repeat(64)}`,
} });
const leasedJob = { id: requestId, candidate_id: candidateId, worker_id: workerId, queue_lane: "ai_apply",
  lease_expires_at: new Date(Date.now()+60_000).toISOString(), job_url: "https://jobs.example.test/role", job_version: "a".repeat(64) };

describe("browser worker employer credentials", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    crypto.isEncryptionAvailable.mockReturnValue(true);
    crypto.encryptSecret.mockResolvedValue("enc:ciphertext-only");
    crypto.decryptSecret.mockResolvedValue("synthetic-password");
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("candidate_employer_credential_versions")) return null;
      if (sql.includes("candidate_employer_credentials")) return { state: "pending", login_email: "candidate@example.test", encrypted_password: "enc:ciphertext-only" };
      if (sql.includes("candidate_employer_accounts")) return null;
      if (sql.includes("browser_worker_queue_jobs")) return leasedJob;
      return { state: "pending" };
    });
    db.query.mockResolvedValue([]);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("stores a pre-signup credential as encrypted pending data without claiming account creation", async () => {
    const result = await saveBrowserWorkerCredential(workerRequest, requestId, {
      portalOrigin: "https://jobs.example.test", loginEmail: "Candidate@Example.Test", password: "synthetic-password", signupConfirmed: false,
    });
    expect(crypto.encryptSecret).toHaveBeenCalledWith("synthetic-password");
    expect(db.queryOne.mock.calls.some(call => call[1]?.includes("enc:ciphertext-only"))).toBe(true);
    expect(result).toEqual({ saved: true, state: "pending", accountCreated: false });
    const upsert = db.queryOne.mock.calls.find(call => String(call[0]).includes("candidate_employer_credentials"));
    expect(upsert?.[1]?.[4]).toBe(false);
  });

  it("promotes only an explicitly confirmed signup into the account ledger", async () => {
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("candidate_employer_credential_versions")) return null;
      if (sql.includes("candidate_employer_credentials")) return { state: "confirmed" };
      return leasedJob;
    });
    const result = await saveBrowserWorkerCredential(workerRequest, requestId, {
      portalOrigin: "https://jobs.example.test", loginEmail: "candidate@example.test", password: "synthetic-password", signupConfirmed: true,
    });
    expect(result).toEqual({ saved: true, state: "confirmed", accountCreated: true });
    const sql = db.queryOne.mock.calls.find(call => String(call[0]).includes("ledger_event"))?.[0] as string;
    expect(sql).toContain("signup_confirmed");
    expect(sql).toContain("FROM saved WHERE $5");
  });

  it("retrieves only the candidate/site credential under the active ticket lease", async () => {
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.startsWith("INSERT INTO candidate_employer_credential_version_events")) return { version_id: requestId };
      if (sql.startsWith("INSERT INTO candidate_employer_credential_versions")) return { id: requestId, source: "worker_signup", state: "confirmed", login_email: "candidate@example.test", encrypted_password: "enc:ciphertext-only" };
      if (sql.includes("candidate_employer_credential_versions")) return null;
      if (sql.includes("candidate_employer_credentials")) return { state: "confirmed", login_email: "candidate@example.test", encrypted_password: "enc:ciphertext-only" };
      if (sql.includes("candidate_employer_accounts")) return { state: "signup_confirmed" };
      return leasedJob;
    });
    const result = await getBrowserWorkerCredential(workerRequest, requestId, "https://jobs.example.test");
    expect(result).toEqual({ credential: { portalOrigin: "https://jobs.example.test", loginEmail: "candidate@example.test",
      password: "synthetic-password", state: "confirmed", accountCreated: true, versionId: requestId, source: "worker_signup" }, accountState: "signup_confirmed" });
    expect(crypto.decryptSecret).toHaveBeenCalledWith("enc:ciphertext-only");
    expect(db.queryOne.mock.calls.some(call => call[1]?.[0] === candidateId && call[1]?.[1] === "https://jobs.example.test")).toBe(true);
  });

  it("rejects non-HTTPS or path-bearing sites and non-AI queue leases", async () => {
    await expect(saveBrowserWorkerCredential(workerRequest, requestId, {
      portalOrigin: "http://jobs.example.test", loginEmail: "candidate@example.test", password: "secret", signupConfirmed: false,
    })).rejects.toThrow(/HTTPS origin/);
    db.queryOne.mockResolvedValueOnce({ ...leasedJob, queue_lane: "linkedin" });
    await expect(saveBrowserWorkerCredential(workerRequest, requestId, {
      portalOrigin: "https://jobs.example.test", loginEmail: "candidate@example.test", password: "secret", signupConfirmed: false,
    })).rejects.toThrow(/AI Apply tickets/);
  });

  it("returns prior account state even when its credential is missing", async () => {
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("candidate_employer_credential_versions")) return null;
      if (sql.includes("candidate_employer_accounts")) return { state: "signin_submitted" };
      if (sql.includes("candidate_employer_credentials")) return null;
      return leasedJob;
    });
    await expect(getBrowserWorkerCredential(workerRequest, requestId, "https://jobs.example.test"))
      .resolves.toEqual({ credential: null, accountState: "signin_submitted" });
  });
});
