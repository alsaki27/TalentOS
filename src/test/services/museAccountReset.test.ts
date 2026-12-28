import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn() }));
const mail = vi.hoisted(() => ({ findRecentEmployerAccountEmails: vi.fn(), readVerifiedEmployerAccountRecoveryMessage: vi.fn() }));
vi.mock("@/server/db/neon", () => db);
vi.mock("@/server/security/secretCrypto", () => ({ encryptSecret: async () => "enc:x", isEncryptionAvailable: () => true }));
vi.mock("@/server/repositories/gmailIntegrationRepository", () => ({ listActiveSharedGmailAccount: async () => ({ id: "box" }) }));
vi.mock("@/server/services/candidateAccountEmail", () => ({ findApprovedLoginEmail: async () => "one@example.test" }));
vi.mock("@/server/services/employerAccountRecoveryEmailLocator", () => mail);

import { readMuseAccountEmail, saveMuseAccountPassword } from "@/server/services/museAccountReset";

const applicationId = "11111111-1111-4111-8111-111111111111";
const site = "https://acme.wd1.myworkdayjobs.com";
const ticket = { candidate_id: "c1", status: "in_progress", claimed_by: "u1", muse_number: 2, job_url: "https://www.linkedin.com/jobs/view/1" };
const base = { applicationId, siteOrigin: site, kind: undefined, keyCandidateId: null };

beforeEach(() => { vi.clearAllMocks(); db.query.mockResolvedValue([]); });

describe("Muse password reset", () => {
  it("refuses a ticket no Muse has claimed, before touching the mailbox", async () => {
    db.queryOne.mockResolvedValue(null);
    await expect(readMuseAccountEmail(base)).rejects.toMatchObject({ code: "ticket_not_claimed" });
    expect(mail.findRecentEmployerAccountEmails).not.toHaveBeenCalled();
  });

  it("refuses an unsupported site and a site other than the ticket's own", async () => {
    await expect(readMuseAccountEmail({ ...base, siteOrigin: "https://evil.example" })).rejects.toMatchObject({ code: "site_not_supported" });
    db.queryOne.mockResolvedValue({ ...ticket, job_url: "https://other.wd1.myworkdayjobs.com/job/1" });
    await expect(readMuseAccountEmail(base)).rejects.toMatchObject({ code: "site_mismatch" });
  });

  it("returns only this employer's Workday link and notes the use without it", async () => {
    db.queryOne.mockResolvedValue(ticket);
    mail.findRecentEmployerAccountEmails.mockResolvedValue({ matches: [{ receivedAt: "2026-12-01T10:00:00.000Z" }], failed: [] });
    mail.readVerifiedEmployerAccountRecoveryMessage.mockResolvedValue({ status: "verified", html: "",
      text: `${site}/careers/passwordreset/abc https://other.wd1.myworkdayjobs.com/careers/passwordreset/zzz` });
    await expect(readMuseAccountEmail(base)).resolves.toMatchObject({ status: "found", links: [`${site}/careers/passwordreset/abc`] });
    expect(JSON.stringify(db.query.mock.calls)).not.toContain("passwordreset");
  });

  it("saves the password encrypted", async () => {
    db.queryOne.mockResolvedValueOnce(ticket).mockResolvedValueOnce({ id: "v1" });
    await expect(saveMuseAccountPassword({ ...base, password: "Sup3r!Secret-pass" })).resolves.toEqual({ status: "saved", versionId: "v1" });
    expect(JSON.stringify([db.queryOne.mock.calls, db.query.mock.calls])).not.toContain("Sup3r!Secret-pass");
  });
});
