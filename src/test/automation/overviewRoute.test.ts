import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(), build: vi.fn(), controls: vi.fn(), paused: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireCurrentUser: mocks.requireUser }));
vi.mock("@/server/services/automationOverview", () => ({ buildAutomationOverview: mocks.build }));
vi.mock("@/server/services/automationControls", () => ({
  listAutomationControlStates: mocks.controls, isAiApplyPaused: mocks.paused,
}));

import { existsSync } from "node:fs";
import path from "node:path";

// The route imports automationControls.ts, which lands with the controls work.
// Until that file exists the route cannot be resolved, so this suite is skipped
// rather than faked; it runs as soon as the module is present.
const controlsLanded = existsSync(path.join(process.cwd(), "src/server/services/automationControls.ts"));
const GET = async () => (await import("@/app/api/automation/overview/route")).GET();

function allowRoles(role: string) {
  mocks.requireUser.mockImplementation(async (roles?: string[]) =>
    roles?.includes(role)
      ? { context: { profile: { role } }, response: null }
      : { context: null, response: NextResponse.json({ error: "Permission denied" }, { status: 403 }) });
}

describe.skipIf(!controlsLanded)("GET /api/automation/overview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.build.mockResolvedValue({ generatedAt: "now", missing: [] });
  });

  it.each(["admin", "manager", "application_engineer"])("allows %s", async (role) => {
    allowRoles(role);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ generatedAt: "now", missing: [] });
  });

  it.each(["recruiter", "reviewer", "candidate"])("returns 403 for %s", async (role) => {
    allowRoles(role);
    const response = await GET();
    expect(response.status).toBe(403);
    expect(mocks.build).not.toHaveBeenCalled();
  });

  it("passes the controls service functions through and returns 503 if assembly throws", async () => {
    allowRoles("admin");
    await GET();
    expect(mocks.build).toHaveBeenCalledWith({ controls: mocks.controls, paused: mocks.paused });
    mocks.build.mockRejectedValueOnce(new Error("x"));
    expect((await GET()).status).toBe(503);
  });
});
