import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ role: "admin" as string | null }));
const service = vi.hoisted(() => ({ summary: vi.fn(), page: vi.fn(), schema: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  requireCurrentUser: async (roles: string[]) => {
    if (auth.role === null) return { context: null, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
    return roles.includes(auth.role) ? { context: { id: "u" }, response: null }
      : { context: null, response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  },
}));
vi.mock("@/server/services/stalledTickets", () => ({ readStalledSummary: service.summary, listStalledTickets: service.page }));
vi.mock("@/server/services/aiApplySchemaPresence", () => ({ readAiApplySchemaPresence: service.schema }));

import { GET as schema } from "@/app/api/automation/schema-presence/route";
import { GET as summary } from "@/app/api/automation/stalled/route";
import { GET as tickets } from "@/app/api/automation/stalled/tickets/route";

const list = (query = "") => tickets(new NextRequest("http://localhost/api/automation/stalled/tickets" + query));
const all = [["summary", () => summary(), service.summary], ["tickets", () => list(), service.page],
  ["schema", () => schema(), service.schema]] as const;

describe.each(all)("stopped ticket %s endpoint", (_name, call, read) => {
  beforeEach(() => { auth.role = "admin"; read.mockReset().mockResolvedValue({ ok: true }); });

  it.each(["admin", "manager"])("serves a %s without caching", async role => {
    auth.role = role;
    const response = await call();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it.each([null, "application_engineer", "recruiter", "reviewer", "candidate"])("refuses %s before reading", async role => {
    auth.role = role;
    expect((await call()).status).toBe(role === null ? 401 : 403);
    expect(read).not.toHaveBeenCalled();
  });

  it("does not leak a database message", async () => {
    read.mockRejectedValue(new Error("password=secret relation missing"));
    const response = await call();
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("secret");
  });
});

describe("stopped ticket cursor", () => {
  beforeEach(() => { auth.role = "admin"; service.page.mockReset().mockResolvedValue({ tickets: [], nextCursor: null }); });

  it("passes a ticket id through and rejects anything else", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect((await list("?after=" + id)).status).toBe(200);
    expect(service.page).toHaveBeenLastCalledWith(id);
    expect((await list("?after=1%20OR%201")).status).toBe(400);
    expect(service.page).toHaveBeenCalledTimes(1);
  });
});
