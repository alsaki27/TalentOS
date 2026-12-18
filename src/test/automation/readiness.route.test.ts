import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({ requireUser: vi.fn(), build: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireCurrentUser: mocks.requireUser }));
vi.mock("@/server/services/automationReadiness", () => ({ buildPilotReadiness: mocks.build }));

const GET = async () => (await import("@/app/api/automation/readiness/route")).GET();

function allowRoles(role: string) {
  mocks.requireUser.mockImplementation(async (roles?: string[]) =>
    roles?.includes(role)
      ? { context: { profile: { role } }, response: null }
      : { context: null, response: NextResponse.json({ error: "Permission denied" }, { status: 403 }) });
}

describe("GET /api/automation/readiness", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.build.mockResolvedValue({ generatedAt: "now", ready: false, summary: { pass: 0, fail: 0, unknown: 0 }, checks: [] });
  });
  it.each(["admin", "manager"])("allows %s with no-store", async role => {
    allowRoles(role);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await response.json()).checks).toEqual([]);
  });
  it.each(["application_engineer", "recruiter", "reviewer", "candidate"])("returns 403 for %s without building", async role => {
    allowRoles(role);
    expect((await GET()).status).toBe(403);
    expect(mocks.build).not.toHaveBeenCalled();
  });
  it("asks for admin and manager only, and returns 503 if assembly throws", async () => {
    allowRoles("admin");
    await GET();
    expect(mocks.requireUser).toHaveBeenCalledWith(["admin", "manager"]);
    mocks.build.mockRejectedValueOnce(new Error("secret detail"));
    const response = await GET();
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("secret detail");
  });
});
