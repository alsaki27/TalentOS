import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  query: vi.fn(),
  queryOne: vi.fn(),
  execute: vi.fn(),
  audit: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireCurrentUser: mocks.requireUser }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query, queryOne: mocks.queryOne, execute: mocks.execute }));
vi.mock("@/server/repositories/aiAdminAuditRepository", () => ({ recordAuditEvent: mocks.audit }));

import { NextRequest } from "next/server";
import { PATCH } from "@/app/api/admin/ai-apply-agents/route";

function request(body: unknown) {
  return new NextRequest("http://localhost/api/admin/ai-apply-agents", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("AI Apply agent settings API", () => {
  const previousApproval = process.env.AI_APPLY_AGENT_AUTO_APPROVED_IDS;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.AI_APPLY_AGENT_AUTO_APPROVED_IDS;
    mocks.requireUser.mockResolvedValue({
      context: { profile: { user_id: "actor-1", email: "manager@example.invalid", role: "manager" } },
      response: null,
    });
    mocks.queryOne.mockResolvedValueOnce({ id: "ai_apply_answer_matcher" }).mockResolvedValueOnce({
      automation_id: "ai_apply_answer_matcher", mode: "shadow", auto_min_confidence: 0.92, max_calls_per_hour: 45,
    });
    mocks.execute.mockResolvedValue({ rowCount: 1 });
    mocks.audit.mockResolvedValue(undefined);
  });

  afterEach(() => {
    if (previousApproval === undefined) delete process.env.AI_APPLY_AGENT_AUTO_APPROVED_IDS;
    else process.env.AI_APPLY_AGENT_AUTO_APPROVED_IDS = previousApproval;
  });

  it("allows a manager to set shadow mode and records an audit event", async () => {
    const response = await PATCH(request({ automationId: "ai_apply_answer_matcher", mode: "shadow", autoMinConfidence: 0.92, maxCallsPerHour: 45 }));
    expect(response.status).toBe(200);
    expect(mocks.execute).toHaveBeenCalledOnce();
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "agent_setting_changed", automationId: "ai_apply_answer_matcher",
      metadata: { mode: "shadow", autoMinConfidence: 0.92, maxCallsPerHour: 45 },
    }));
  });

  it("refuses auto mode unless the deployment owner allowlist includes the agent", async () => {
    const response = await PATCH(request({ automationId: "ai_apply_answer_matcher", mode: "auto", autoMinConfidence: 0.92 }));
    expect(response.status).toBe(400);
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("rejects unknown agents and unauthorized roles", async () => {
    const unknown = await PATCH(request({ automationId: "other_agent", mode: "shadow", autoMinConfidence: null }));
    expect(unknown.status).toBe(400);
    mocks.requireUser.mockResolvedValueOnce({ context: null, response: Response.json({ error: "Permission denied" }, { status: 403 }) });
    const denied = await PATCH(request({ automationId: "ai_apply_answer_matcher", mode: "shadow", autoMinConfidence: null }));
    expect(denied.status).toBe(403);
  });
});
