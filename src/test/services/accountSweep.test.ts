import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn() }));
const mail = vi.hoisted(() => ({ findRecentEmployerAccountEmails: vi.fn(), readVerifiedEmployerAccountRecoveryMessage: vi.fn() }));
const control = vi.hoisted(() => ({ isAutomationEffective: vi.fn() }));
vi.mock("@/server/db/neon", () => db);
vi.mock("@/server/security/secretCrypto", () => ({ encryptSecret: async () => "enc:x", isEncryptionAvailable: () => true }));
vi.mock("@/server/repositories/gmailIntegrationRepository", () => ({ listActiveSharedGmailAccount: async () => ({ id: "box" }) }));
vi.mock("@/server/services/candidateAccountEmail", () => ({ findApprovedLoginEmail: async () => "one@example.test" }));
vi.mock("@/server/services/employerAccountRecoveryEmailLocator", () => mail);
vi.mock("@/server/services/automationControls", () => control);
vi.mock("@/server/services/browserWorkerQueueService", () => ({
  BrowserWorkerQueueError: class extends Error { constructor(readonly status: number, message: string) { super(message); } },
  workerHash: () => "hash",
}));

import { accountSweep } from "@/server/services/accountSweep";

const request = new Request("https://talent.example/api");
const candidateId = "11111111-1111-4111-8111-111111111111";
const attemptId = "22222222-2222-4222-8222-222222222222";
const origin = "https://acme.wd1.myworkdayjobs.com";
const opened = "2026-12-01T10:00:00.000Z";
const attempt = { candidate_id: candidateId, portal_origin: origin, login_email: "one@example.test", occurred_at: opened };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.ACCOUNT_SWEEP_WORKER = "Lab";
  control.isAutomationEffective.mockResolvedValue(true);
});
afterEach(() => { delete process.env.ACCOUNT_SWEEP_WORKER; });

describe("account password sweep", () => {
  it("is off until the owner names a worker, and while the reset bot is paused", async () => {
    delete process.env.ACCOUNT_SWEEP_WORKER;
    await expect(accountSweep(request, { action: "list" })).rejects.toMatchObject({ status: 404 });
    process.env.ACCOUNT_SWEEP_WORKER = "Lab";
    control.isAutomationEffective.mockResolvedValue(false);
    await expect(accountSweep(request, { action: "list" })).rejects.toMatchObject({ status: 404 });
    expect(db.queryOne).not.toHaveBeenCalled();
  });

  it("refuses any other worker", async () => {
    db.queryOne.mockResolvedValue(null);
    await expect(accountSweep(request, { action: "list" })).rejects.toMatchObject({ status: 403 });
    expect(db.queryOne.mock.calls[0][1]).toEqual(["hash", "Lab"]);
  });

  it("opens an attempt only for a Workday site, and only when the account is due", async () => {
    db.queryOne.mockResolvedValue({ id: "worker" });
    await expect(accountSweep(request, { action: "start", candidateId, origin: "https://evil.example" })).rejects.toMatchObject({ status: 400 });
    db.queryOne.mockReset().mockResolvedValueOnce({ id: "worker" }).mockResolvedValueOnce(null);
    await expect(accountSweep(request, { action: "start", candidateId, origin })).rejects.toMatchObject({ status: 409 });
    db.queryOne.mockReset().mockResolvedValueOnce({ id: "worker" }).mockResolvedValueOnce({ id: "event" });
    await expect(accountSweep(request, { action: "start", candidateId, origin })).resolves.toMatchObject({ loginEmail: "one@example.test" });
  });

  it("returns only a link that arrived after the attempt, on this employer's own site", async () => {
    db.queryOne.mockResolvedValueOnce({ id: "worker" }).mockResolvedValueOnce(attempt);
    mail.findRecentEmployerAccountEmails.mockResolvedValue({ matches: [
      { receivedAt: "2026-12-01T09:50:00.000Z" }, { receivedAt: "2026-12-01T10:00:30.000Z" }], failed: [] });
    mail.readVerifiedEmployerAccountRecoveryMessage.mockResolvedValue({ status: "verified", html: "",
      text: `https://other.wd1.myworkdayjobs.com/careers/passwordreset/zzz ${origin}/careers/passwordreset/abc` });
    await expect(accountSweep(request, { action: "link", attemptId })).resolves.toEqual({ status: "found", link: `${origin}/careers/passwordreset/abc` });
    expect(mail.readVerifiedEmployerAccountRecoveryMessage).toHaveBeenCalledTimes(1);
  });

  it("saves the password encrypted, and never over a confirmed one", async () => {
    db.queryOne.mockResolvedValueOnce({ id: "worker" }).mockResolvedValueOnce(attempt).mockResolvedValueOnce({ candidate_id: candidateId });
    await expect(accountSweep(request, { action: "save", attemptId, password: "Sup3r!Secret-pass" })).resolves.toEqual({ status: "saved" });
    expect(JSON.stringify(db.queryOne.mock.calls)).not.toContain("Sup3r!Secret-pass");
    db.queryOne.mockReset().mockResolvedValueOnce({ id: "worker" }).mockResolvedValueOnce(attempt).mockResolvedValueOnce(null);
    await expect(accountSweep(request, { action: "save", attemptId, password: "Sup3r!Secret-pass" })).rejects.toMatchObject({ status: 409 });
  });

  it("does nothing for an attempt this worker did not open, and rejects extra fields", async () => {
    db.queryOne.mockResolvedValueOnce({ id: "worker" }).mockResolvedValueOnce(null);
    await expect(accountSweep(request, { action: "confirm", attemptId })).rejects.toMatchObject({ status: 404 });
    db.queryOne.mockReset().mockResolvedValueOnce({ id: "worker" });
    await expect(accountSweep(request, { action: "link", attemptId, origin })).rejects.toMatchObject({ status: 400 });
    expect(db.query).not.toHaveBeenCalled();
  });
});
