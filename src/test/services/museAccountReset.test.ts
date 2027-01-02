import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn() }));
const mail = vi.hoisted(() => ({ findRecentEmployerAccountEmails: vi.fn(), readVerifiedEmployerAccountRecoveryMessage: vi.fn() }));
vi.mock("@/server/db/neon", () => db);
vi.mock("@/server/security/secretCrypto", () => ({ encryptSecret: async () => "enc:x", isEncryptionAvailable: () => true }));
vi.mock("@/server/repositories/gmailIntegrationRepository", () => ({ listActiveSharedGmailAccount: async () => ({ id: "box" }) }));
vi.mock("@/server/services/candidateAccountEmail", () => ({ findApprovedLoginEmail: async () => "one@example.test" }));
vi.mock("@/server/services/employerAccountRecoveryEmailLocator", () => mail);

import { readMuseAccountEmail, saveMuseAccountPassword, saveMuseSiteLogin } from "@/server/services/museAccountReset";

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

describe("Muse saving a login on any job site", () => {
  const candidate = "22222222-2222-4222-8222-222222222222";
  const muse = "33333333-3333-4333-8333-333333333333";
  const owner = "44444444-4444-4444-8444-444444444444";
  const input = { applicationId, siteOrigin: "https://careers.example.test/jobs/9", password: "synthetic-login-password", kind: "signup",
    keyCandidateId: null, keyOwnerUserId: owner };
  const rows = (found: Record<string, unknown> | null, lastMuse: string | null = null) => async (sql: string) => sql.includes("LEFT JOIN muse_claims") ? found
    : sql.includes("ORDER BY claimed_at DESC") ? (lastMuse ? { claimed_by: lastMuse } : null)
    : sql.includes("INSERT INTO candidate_employer_credential_versions") ? { id: "v9" } : { id: "row" };
  const inserted = () => (db.queryOne.mock.calls.find(call => String(call[0]).includes("INSERT INTO candidate_employer_credential_versions"))?.[1] as unknown[])?.slice(0, 7);

  it("saves for a claimed ticket under its Muse and notes it on the ticket without the password", async () => {
    db.queryOne.mockImplementation(rows({ candidate_id: candidate, status: "in_progress", claimed_by: muse, muse_number: 2 }));
    await expect(saveMuseSiteLogin(input)).resolves.toEqual({ status: "saved", versionId: "v9", site: "https://careers.example.test", loginEmail: "one@example.test" });
    expect(inserted()).toEqual([candidate, applicationId, "https://careers.example.test", "one@example.test", "enc:x", "ae_signup", muse]);
    const notes = db.query.mock.calls.filter(call => String(call[0]).includes("application_events"));
    expect(notes).toHaveLength(1);
    expect(JSON.stringify(notes)).not.toContain(input.password);
  });

  it("accepts an applied ticket nobody holds, under the key's owner", async () => {
    db.queryOne.mockImplementation(rows({ candidate_id: candidate, status: "applied", claimed_by: null, muse_number: null }));
    await expect(saveMuseSiteLogin({ ...input, kind: undefined })).resolves.toMatchObject({ status: "saved" });
    expect(inserted()).toEqual([candidate, applicationId, "https://careers.example.test", "one@example.test", "enc:x", "ae_login", owner]);
  });

  it("accepts a candidate with no ticket and another login email", async () => {
    db.queryOne.mockImplementation(rows(null));
    await expect(saveMuseSiteLogin({ ...input, applicationId: undefined, candidateId: candidate, loginEmail: "Two@Example.test" })).resolves.toMatchObject({ loginEmail: "two@example.test" });
    expect(inserted()).toEqual([candidate, null, "https://careers.example.test", "two@example.test", "enc:x", "ae_signup", owner]);
    expect(db.query.mock.calls.filter(call => String(call[0]).includes("application_events"))).toHaveLength(0);
  });

  it("refuses a missing ticket, another candidate's ticket, a key bound elsewhere and a key with no owner", async () => {
    db.queryOne.mockImplementation(rows(null));
    await expect(saveMuseSiteLogin(input)).rejects.toMatchObject({ code: "ticket_unavailable" });
    await expect(saveMuseSiteLogin({ ...input, applicationId: undefined })).rejects.toMatchObject({ code: "validation_error" });
    db.queryOne.mockImplementation(rows({ candidate_id: candidate, status: "applied", claimed_by: null, muse_number: null }));
    await expect(saveMuseSiteLogin({ ...input, candidateId: owner })).rejects.toMatchObject({ code: "candidate_mismatch" });
    await expect(saveMuseSiteLogin({ ...input, keyCandidateId: owner })).rejects.toMatchObject({ code: "forbidden" });
    await expect(saveMuseSiteLogin({ ...input, keyOwnerUserId: null })).rejects.toMatchObject({ code: "key_owner_required" });
    expect(inserted()).toBeUndefined();
  });

  it("records an ownerless key's save under the most recent Muse login", async () => {
    db.queryOne.mockImplementation(rows({ candidate_id: candidate, status: "applied", claimed_by: null, muse_number: null }, muse));
    await expect(saveMuseSiteLogin({ ...input, keyOwnerUserId: null })).resolves.toMatchObject({ status: "saved" });
    expect(inserted()?.[6]).toBe(muse);
  });

  it("refuses a bad link, a weak password and an unknown kind", async () => {
    db.queryOne.mockImplementation(rows({ candidate_id: candidate, status: "in_progress", claimed_by: muse, muse_number: 2 }));
    await expect(saveMuseSiteLogin({ ...input, siteOrigin: "http://careers.example.test" })).rejects.toMatchObject({ code: "invalid_site" });
    await expect(saveMuseSiteLogin({ ...input, password: "short" })).rejects.toMatchObject({ code: "invalid_password" });
    await expect(saveMuseSiteLogin({ ...input, kind: "reset" })).rejects.toMatchObject({ code: "validation_error" });
  });
});
