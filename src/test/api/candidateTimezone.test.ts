import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
const mocks = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireCurrentUser: mocks.auth, ALL_USER_ROLES: ["admin", "application_engineer"] }));
import { GET } from "@/app/api/candidates/timezone/route";
beforeEach(() => mocks.auth.mockResolvedValue({ context: { profile: { role: "admin" } } }));
const request = (location: string) => new NextRequest(`http://localhost/api/candidates/timezone?location=${encodeURIComponent(location)}`);
it("requires a staff session before doing a location lookup", async () => {
  mocks.auth.mockResolvedValue({ response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) });
  expect((await GET(request("Montreal, QC, Canada"))).status).toBe(401);
});
it("returns worldwide timezone information without writing a profile", async () => {
  const response = await GET(request("Montreal, QC, Canada"));
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await response.json()).toMatchObject({ status: "resolved", timezone: "America/Toronto" });
});
it("rejects oversized lookup input", async () => {
  expect((await GET(request("x".repeat(301)))).status).toBe(400);
});
