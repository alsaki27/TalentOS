import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn() }));
const crypto = vi.hoisted(() => ({ encryptSecret: vi.fn(), decryptSecret: vi.fn(), isEncryptionAvailable: vi.fn() }));
vi.mock("@/server/db/neon", () => db);
vi.mock("@/server/security/secretCrypto", () => crypto);
vi.mock("@/server/services/candidateAccountEmail", () => ({ findApprovedLoginEmail: async () => "person@example.test" }));

import { employerLoginSite, listEmployerLogins, parseEmployerLoginInput, saveEmployerLogin } from "@/server/services/employerLoginBook";
import { pruneEmployerCredentialHistorySql } from "@/server/services/employerCredentialHistory";

const candidateId = "22222222-2222-4222-8222-222222222222";
const actorUserId = "33333333-3333-4333-8333-333333333333";
const applicationId = "11111111-1111-4111-8111-111111111111";
const versionId = "55555555-5555-4555-8555-555555555555";
// Made-up values. The real default is only ever a secret on the server.
const standard = "Synthetic#Default2031";
const typed = "synthetic-typed-password";

const insertCall = () => db.queryOne.mock.calls.find(call => String(call[0]).includes("INSERT INTO candidate_employer_credential_versions"));

beforeEach(() => {
  vi.resetAllMocks();
  crypto.isEncryptionAvailable.mockReturnValue(true);
  crypto.encryptSecret.mockImplementation(async (value: string) => `enc:${value.length}`);
  db.query.mockResolvedValue([]);
  db.queryOne.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM candidates WHERE id")) return { id: candidateId };
    if (sql.includes("FROM applications WHERE id")) return { id: applicationId };
    if (sql.includes("INSERT INTO candidate_employer_credential_versions")) return { id: versionId };
    return null;
  });
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("saving a job site login", () => {
  it("keeps only the https site address from any link", () => {
    expect(employerLoginSite(" https://acme.wd1.myworkdayjobs.com/en-US/careers/job/1?source=x ")).toBe("https://acme.wd1.myworkdayjobs.com");
    for (const bad of ["http://acme.example.test", "https://user:pw@acme.example.test", "https://localhost", "not a link", 5])
      expect(() => employerLoginSite(bad)).toThrow(/https link/);
  });

  it("saves a typed password encrypted, for the candidate's own email, and never returns it", async () => {
    const saved = await saveEmployerLogin({ candidateId, actorUserId, site: "https://jobs.example.test/apply/1", kind: "signup", password: typed });
    expect(saved).toEqual({ versionId, site: "https://jobs.example.test", loginEmail: "person@example.test", state: "pending" });
    expect(crypto.encryptSecret).toHaveBeenCalledWith(typed);
    const params = insertCall()?.[1] as unknown[];
    expect(params.slice(0, 7)).toEqual([candidateId, null, "https://jobs.example.test", "person@example.test", `enc:${typed.length}`, "ae_signup", actorUserId]);
    expect(JSON.stringify([saved, params])).not.toContain(typed);
    expect(db.query).toHaveBeenCalledWith(pruneEmployerCredentialHistorySql, [candidateId, "https://jobs.example.test"]);
  });

  it("uses the default password from the server's secret when asked", async () => {
    vi.stubEnv("EMPLOYER_DEFAULT_PASSWORD", standard);
    await saveEmployerLogin({ candidateId, actorUserId, site: "https://jobs.example.test", kind: "login", useDefault: true });
    expect(crypto.encryptSecret).toHaveBeenCalledWith(standard);
    expect((insertCall()?.[1] as unknown[])[5]).toBe("ae_login");
  });

  it("refuses the default when it is not set, a weak password and an unknown candidate", async () => {
    await expect(saveEmployerLogin({ candidateId, actorUserId, site: "https://jobs.example.test", kind: "login", useDefault: true }))
      .rejects.toMatchObject({ code: "default_not_set", status: 409 });
    await expect(saveEmployerLogin({ candidateId, actorUserId, site: "https://jobs.example.test", kind: "login", password: "short" }))
      .rejects.toMatchObject({ code: "invalid_password" });
    db.queryOne.mockResolvedValue(null);
    await expect(saveEmployerLogin({ candidateId, actorUserId, site: "https://jobs.example.test", kind: "login", password: typed }))
      .rejects.toMatchObject({ code: "not_found", status: 404 });
    expect(insertCall()).toBeUndefined();
  });

  it("ties a reset to its ticket, and stores one without a ticket as a login", async () => {
    await saveEmployerLogin({ candidateId, actorUserId, site: "https://jobs.example.test", kind: "reset", password: typed, applicationId });
    expect((insertCall()?.[1] as unknown[]).slice(1, 6)).toEqual([applicationId, "https://jobs.example.test", "person@example.test", `enc:${typed.length}`, "ae_reset"]);
    db.queryOne.mockClear();
    await saveEmployerLogin({ candidateId, actorUserId, site: "https://jobs.example.test", kind: "reset", password: typed, loginEmail: " Other@Example.test " });
    expect((insertCall()?.[1] as unknown[]).slice(1, 6)).toEqual([null, "https://jobs.example.test", "other@example.test", `enc:${typed.length}`, "ae_login"]);
  });

  it("checks the request body", () => {
    expect(parseEmployerLoginInput({ site: "https://jobs.example.test/x", useDefault: true }))
      .toMatchObject({ site: "https://jobs.example.test", kind: "login", useDefault: true });
    for (const bad of [null, [], { site: "https://jobs.example.test", extra: 1 }, { site: "https://jobs.example.test", kind: "other" },
      { site: "https://jobs.example.test", useDefault: true, password: typed }, { site: "https://jobs.example.test", applicationId: "x" }])
      expect(() => parseEmployerLoginInput(bad)).toThrow();
  });
});

describe("listing saved logins", () => {
  it("says whether each uses the default, without the password", async () => {
    vi.stubEnv("EMPLOYER_DEFAULT_PASSWORD", standard);
    crypto.decryptSecret.mockImplementation(async (value: string) => value === "enc:a" ? standard : typed);
    db.query.mockResolvedValue([
      { id: "a", portal_origin: "https://one.example.test", login_email: "person@example.test", encrypted_password: "enc:a", source: "ae_signup", state: "confirmed", created_at: "2027-01-01T00:00:00Z", saved_by: "Dana" },
      { id: "b", portal_origin: "https://two.example.test", login_email: "person@example.test", encrypted_password: "enc:b", source: "worker_signup", state: "pending", created_at: "2027-01-01T00:00:00Z", saved_by: null },
    ]);
    const listed = await listEmployerLogins(candidateId);
    expect(listed.defaultPasswordSet).toBe(true);
    expect(listed.logins.map(login => [login.site, login.usesDefault, login.savedBy])).toEqual([
      ["https://one.example.test", true, "Dana"], ["https://two.example.test", false, "Worker"]]);
    expect(JSON.stringify(listed)).not.toMatch(/enc:|Synthetic|synthetic-typed/);
  });
});
