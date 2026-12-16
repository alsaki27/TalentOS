import { beforeEach, describe, expect, it, vi } from "vitest";

const actorId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const caseId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const observationId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const jobId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const mocks = vi.hoisted(() => ({ requireCurrentUser: vi.fn(), queryOne: vi.fn(), approve: vi.fn(), reject: vi.fn() }));

vi.mock("@/lib/auth", () => ({ requireCurrentUser: mocks.requireCurrentUser }));
vi.mock("@/server/db/neon", () => ({ queryOne: mocks.queryOne }));
vi.mock("@/server/services/jobApplicationRouteService", () => ({
  approveJobApplicationRouteObservation: mocks.approve,
  rejectJobApplicationRouteObservation: mocks.reject,
  jobApplicationRouteObservationsEnabled: () => true,
  exactPublicHttpsUrl: (value: unknown) => {
    if (typeof value !== "string" || value.trim() !== value || value.length > 2048 || /[\\\u0000-\u001f\u007f]/.test(value)) return null;
    try {
      const parsed = new URL(value);
      if (parsed.href !== value || parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port ||
          parsed.hostname.includes(":") || parsed.hostname.endsWith(".") || /\.(?:local|internal|test|example|invalid)$/.test(parsed.hostname)) return null;
      return parsed.href;
    } catch { return null; }
  },
}));

import { PATCH } from "@/app/api/admin/application-routes/[id]/route";

function request(body: unknown, origin = "http://localhost") {
  return new Request(`http://localhost/api/admin/application-routes/${caseId}`, {
    method: "PATCH", headers: { origin, host: "localhost", "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

const snapshot = (latest = observationId, owner: string | null = actorId, version = 7) => ({
  id: caseId, job_id: jobId, latest_observation_id: latest, owner_user_id: owner, route_version: version, status: "assigned",
});

describe("admin application route case mutations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED", "true");
    mocks.requireCurrentUser.mockResolvedValue({ context: { user: { id: actorId } }, response: null });
    mocks.queryOne.mockResolvedValue(snapshot());
    mocks.approve.mockResolvedValue({ outcome: "accepted", destinationStatus: "verified", routeVersion: 8 });
    mocks.reject.mockResolvedValue({ outcome: "accepted", destinationStatus: "rejected", routeVersion: 8 });
  });

  it("keeps the mutation admin-only and same-origin", async () => {
    mocks.requireCurrentUser.mockResolvedValueOnce({ response: new Response("forbidden", { status: 403 }) });
    const body = { action: "claim", reason: "Taking ownership", expectedRouteVersion: 7, expectedOwnerUserId: null, idempotencyKey: "claim-key-123" };
    expect((await PATCH(request(body), { params: Promise.resolve({ id: caseId }) })).status).toBe(403);
    expect(mocks.queryOne).not.toHaveBeenCalled();

    const forbidden = await PATCH(request(body, "https://attacker.invalid"), { params: Promise.resolve({ id: caseId }) });
    expect(forbidden.status).toBe(403);
    expect(mocks.queryOne).not.toHaveBeenCalled();
  });

  it("binds a correction to the claimed owner, current version and exact current observation", async () => {
    const body = { action: "propose_correction", expectedRouteVersion: 7, expectedObservationId: observationId,
      routeKind: "external", destinationUrl: "https://apply.example.org/jobs/42", reason: "Observed the employer link",
      idempotencyKey: "proposal-key-123" };
    mocks.queryOne.mockResolvedValueOnce(snapshot()).mockResolvedValueOnce({
      outcome: "needs_review", observation_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", route_version: 8, destination_status: "review",
    });
    const response = await PATCH(request(body), { params: Promise.resolve({ id: caseId }) });
    expect(response.status).toBe(200);
    expect(mocks.queryOne).toHaveBeenNthCalledWith(2, expect.stringContaining("propose_job_application_route_correction"), [
      caseId, actorId, 7, observationId, "external", "https://apply.example.org/jobs/42", "Observed the employer link", "proposal-key-123", expect.any(String),
    ]);
    expect((await response.json()).observationId).toBe("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee");
  });

  it("rejects unsafe corrected URLs and stale observation IDs before writing", async () => {
    const base = { action: "propose_correction", expectedRouteVersion: 7, expectedObservationId: observationId,
      routeKind: "external", reason: "Observed the employer link", idempotencyKey: "proposal-key-123" };
    const unsafe = await PATCH(request({ ...base, destinationUrl: "https://user:pass@127.0.0.1/private" }), { params: Promise.resolve({ id: caseId }) });
    expect(unsafe.status).toBe(400);
    expect(mocks.queryOne).toHaveBeenCalledTimes(1);
    expect(mocks.queryOne.mock.calls[0][0]).not.toContain("propose_job_application_route_correction");

    vi.clearAllMocks();
    mocks.requireCurrentUser.mockResolvedValue({ context: { user: { id: actorId } }, response: null });
    mocks.queryOne.mockResolvedValueOnce(snapshot("ffffffff-ffff-4fff-8fff-ffffffffffff"));
    mocks.queryOne.mockResolvedValueOnce({ outcome: "stale", observation_id: null, route_version: 8, destination_status: "review" });
    const stale = await PATCH(request({ ...base, destinationUrl: "https://apply.example.org/jobs/42" }), { params: Promise.resolve({ id: caseId }) });
    expect(stale.status).toBe(409);
    expect(mocks.queryOne).toHaveBeenCalledTimes(2);
    expect(mocks.queryOne.mock.calls[1][0]).toContain("propose_job_application_route_correction");
  });
});
