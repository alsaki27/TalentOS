import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), query: vi.fn(), queryOne: vi.fn() }));
vi.mock("@/lib/auth", () => ({ ALL_USER_ROLES: ["admin"], requireCurrentUser: mocks.auth }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query, queryOne: mocks.queryOne }));
vi.mock("@/server/runtimeConfig", () => ({ configuredSharedGmailEmail: () => "shared@example.com" }));
import { GET } from "@/app/api/inbox/account-mail/route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ context: { profile: { user_id: "staff" } }, response: null });
  mocks.queryOne.mockResolvedValue({ total: 1 });
  mocks.query.mockResolvedValue([{ id: "mail-1", category: "password_reset",
    candidate_name: "Candidate", sender_email: "accounts@employer.example",
    sent_at: "2026-12-10T12:00:00Z" }]);
});

it("returns a staff-only account-mail list without message content", async () => {
  const response = await GET(new NextRequest("https://talentos.test/api/inbox/account-mail?category=password_reset"));
  const data = await response.json();
  expect(response.status).toBe(200);
  expect(data.events[0].category).toBe("password_reset");
  expect(JSON.stringify(data)).not.toContain("body_text");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});

it("rejects an invalid candidate filter and an unauthenticated request", async () => {
  expect((await GET(new NextRequest("https://talentos.test/api/inbox/account-mail?candidateId=bad"))).status).toBe(400);
  mocks.auth.mockResolvedValue({ response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) });
  expect((await GET(new NextRequest("https://talentos.test/api/inbox/account-mail"))).status).toBe(401);
  expect(mocks.query).not.toHaveBeenCalled();
});
