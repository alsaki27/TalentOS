import { beforeEach, describe, expect, it, vi } from "vitest";

const ctl = vi.hoisted(() => ({ effective: vi.fn(), ignoring: vi.fn() }));
const gmail = vi.hoisted(() => vi.fn());
vi.mock("@/server/db/neon", () => ({ queryOne: vi.fn(), sql: () => ({ transaction: vi.fn() }) }));
vi.mock("@/server/services/automationControls", () => ({
  isAutomationEffective: ctl.effective, isAutomationEnabledIgnoringPause: ctl.ignoring,
}));
vi.mock("@/server/security/secretCrypto", () => ({ encryptSecret: vi.fn(), decryptSecret: vi.fn(), isEncryptionAvailable: () => true }));
vi.mock("@/server/repositories/gmailIntegrationRepository", () => ({ listActiveSharedGmailAccount: gmail }));
vi.mock("@/server/services/employerAccountRecoveryEmailLocator", () => ({
  locateEmployerAccountRecoveryEmail: vi.fn(), readVerifiedEmployerAccountRecoveryMessage: vi.fn(),
}));
vi.mock("@/server/services/browserWorkerQueueService", () => ({
  BrowserWorkerQueueError: class BrowserWorkerQueueError extends Error {
    constructor(public status: number, message: string) { super(message); }
  },
  leaseHash: () => "h",
  withQueueLease: vi.fn(),
}));
import { requestEmployerAccountRecovery } from "@/server/services/accountRecoveryBroker";

const ID = "11111111-1111-4111-8111-111111111111";
const request = () => requestEmployerAccountRecovery(new Request("https://t.test"), ID,
  { origin: "https://careers.example.test", kind: "password_reset" });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ACCOUNT_RECOVERY_ENABLED", "true");
  vi.stubEnv("ACCOUNT_RECOVERY_ORIGINS", "https://careers.example.test");
  gmail.mockResolvedValue(null);
});

describe("account recovery gate", () => {
  it("refuses new recovery when the control is off or AI Apply is paused", async () => {
    ctl.effective.mockResolvedValue(false);
    await expect(request()).rejects.toMatchObject({ status: 404, message: "Account recovery is disabled" });
    expect(ctl.effective).toHaveBeenCalledWith("account_recovery");
  });
  it("refuses when the environment ceiling is off even if the control is on", async () => {
    vi.stubEnv("ACCOUNT_RECOVERY_ENABLED", "false");
    ctl.effective.mockResolvedValue(true);
    await expect(request()).rejects.toMatchObject({ status: 404 });
  });
  it("proceeds past the gate when environment and control allow it", async () => {
    ctl.effective.mockResolvedValue(true);
    await expect(request()).rejects.toMatchObject({ status: 503, message: "Shared recovery mailbox is unavailable" });
  });
});
