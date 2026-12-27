import { describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const requireCurrentUser = vi.fn(async (_roles?: string[]) => ({
  context: null,
  response: NextResponse.json({ error: "Permission denied" }, { status: 403 }),
}));
vi.mock("@/lib/auth", () => ({ requireCurrentUser }));

describe("backup routes", () => {
  it("are for admins only", async () => {
    const routes = [
      (await import("@/app/api/ops/export/route")).GET,
      (await import("@/app/api/ops/backups/route")).GET,
      (await import("@/app/api/ops/restore/route")).POST,
    ];
    for (const route of routes) {
      requireCurrentUser.mockClear();
      expect((await route({} as never)).status).toBe(403);
      expect(requireCurrentUser).toHaveBeenCalledWith(["admin"]);
    }
  });
});
