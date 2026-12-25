import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireCurrentUser: vi.fn(), applyDestination: vi.fn(), decide: vi.fn(), list: vi.fn(),
  route: vi.fn(), audit: vi.fn(), release: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  APPLICATION_WORKER_ROLES: ["admin", "manager", "application_engineer"],
  requireCurrentUser: mocks.requireCurrentUser,
}));
vi.mock("@/server/services/aiApplyAgents/aiApplySuggestionDesk", () => ({
  applyAiApplyDestinationSuggestionForViewer: mocks.applyDestination,
  decideAiApplySuggestionForViewer: mocks.decide,
  listAiApplySuggestionDesk: mocks.list,
}));
vi.mock("@/server/services/aiApplyAgents/postingLiveness", () => ({ releasePostingHold: mocks.release }));
vi.mock("@/server/services/aiApplyRoutingService", () => ({ routeAiApplyTicket: mocks.route }));
vi.mock("@/server/repositories/aiAdminAuditRepository", () => ({ recordAuditEvent: mocks.audit }));

import { PATCH } from "@/app/api/ae-assist/suggestions/route";

const suggestionId = "10000000-0000-4000-8000-000000000003";
const userId = "10000000-0000-4000-8000-000000000001";
const request = (body: object) => new Request("http://localhost/api/ae-assist/suggestions", {
  method: "PATCH", headers: { Origin: "http://localhost", "Content-Type": "application/json" }, body: JSON.stringify(body),
});

beforeEach(() => {
  mocks.requireCurrentUser.mockResolvedValue({ context: { user: { id: userId }, profile: {
    user_id: userId, email: "ae@example.test", role: "application_engineer",
  } }, response: null });
  mocks.applyDestination.mockResolvedValue({ applicationId: "10000000-0000-4000-8000-000000000004",
    destinationUrl: "https://boards.greenhouse.io/acme/jobs/123" });
  mocks.route.mockResolvedValue({ status: "queued", requestId: "10000000-0000-4000-8000-000000000006", reason: null });
  mocks.audit.mockResolvedValue(undefined);
  mocks.release.mockResolvedValue(undefined);
});
afterEach(() => { vi.resetAllMocks(); });

it("applies an accepted destination proposal and routes only its bound ticket", async () => {
  const response = await PATCH(request({ suggestionId, decision: "accepted", kind: "destination_resolution" }) as never);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ status: "accepted", route: { status: "queued" } });
  expect(mocks.applyDestination).toHaveBeenCalledWith({ suggestionId, viewerId: userId, canManage: false });
  expect(mocks.route).toHaveBeenCalledWith("10000000-0000-4000-8000-000000000004", userId, `destination:${suggestionId}`);
  expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "ai_apply_destination_accepted" }));
  expect(mocks.decide).not.toHaveBeenCalled();
});

it("does not mark a destination accepted through the generic decision path", async () => {
  mocks.applyDestination.mockResolvedValue(null);
  const response = await PATCH(request({ suggestionId, decision: "accepted", kind: "destination_resolution" }) as never);
  expect(response.status).toBe(404);
  expect(mocks.decide).not.toHaveBeenCalled();
  expect(mocks.route).not.toHaveBeenCalled();
});

it("keeps ordinary review decisions on the generic path", async () => {
  mocks.decide.mockResolvedValue(true);
  const response = await PATCH(request({ suggestionId, decision: "rejected", kind: "candidate_fact_request" }) as never);
  expect(response.status).toBe(200);
  expect(mocks.decide).toHaveBeenCalledWith(expect.objectContaining({ suggestionId, decision: "rejected" }));
  expect(mocks.route).not.toHaveBeenCalled();
});

it("restarts pickup after a rejection, and keeps the saved decision if that fails", async () => {
  mocks.decide.mockResolvedValue(true);
  mocks.release.mockRejectedValue(new Error("database unavailable"));
  const response = await PATCH(request({ suggestionId, decision: "rejected", kind: "posting_closed" }) as never);
  expect(response.status).toBe(200);
  expect(mocks.release).toHaveBeenCalledWith(suggestionId);
  expect(mocks.audit).toHaveBeenCalled();
});
