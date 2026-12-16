import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ queryOne: vi.fn() }));
const queue = vi.hoisted(() => ({ withQueueLease: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ queryOne: db.queryOne }));
vi.mock("@/server/services/browserWorkerQueueService", () => ({
  BrowserWorkerQueueError: class extends Error { constructor(public status: number, message: string) { super(message); } },
  withQueueLease: queue.withQueueLease,
}));

import { getBrowserWorkerAccountContext } from "@/server/services/browserWorkerAccountContext";

const candidateId = "10000000-0000-4000-8000-000000000002";
const requestId = "10000000-0000-4000-8000-000000000001";
const job = { id: requestId, candidate_id: candidateId, queue_lane: "ai_apply", job_url: "https://acme.myworkdayjobs.com/role" };
const request = new Request("https://talentos.test/account-context");

describe("leased browser worker account context", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    queue.withQueueLease.mockImplementation(async (_request, _id, read) => read(job));
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("candidate_employer_accounts")) return null;
      if (sql.includes("candidate_employer_credential_versions")) return {
        state: "confirmed", encrypted_password: "enc:never-return-this",
      };
      return null;
    });
  });

  it("returns tenant ledger state and credential availability without credential material", async () => {
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("candidate_employer_accounts")) return { state: "signup_confirmed", login_email: "candidate@example.test", last_event_at: "2026-12-16T12:00:00Z" };
      if (sql.includes("candidate_employer_credential_versions")) return { state: "confirmed", login_email: "candidate@example.test", encrypted_password: "enc:never-return-this" };
      return null;
    });
    const result = await getBrowserWorkerAccountContext(request, requestId, "https://acme.myworkdayjobs.com");
    expect(result).toEqual({ candidateId, portalOrigin: "https://acme.myworkdayjobs.com", portalKey: "https://acme.myworkdayjobs.com",
      accountState: "confirmed", credentialAvailable: true, credentialState: "confirmed", observedAt: "2026-12-16T12:00:00Z" });
    expect(JSON.stringify(result)).not.toContain("never-return-this");
    expect(db.queryOne.mock.calls.map(call => call[1])).toEqual([
      [candidateId, "https://acme.myworkdayjobs.com"], [candidateId, "https://acme.myworkdayjobs.com", "candidate@example.test"],
    ]);
  });

  it("reports unknown ledger state and unavailable credential without claiming the employer account is absent", async () => {
    db.queryOne.mockResolvedValue(null);
    const result = await getBrowserWorkerAccountContext(request, requestId, "https://acme.myworkdayjobs.com");
    expect(result).toMatchObject({ accountState: "unknown", credentialAvailable: false, credentialState: null, observedAt: null });
  });

  it("does not offer an origin-scoped Greenhouse credential for a different tenant login", async () => {
    const greenhouseJob = { ...job, job_url: "https://boards.greenhouse.io/acme/roles/1" };
    queue.withQueueLease.mockImplementation(async (_request, _id, read) => read(greenhouseJob));
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("candidate_employer_accounts")) return {
        state: "signin_submitted", login_email: "acme-user@example.test", last_event_at: "2026-12-16T12:00:00Z",
      };
      if (sql.includes("candidate_employer_credential_versions")) return {
        state: "confirmed", login_email: "beta-user@example.test", encrypted_password: "enc:tenant-beta-secret",
      };
      return null;
    });

    const result = await getBrowserWorkerAccountContext(request, requestId, "https://boards.greenhouse.io");
    expect(result.portalKey).toBe("https://boards.greenhouse.io/acme");
    expect(result).toMatchObject({ accountState: "pending", credentialAvailable: false, credentialState: null });
    expect(JSON.stringify(result)).not.toContain("beta-user");
  });

  it("keeps shared-host credential availability false even when acme and beta use the same email", async () => {
    const greenhouseJob = { ...job, job_url: "https://boards.greenhouse.io/acme/roles/1" };
    queue.withQueueLease.mockImplementation(async (_request, _id, read) => read(greenhouseJob));
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("candidate_employer_accounts")) return {
        state: "signin_submitted", login_email: "candidate@example.test", last_event_at: "2026-12-16T12:00:00Z",
      };
      if (sql.includes("candidate_employer_credential_versions")) return {
        state: "confirmed", login_email: "candidate@example.test", encrypted_password: "enc:shared-origin-secret",
      };
      return null;
    });

    const result = await getBrowserWorkerAccountContext(request, requestId, "https://boards.greenhouse.io");
    expect(result).toMatchObject({ portalKey: "https://boards.greenhouse.io/acme", accountState: "pending",
      credentialAvailable: false, credentialState: null });
    expect(db.queryOne.mock.calls.some(([sql]) => String(sql).includes("candidate_employer_credential_versions"))).toBe(false);
  });

  it("requires the requested origin to match the leased job", async () => {
    await expect(getBrowserWorkerAccountContext(request, requestId, "https://other.example.test"))
      .rejects.toMatchObject({ status: 403 });
    expect(db.queryOne).not.toHaveBeenCalled();
  });
});
