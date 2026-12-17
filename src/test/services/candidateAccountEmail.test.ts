import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ queryOne: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ queryOne: db.queryOne }));

import { approvedLoginEmail } from "@/server/services/candidateAccountEmail";

describe("approved candidate account email", () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("prefers the active candidate's dedicated account email and preserves its case", async () => {
    db.queryOne.mockResolvedValue({ account_email: " Account@Example.Test ", email: "profile@example.test" });
    await expect(approvedLoginEmail("10000000-0000-4000-8000-000000000001")).resolves.toBe("Account@Example.Test");
    expect(db.queryOne.mock.calls[0][0]).toContain("c.status='active'");
  });

  it("falls back to the active candidate profile email when account_email is invalid", async () => {
    db.queryOne.mockResolvedValue({ account_email: "not an email", email: " Person@Example.Test " });
    await expect(approvedLoginEmail("10000000-0000-4000-8000-000000000001")).resolves.toBe("Person@Example.Test");
  });

  it("returns no account email when the candidate is inactive, missing, or has no valid email", async () => {
    db.queryOne.mockResolvedValue(null);
    await expect(approvedLoginEmail("10000000-0000-4000-8000-000000000001")).resolves.toBeNull();
    db.queryOne.mockResolvedValue({ account_email: "bad", email: "also bad" });
    await expect(approvedLoginEmail("10000000-0000-4000-8000-000000000001")).resolves.toBeNull();
  });
});
