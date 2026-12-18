import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { GET } from "@/app/api/browser-worker/v3/jobs/[id]/credential/route";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn() }));
const crypto = vi.hoisted(() => ({ encryptSecret: vi.fn(), decryptSecret: vi.fn(), isEncryptionAvailable: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ query: db.query, queryOne: db.queryOne, sql: vi.fn() }));
vi.mock("@/server/security/secretCrypto", () => crypto);

import { getBrowserWorkerCredential, saveBrowserWorkerCredential } from "@/server/services/browserWorkerQueueService";

const requestId = "10000000-0000-4000-8000-000000000001";
const candidateId = "10000000-0000-4000-8000-000000000002";
const workerId = "10000000-0000-4000-8000-000000000003";
const applicationId = "10000000-0000-4000-8000-000000000004";
const workerRequest = new Request("https://talentos.test/credential", { headers: {
  Authorization: `Bearer tbwq_${"a".repeat(64)}`, "X-Browser-Worker-Lease": `tblq_${"b".repeat(64)}`,
} });
const leasedJob = { id: requestId, candidate_id: candidateId, worker_id: workerId, queue_lane: "ai_apply",
  application_id: applicationId, lease_expires_at: new Date(Date.now()+60_000).toISOString(),
  job_url: "https://jobs.example.test/role", job_version: "a".repeat(64) };

describe("browser worker employer credentials", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    crypto.isEncryptionAvailable.mockReturnValue(true);
    crypto.encryptSecret.mockResolvedValue("enc:ciphertext-only");
    crypto.decryptSecret.mockResolvedValue("synthetic-password");
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO candidate_employer_credential_versions")) return { id: requestId, state: "pending" };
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
    const upsert = db.queryOne.mock.calls.find(call => String(call[0]).startsWith("INSERT INTO candidate_employer_credentials"));
    expect(upsert?.[1]?.[4]).toBe(false);
    const version = db.queryOne.mock.calls.find(call => String(call[0]).includes("INSERT INTO candidate_employer_credential_versions"));
    expect(String(version?.[0])).toContain("'worker_signup'");
    expect(String(version?.[0])).toContain("'credential_captured'");
    expect(String(upsert?.[0])).toMatch(/WHERE\s+candidate_employer_credentials\.state\s*=\s*'pending'\s+OR\s+\$5/i);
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

  it("promotes the newest pending worker signup version after explicit confirmation", async () => {
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("source='worker_signup'")) return { id: requestId };
      if (sql.includes("candidate_employer_credential_versions")) return null;
      if (sql.includes("candidate_employer_credentials")) return { state: "confirmed" };
      return leasedJob;
    });
    const result = await saveBrowserWorkerCredential(workerRequest, requestId, {
      portalOrigin: "https://jobs.example.test", loginEmail: "candidate@example.test", password: "synthetic-password", signupConfirmed: true,
    });
    expect(result).toEqual({ saved: true, state: "confirmed", accountCreated: true });
    const promotion = db.queryOne.mock.calls.find(call => String(call[0]).includes("source='worker_signup'"))?.[0] as string;
    expect(promotion).toContain("ORDER BY created_at DESC,id DESC");
    expect(promotion).toContain("'credential_promoted'");
    expect(promotion).toContain("application_id=$2::uuid");
    expect(promotion).toContain("login_email=$4");
  });

  it("supersedes other pending worker signup versions for the same candidate and site after confirmation", async () => {
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("source='worker_signup'")) return { id: requestId };
      if (sql.includes("candidate_employer_credential_versions")) return null;
      if (sql.includes("ledger_event")) return { state: "confirmed" };
      if (sql.includes("candidate_employer_credentials")) return { state: "confirmed" };
      return leasedJob;
    });
    await saveBrowserWorkerCredential(workerRequest, requestId, {
      portalOrigin: "https://jobs.example.test", loginEmail: "candidate@example.test", password: "synthetic-password", signupConfirmed: true,
    });
    const supersession = db.queryOne.mock.calls.find(([sql]) => String(sql).includes("state='superseded'"));
    expect(supersession).toBeTruthy();
    const supersessionSql = String(supersession?.[0]);
    const supersededClause = supersessionSql.split("), superseded_worker AS (")[1]?.split("), ae_audit")[0] ?? "";
    expect(supersededClause).toContain("v.candidate_id=$1::uuid");
    expect(supersededClause).toContain("v.portal_origin=$3");
    expect(supersededClause).toContain("v.login_email=$4");
    expect(supersededClause).toContain("v.source='worker_signup'");
    expect(supersededClause).toContain("v.state='pending'");
    expect(supersessionSql).toContain("credential_invalidated");
    expect(supersessionSql).toMatch(/id\s*<>\s*\(SELECT id FROM latest\)/i);
    expect(supersededClause).not.toMatch(/AND\s+v\.application_id\s*=/i);
    expect(supersession?.[1]).toEqual([
      candidateId, applicationId, "https://jobs.example.test", "candidate@example.test", workerId, requestId,
    ]);
  });

  it("promotes both pending AE and worker versions before mirroring and pruning a confirmed credential", async () => {
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("source IN ('ae_signup','ae_reset','ae_login')")) return { id: "ae-version-id" };
      if (sql.includes("source='worker_signup'")) return { id: "worker-version-id" };
      if (sql.includes("ledger_event")) return { state: "confirmed" };
      if (sql.includes("candidate_employer_credentials")) return { state: "confirmed" };
      return leasedJob;
    });
    const result = await saveBrowserWorkerCredential(workerRequest, requestId, {
      portalOrigin: "https://jobs.example.test", loginEmail: "candidate@example.test", password: "synthetic-password", signupConfirmed: true,
    });
    expect(result).toEqual({ saved: true, state: "confirmed", accountCreated: true });
    expect(db.queryOne.mock.calls.some(([sql]) => String(sql).includes("source IN ('ae_signup','ae_reset','ae_login')"))).toBe(true);
    expect(db.queryOne.mock.calls.some(([sql]) => String(sql).includes("source='worker_signup'"))).toBe(true);
    const versionPromotionCalls = db.queryOne.mock.calls.filter(([sql]) => String(sql).includes("credential_promoted"));
    expect(versionPromotionCalls).toHaveLength(1);
    expect(String(versionPromotionCalls[0][0])).toContain("source IN ('ae_signup','ae_reset','ae_login')");
    expect(String(versionPromotionCalls[0][0])).toContain("source='worker_signup'");
    expect(String(versionPromotionCalls[0][0])).toContain("credential_invalidated");
    expect(String(versionPromotionCalls[0][0])).toContain("WITH pending_ae AS MATERIALIZED");
    expect(String(versionPromotionCalls[0][0])).toContain("promoted_worker AS");
    expect(db.queryOne.mock.calls.filter(([sql]) => String(sql).includes("candidate_employer_credential_version_events")).length).toBe(1);
    expect(db.queryOne.mock.calls.some(([sql]) => String(sql).includes("ledger_event"))).toBe(true);
    expect(db.query.mock.calls.some(([sql]) => String(sql).includes("WITH ranked AS"))).toBe(true);
  });

  it.each(["pending", "confirmed"] as const)("returns a versioned %s worker credential compatible with older transports", async state => {
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.startsWith("INSERT INTO candidate_employer_credential_version_events")) return { version_id: requestId };
      if (sql.startsWith("INSERT INTO candidate_employer_credential_versions")) return { id: requestId, source: "worker_signup", state, login_email: "candidate@example.test", encrypted_password: "enc:ciphertext-only" };
      if (sql.includes("SELECT id FROM candidate_employer_credential_versions")) return { id: requestId };
      if (sql.includes("candidate_employer_credential_versions")) return null;
      if (sql.includes("candidate_employer_credentials")) return { state, login_email: "candidate@example.test", encrypted_password: "enc:ciphertext-only" };
      if (sql.includes("candidate_employer_accounts")) return { state: "signup_confirmed" };
      return leasedJob;
    });
    const result = await getBrowserWorkerCredential(workerRequest, requestId, "https://jobs.example.test");
    expect(result).toEqual({ credential: { portalOrigin: "https://jobs.example.test", loginEmail: "candidate@example.test",
      password: "synthetic-password", state, accountCreated: state === "confirmed", versionId: requestId }, accountState: "signup_confirmed" });
    expect(result.credential).not.toHaveProperty("source");
    const response = await GET(new Request("https://talentos.test/credential?portalOrigin=https%3A%2F%2Fjobs.example.test", { headers: workerRequest.headers }), { params: { id: requestId } });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store, private");
    const wireResponse = await response.json();
    expect(wireResponse).toEqual(result);
    const fixtureDir = process.env.TALENTOS_CREDENTIAL_COMPAT_RESPONSE_DIR;
    if (fixtureDir) {
      // Opt-in, synthetic-only paired-repository transport qualification artifacts.
      await mkdir(fixtureDir, { recursive: true });
      await writeFile(join(fixtureDir, `service-response-${state}.json`), JSON.stringify(wireResponse, null, 2) + "\n", "utf8");
    }

    expect(db.queryOne.mock.calls.find(call => String(call[0]).startsWith("INSERT INTO candidate_employer_credential_versions"))?.[0]).toContain("'worker_signup'");
    expect(crypto.decryptSecret).toHaveBeenCalledWith("enc:ciphertext-only");
    expect(db.queryOne.mock.calls.some(call => call[1]?.[0] === candidateId && call[1]?.[1] === "https://jobs.example.test")).toBe(true);
  });

  it("blocks a confirmed version when its legacy mirror has a different credential", async () => {
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("browser_worker_queue_jobs")) return leasedJob;
      if (sql.includes("candidate_employer_accounts")) return null;
      if (sql.includes("source IN ('ae_signup','ae_reset','ae_login')")) return null;
      if (sql.includes("credential_autofilled")) return { version_id: "versioned-id" };
      if (sql.includes("source='worker_signup'")) return {
        id: "versioned-id", source: "worker_signup", login_email: "candidate@example.test",
        encrypted_password: "enc:newer-confirmed", state: "confirmed",
      };
      if (sql.includes("candidate_employer_credentials")) return {
        login_email: "candidate@example.test", encrypted_password: "enc:stale-legacy", state: "confirmed",
      };
      return null;
    });
    await expect(getBrowserWorkerCredential(workerRequest, requestId, "https://jobs.example.test"))
      .rejects.toMatchObject({ status: 409 });
    expect(crypto.decryptSecret).not.toHaveBeenCalled();
    expect(db.queryOne.mock.calls.some(([sql]) => String(sql).includes("credential_autofilled"))).toBe(false);
  });

  it("returns a conflict when legacy materialization is pruned by newer verified history", async () => {
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("browser_worker_queue_jobs")) return leasedJob;
      if (sql.includes("candidate_employer_accounts")) return null;
      if (sql.includes("source IN ('ae_signup','ae_reset','ae_login')")) return null;
      if (sql.includes("source='worker_signup'")) return null;
      if (sql.includes("credential_autofilled")) return { version_id: "legacy-version-id" };
      if (sql.includes("FROM candidate_employer_credentials")) return {
        login_email: "candidate@example.test", encrypted_password: "enc:stale-legacy", state: "confirmed",
      };
      if (sql.startsWith("INSERT INTO candidate_employer_credential_versions")) return {
        id: "legacy-version-id", source: "worker_signup", login_email: "candidate@example.test",
        encrypted_password: "enc:stale-legacy", state: "confirmed",
      };
      if (sql.includes("SELECT id FROM candidate_employer_credential_versions")) return null;
      return null;
    });
    await expect(getBrowserWorkerCredential(workerRequest, requestId, "https://jobs.example.test"))
      .rejects.toMatchObject({ status: 409 });
    expect(crypto.decryptSecret).not.toHaveBeenCalled();
  });

  it.each(["ae_signup", "ae_reset", "ae_login"])("preserves %s provenance used by pending AE promotion", async source => {
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.startsWith("INSERT INTO candidate_employer_credential_version_events")) return { version_id: requestId };
      if (sql.includes("SELECT id,source,login_email")) return { id: requestId, source, state: "pending",
        login_email: "candidate@example.test", encrypted_password: "enc:ciphertext-only" };
      if (sql.includes("FROM candidate_employer_credentials")) return null;
      if (sql.includes("candidate_employer_accounts")) return { state: "signup_submitted" };
      return leasedJob;
    });
    const result = await getBrowserWorkerCredential(workerRequest, requestId, "https://jobs.example.test");
    expect(result).toEqual({ credential: { portalOrigin: "https://jobs.example.test", loginEmail: "candidate@example.test",
      password: "synthetic-password", state: "pending", accountCreated: false, versionId: requestId, source }, accountState: "signup_submitted" });
    expect(db.queryOne.mock.calls.some(call => String(call[0]).startsWith("INSERT INTO candidate_employer_credential_versions"))).toBe(false);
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
