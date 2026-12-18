import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const m = vi.hoisted(() => ({
  requireCurrentUser: vi.fn(), audit: vi.fn(), set: vi.fn(), list: vi.fn(), listPilot: vi.fn(), addPilot: vi.fn(), removePilot: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireCurrentUser: m.requireCurrentUser }));
vi.mock("@/server/repositories/aiAdminAuditRepository", () => ({ recordAuditEvent: m.audit }));
vi.mock("@/server/services/automationControls", async () => {
  class AutomationControlError extends Error {
    constructor(readonly code: string, readonly status: number, message: string) { super(message); }
  }
  return {
    AutomationControlError,
    AUTOMATION_CONTROL_KEYS: ["ai_apply_pause_all", "ai_apply_ticket_events", "ai_apply_agent_dispatcher", "ae_live_handoff",
      "ats_preparation", "account_recovery", "ai_apply_db_pilot_enrollment"],
    setAutomationControl: m.set, listAutomationControlStates: m.list,
    listPilotCandidates: m.listPilot, addPilotCandidate: m.addPilot, removePilotCandidate: m.removePilot,
  };
});

import { GET as listControls } from "@/app/api/automation/controls/route";
import { PUT as putControl } from "@/app/api/automation/controls/[key]/route";
import { POST as postPause } from "@/app/api/automation/pause/route";
import { GET as listPilot, POST as addPilot } from "@/app/api/automation/pilot-candidates/route";
import { DELETE as deletePilot } from "@/app/api/automation/pilot-candidates/[candidateId]/route";
import { AutomationControlError } from "@/server/services/automationControls";

const USER = "11111111-1111-4111-8111-111111111111";
const CAND = "22222222-2222-4222-8222-222222222222";
const json = (body: unknown, method = "POST") => new Request("https://t.test/api/automation/x", {
  method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
}) as never;

function asRole(role: string | null) {
  m.requireCurrentUser.mockImplementation(async (roles?: string[]) => {
    if (!role) return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
    if (roles && !roles.includes(role)) return { response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
    return { context: { profile: { user_id: USER, email: "a@b.test", role } } };
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  m.audit.mockResolvedValue(undefined);
  m.list.mockResolvedValue([]);
  m.set.mockResolvedValue({ key: "ae_live_handoff", effective: true });
  m.listPilot.mockResolvedValue([]);
  m.addPilot.mockResolvedValue({ candidateId: CAND, name: null, active: true, addedAt: "2026-12-12T00:00:00.000Z", note: null });
  m.removePilot.mockResolvedValue(true);
  asRole("admin");
});

describe("automation API roles", () => {
  it("rejects application engineers and anonymous callers on every route", async () => {
    for (const role of ["application_engineer", null]) {
      asRole(role);
      const params = { params: Promise.resolve({ key: "ae_live_handoff" }) };
      const responses = await Promise.all([
        listControls(),
        putControl(json({ enabled: true, reason: "Because" }, "PUT"), params),
        postPause(json({ paused: true, reason: "Because" })),
        listPilot(), addPilot(json({ candidateId: CAND, reason: "Because" })),
        deletePilot(json({ reason: "Because" }, "DELETE"), { params: Promise.resolve({ candidateId: CAND }) }),
      ]);
      for (const response of responses) expect(response.status).toBe(role ? 403 : 401);
    }
    expect(m.set).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });

  it("lets managers read controls with no-store caching", async () => {
    asRole("manager");
    const response = await listControls();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ controls: [] });
  });
});

describe("control writes", () => {
  const params = (key: string) => ({ params: Promise.resolve({ key }) });

  it("validates key, body and reason length", async () => {
    expect((await putControl(json({ enabled: true, reason: "Because" }, "PUT"), params("nope"))).status).toBe(404);
    expect((await putControl(json({ enabled: "yes", reason: "Because" }, "PUT"), params("ae_live_handoff"))).status).toBe(400);
    expect((await putControl(json({ enabled: true, reason: "no" }, "PUT"), params("ae_live_handoff"))).status).toBe(400);
    expect((await putControl(json({ enabled: true, reason: "x".repeat(301) }, "PUT"), params("ae_live_handoff"))).status).toBe(400);
    expect((await putControl(json({ enabled: true }, "PUT"), params("ae_live_handoff"))).status).toBe(400);
    expect(m.set).not.toHaveBeenCalled();
  });

  it("writes and audits a change", async () => {
    const response = await putControl(json({ enabled: true, reason: "  Pilot week  " }, "PUT"), params("ae_live_handoff"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(m.set).toHaveBeenCalledWith("ae_live_handoff", true, "Pilot week", USER);
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "automation_control_changed", actorUserId: USER, metadata: { key: "ae_live_handoff", enabled: true, reason: "Pilot week" },
    }));
  });

  it("returns 409 when the environment ceiling is off and does not audit", async () => {
    m.set.mockRejectedValue(new AutomationControlError("env_ceiling_off", 409, "AE_LIVE_HANDOFF_ENABLED is off"));
    const response = await putControl(json({ enabled: true, reason: "Pilot week" }, "PUT"), params("ae_live_handoff"));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "env_ceiling_off" });
    expect(m.audit).not.toHaveBeenCalled();
  });
});

describe("pause", () => {
  it("requires a boolean and a reason, then audits automation_pause_changed", async () => {
    expect((await postPause(json({ paused: "yes", reason: "Because" }))).status).toBe(400);
    expect((await postPause(json({ paused: true, reason: "" }))).status).toBe(400);
    const response = await postPause(json({ paused: true, reason: "Incident" }));
    expect(await response.json()).toEqual({ paused: true });
    expect(m.set).toHaveBeenCalledWith("ai_apply_pause_all", true, "Incident", USER);
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "automation_pause_changed" }));
  });
});

describe("pilot candidates", () => {
  it("lists, adds and removes with validation and audit", async () => {
    expect((await listPilot()).status).toBe(200);
    expect((await addPilot(json({ candidateId: "nope", reason: "Because" }))).status).toBe(400);
    expect((await addPilot(json({ candidateId: CAND, reason: "x" }))).status).toBe(400);
    const added = await addPilot(json({ candidateId: CAND, note: "First", reason: "Pilot week" }));
    expect(added.status).toBe(200);
    expect(m.addPilot).toHaveBeenCalledWith(CAND, "First", USER);
    expect(m.audit).toHaveBeenLastCalledWith(expect.objectContaining({ action: "automation_pilot_changed" }));

    const bad = await deletePilot(json({ reason: "no" }, "DELETE"), { params: Promise.resolve({ candidateId: CAND }) });
    expect(bad.status).toBe(400);
    const removed = await deletePilot(json({ reason: "Done piloting" }, "DELETE"), { params: Promise.resolve({ candidateId: CAND }) });
    expect(await removed.json()).toEqual({ removed: true });
    expect(m.audit).toHaveBeenCalledTimes(2);
    m.removePilot.mockResolvedValue(false);
    expect((await deletePilot(json({ reason: "Done piloting" }, "DELETE"), { params: Promise.resolve({ candidateId: CAND }) })).status).toBe(404);
  });
});
