import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queryOne: vi.fn(), transaction: vi.fn(), withLease: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ queryOne: mocks.queryOne, sql: () => ({ transaction: mocks.transaction }) }));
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
vi.mock("@/server/security/secretCrypto", () => ({
  encryptSecret: vi.fn(), decryptSecret: vi.fn(), isEncryptionAvailable: () => true,
}));
vi.mock("@/server/repositories/gmailIntegrationRepository", () => ({ listActiveSharedGmailAccount: vi.fn() }));
vi.mock("@/server/services/employerAccountRecoveryEmailLocator", () => ({
  locateEmployerAccountRecoveryEmail: vi.fn(), readVerifiedEmployerAccountRecoveryMessage: vi.fn(),
}));
vi.mock("@/server/services/browserWorkerQueueService", () => ({
  BrowserWorkerQueueError: class BrowserWorkerQueueError extends Error {
    constructor(public status: number, message: string) { super(message); }
  },
  leaseHash: () => "fixture-lease-hash",
  withQueueLease: mocks.withLease,
}));

import { expireEmployerAccountRecovery, reportEmployerRecoveryOutcome } from "@/server/services/accountRecoveryBroker";

const requestId = "11111111-1111-4111-8111-111111111111";
const recoveryId = "22222222-2222-4222-8222-222222222222";
const job = { id: requestId, candidate_id: "33333333-3333-4333-8333-333333333333",
  application_id: "44444444-4444-4444-8444-444444444444", worker_id: "55555555-5555-4555-8555-555555555555",
  job_url: "https://careers.example.test/role" };

describe("account recovery lease guards and expiry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ACCOUNT_RECOVERY_ENABLED", "true");
    vi.stubEnv("ACCOUNT_RECOVERY_ORIGINS", "https://careers.example.test");
    mocks.withLease.mockImplementation(async (_request: Request, _id: unknown,
      callback: (value: typeof job) => Promise<unknown>) => callback(job));
  });
  afterEach(() => vi.unstubAllEnvs());

  it("rechecks the feature kill switch inside every existing lease-bound flow", async () => {
    vi.stubEnv("ACCOUNT_RECOVERY_ENABLED", "false");
    await expect(reportEmployerRecoveryOutcome(new Request("https://talentos.test"), requestId, recoveryId,
      { outcome: "verified" })).rejects.toMatchObject({ status: 404 });
    expect(mocks.queryOne).not.toHaveBeenCalled();
  });

  it("rechecks the portal allowlist against the leased ticket origin", async () => {
    vi.stubEnv("ACCOUNT_RECOVERY_ORIGINS", "https://other.example.test");
    await expect(reportEmployerRecoveryOutcome(new Request("https://talentos.test"), requestId, recoveryId,
      { outcome: "verified" })).rejects.toMatchObject({ status: 403 });
    expect(mocks.queryOne).not.toHaveBeenCalled();
  });

  it("skips cleanup safely until all migration 177 tables exist", async () => {
    mocks.queryOne.mockResolvedValueOnce({ tables_ready: false });
    await expect(expireEmployerAccountRecovery()).resolves.toEqual({ expired: 0, tablesReady: false });
    expect(mocks.queryOne).toHaveBeenCalledOnce();
  });

  it("runs expiry cleanup even when the recovery feature is disabled", async () => {
    vi.stubEnv("ACCOUNT_RECOVERY_ENABLED", "false");
    mocks.queryOne.mockResolvedValueOnce({ tables_ready: true }).mockResolvedValueOnce({ expired: 3 });
    await expect(expireEmployerAccountRecovery()).resolves.toEqual({ expired: 3, tablesReady: true });
    expect(mocks.queryOne).toHaveBeenCalledTimes(2);
  });
});
