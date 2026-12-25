import { beforeEach, describe, expect, it, vi } from "vitest";
import { queryOne } from "@/server/db/neon";
import { ultiproEmployer, ultiproSignInFitsTicket } from "@/server/services/ultiproAccounts";

vi.mock("@/server/db/neon", () => ({ queryOne: vi.fn() }));

const origin = "https://recruiting2.ultipro.com";
const path = "/ABC1000abcde/JobBoard/11111111-2222-3333-4444-555555555555/OpportunityDetail?opportunityId=66666666-7777-8888-9999-aaaaaaaaaaaa";
const candidate = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("UltiPro accounts are separate for each employer", () => {
  beforeEach(() => { vi.mocked(queryOne).mockReset(); });

  it("reads the employer from an exact posting only", () => {
    expect(ultiproEmployer(origin + path)).toBe("ABC1000ABCDE");
    for (const url of [`${origin}/ABC1000ABCDE`, `https://signin-us.ultipro.com${path}`, `http://recruiting2.ultipro.com${path}`,
      `https://recruiting2.ultipro.com.evil.example${path}`, "not a url"]) expect(ultiproEmployer(url)).toBeNull();
  });
  it("fits only when no other employer's sign-in is saved, and never on a missing answer", async () => {
    vi.mocked(queryOne).mockResolvedValueOnce({ other: false }).mockResolvedValueOnce({ other: true }).mockResolvedValueOnce(null);
    await expect(ultiproSignInFitsTicket(candidate, origin + path)).resolves.toBe(true);
    expect(queryOne).toHaveBeenCalledWith(expect.any(String), [candidate, origin, "ABC1000ABCDE"]);
    await expect(ultiproSignInFitsTicket(candidate, origin + path)).resolves.toBe(false);
    await expect(ultiproSignInFitsTicket(candidate, origin + path)).resolves.toBe(false);
  });
  it("does not look anything up for a page that is not a posting", async () => {
    await expect(ultiproSignInFitsTicket(candidate, `${origin}/ABC1000ABCDE/JobBoard`)).resolves.toBe(false);
    expect(queryOne).not.toHaveBeenCalled();
  });
});
