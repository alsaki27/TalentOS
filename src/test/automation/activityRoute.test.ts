import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({ requireUser: vi.fn(), query: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireCurrentUser: mocks.requireUser }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query }));

import { GET } from "@/app/api/automation/activity/route";

const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";

function allowRoles(role: string) {
  mocks.requireUser.mockImplementation(async (roles?: string[]) =>
    roles?.includes(role)
      ? { context: { profile: { role } }, response: null }
      : { context: null, response: NextResponse.json({ error: "Permission denied" }, { status: 403 }) });
}
const get = (qs = "") => GET(new NextRequest(`http://localhost/api/automation/activity${qs}`));

describe("GET /api/automation/activity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.query.mockResolvedValue([]);
  });

  it.each(["admin", "manager", "application_engineer"])("allows %s", async (role) => {
    allowRoles(role);
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ events: [] });
  });

  it("returns 403 for other roles without querying", async () => {
    allowRoles("recruiter");
    expect((await get()).status).toBe(403);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("defaults the limit to 100 and passes validated filters as parameters", async () => {
    allowRoles("application_engineer");
    await get(`?applicationId=${UUID_A}&candidateId=${UUID_B}`);
    const [sql, params] = mocks.query.mock.calls[0];
    expect(String(sql)).toMatch(/ORDER BY created_at DESC, id DESC/);
    expect(params).toEqual([UUID_A, UUID_B, 100]);
  });

  it("accepts limit 1 and 200", async () => {
    allowRoles("admin");
    expect((await get("?limit=1")).status).toBe(200);
    expect((await get("?limit=200")).status).toBe(200);
    expect(mocks.query.mock.calls.map((call) => call[1][2])).toEqual([1, 200]);
  });

  it.each(["?limit=0", "?limit=201", "?limit=-5", "?limit=abc", "?limit=1.5", "?limit=",
    "?applicationId=nope", `?applicationId=${UUID_A}x`, "?candidateId=1", "?candidateId="])(
    "rejects %s with 400", async (qs) => {
      allowRoles("admin");
      const response = await get(qs);
      expect(response.status).toBe(400);
      expect(mocks.query).not.toHaveBeenCalled();
    });

  it("shapes events and returns payload as stored", async () => {
    allowRoles("manager");
    mocks.query.mockResolvedValue([{
      id: UUID_A, created_at: "2026-12-12T10:00:00.000Z", application_id: UUID_A, candidate_id: UUID_B,
      stage: "routing", event_type: "routed", actor_type: "agent", automation_id: "ai_apply_blocker_triage",
      payload: { reasonCode: "captcha" },
    }, {
      id: UUID_B, created_at: new Date("2026-12-12T09:00:00Z"), application_id: UUID_A, candidate_id: UUID_B,
      stage: "s", event_type: "e", actor_type: "system", automation_id: null, payload: null,
    }]);
    const body = await (await get()).json();
    expect(body.events[0]).toEqual({
      id: UUID_A, createdAt: "2026-12-12T10:00:00.000Z", applicationId: UUID_A, candidateId: UUID_B,
      stage: "routing", eventType: "routed", actorType: "agent", automationId: "ai_apply_blocker_triage",
      payload: { reasonCode: "captcha" },
    });
    expect(body.events[1]).toMatchObject({ createdAt: "2026-12-12T09:00:00.000Z", automationId: null, payload: {} });
  });

  it("returns an empty list when the table is missing and 503 on other failures", async () => {
    allowRoles("admin");
    mocks.query.mockRejectedValueOnce(Object.assign(new Error('relation "ai_apply_ticket_events" does not exist'), { code: "42P01" }));
    const missing = await get();
    expect(missing.status).toBe(200);
    expect(await missing.json()).toEqual({ events: [] });
    mocks.query.mockRejectedValueOnce(new Error("down"));
    expect((await get()).status).toBe(503);
  });
});
