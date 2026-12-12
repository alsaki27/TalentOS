import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { parseEmployerAccountObservation } from "@/lib/employerAccountObservation";

const mocks = vi.hoisted(() => ({ queryOne: vi.fn(), execute: vi.fn(), save: vi.fn(), list: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ queryOne: mocks.queryOne, execute: mocks.execute }));
vi.mock("@/server/services/employerAccountLedgerService", () => ({
  saveEmployerAccountObservation: mocks.save, listEmployerAccounts: mocks.list,
}));
import { POST, GET } from "@/app/api/extension/v1/submission-records/accounts/route";

const candidate = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const event = { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", candidate_id: candidate,
  instance_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", page_url: "https://jobs.ashbyhq.com/acme/sign-up",
  login_email: "Applicant@Example.com", event_type: "signup_submitted", password_field_seen: true,
  occurred_at: "2026-12-10T12:00:00Z" };
const request = (body: unknown = event) => new NextRequest("https://talentos.test/api/extension/v1/submission-records/accounts", {
  method: "POST", headers: { authorization: "Bearer tos_test", "X-TalentOS-Client": "recorder-test" }, body: JSON.stringify(body),
});

describe("employer account observations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queryOne.mockImplementation(async (sql: string) => sql.includes("extension_api_keys")
      ? { id: "key", scopes: ["extension:submission-records:write"], candidate_id: null, owner_user_id: "owner" }
      : { user_id: "owner" });
    mocks.save.mockResolvedValue({ id: "account", state: "signup_submitted" });
    mocks.list.mockResolvedValue([]);
  });
  it("stores only a scoped observation and strips account URLs to the portal", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
      candidateId: candidate, pageUrl: "https://jobs.ashbyhq.com/acme", loginEmail: "applicant@example.com",
      passwordFieldSeen: true,
    }), "owner", "key");
  });
  it("rejects passwords, reset tokens and unknown payload fields", async () => {
    for (const invalid of [
      { ...event, password: "secret" },
      { ...event, page_url: "https://jobs.ashbyhq.com/acme/reset?token=secret" },
      { ...event, login_email: "a@example.com", verification_code: "123456" },
    ]) expect((await POST(request(invalid))).status).toBe(400);
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("enforces candidate scope for writes and reads", async () => {
    mocks.queryOne.mockImplementation(async (sql: string) => sql.includes("extension_api_keys")
      ? { id: "key", scopes: ["extension:submission-records:write"], candidate_id: candidate, owner_user_id: "owner" }
      : { user_id: "owner" });
    expect((await POST(request({ ...event, candidate_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }))).status).toBe(403);
    const read = new NextRequest("https://talentos.test/api/extension/v1/submission-records/accounts?candidate_id=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", {
      headers: { authorization: "Bearer tos_test", "X-TalentOS-Client": "recorder-test" },
    });
    expect((await GET(read)).status).toBe(403);
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it("normalizes replay identity and keeps shared ATS tenants separate", () => {
    const parsed = parseEmployerAccountObservation(event);
    expect(parseEmployerAccountObservation({ ...event, id: event.id.toUpperCase(), login_email: "applicant@example.com" }).contentHash)
      .toBe(parsed.contentHash);
    expect(parseEmployerAccountObservation({ ...event, page_url: "https://jobs.ashbyhq.com/other/sign-up" }).portalKey)
      .not.toBe(parsed.portalKey);
    const ukg = parseEmployerAccountObservation({ ...event,
      page_url: "https://recruiting.ultipro.com/ABC1111/Jobs/123" });
    expect(ukg.portalOrigin).toBe("https://recruiting.ultipro.com");
    expect(ukg.portalKey).toBe("https://recruiting.ultipro.com");
  });
});
