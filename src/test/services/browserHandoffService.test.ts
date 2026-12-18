import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";

const mocks = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn(), answerQuestionsForApplications: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query, queryOne: mocks.queryOne }));
// The automation controls default off; these tests exercise the feature itself, so turn the dial on.
vi.mock("@/server/services/automationControls", () => ({
  isAutomationEffective: async () => true,
  isAutomationEnabledIgnoringPause: async () => true,
  isAutomationEffectiveCached: () => true,
  isAiApplyPaused: async () => false,
  refreshAutomationSnapshot: async () => undefined,
  dbPilotCandidateIdsCached: () => null,
  dbPilotEnrollmentActiveCached: () => false,
}));
vi.mock("@/server/services/aiApplyTicketAnswers", () => ({
  getAiTicketQuestionsForApplications: mocks.answerQuestionsForApplications,
}));
import { aeHandoffAction, expireHandoffs, listAeAssist, pollBrowserHandoff, reportBrowserHandoff, workerHandoffAction } from
  "@/server/services/browserHandoffService";

const requestId = "10000000-0000-4000-8000-000000000001";
const ticketId = "10000000-0000-4000-8000-000000000002";
const aeId = "10000000-0000-4000-8000-000000000003";
const gateKey = "10000000-0000-4000-8000-000000000004";
const headers = { Authorization: `Bearer tbwq_${"a".repeat(64)}`,
  "X-Browser-Worker-Lease": `tblq_${"b".repeat(64)}` };
const worker = (path: string) => new Request(`https://talent.skarion.com/api/browser-worker/v3/${path}`, { headers });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.answerQuestionsForApplications.mockResolvedValue(new Map());
  vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

it("lets the registered worker reach only the new handoff machine paths", async () => {
  for (const [path, method] of [
    [`jobs/${requestId}/handoff`, "POST"], [`handoffs/${ticketId}`, "GET"], [`handoffs/${ticketId}`, "POST"],
  ]) {
    const response = await middleware(new NextRequest(`https://talent.skarion.com/api/browser-worker/v3/${path}`,
      { method, headers }));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  }
  expect((await middleware(new NextRequest(`https://talent.skarion.com/api/browser-worker/v3/handoffs/${ticketId}/other`,
    { headers }))).status).toBe(401);
});

it("pins a reported gate to the leased request, profile, and posting origin", async () => {
  mocks.queryOne.mockResolvedValue({ id: ticketId, status: "queued",
    deadline_at: "2026-12-10T20:20:00Z", lease_expires_at: "2026-12-10T20:01:30Z" });
  const result = await reportBrowserHandoff(worker(`jobs/${requestId}/handoff`), requestId,
    { gateKey, phase: "gate", reason: "captcha_required", origin: "https://www.linkedin.com", profileVersion: "v1" });
  expect(result.ticketId).toBe(ticketId);
  expect(mocks.queryOne.mock.calls[0][0]).toContain("q.profile_version=$8");
  expect(mocks.queryOne.mock.calls[0][0]).toContain("q.queue_lane='ai_apply'");
  await expect(reportBrowserHandoff(worker(`jobs/${requestId}/handoff`), requestId,
    { gateKey, phase: "gate", reason: "captcha_required", origin: "http://www.linkedin.com", profileVersion: "v1" }))
    .rejects.toMatchObject({ status: 400 });
});

it("renews only a live worker lease and allows a duplicate completion acknowledgment", async () => {
  mocks.queryOne.mockResolvedValueOnce({ id: ticketId, status: "focused", phase: "gate",
    deadline_at: "2026-12-10T20:20:00Z", lease_expires_at: "2026-12-10T20:01:30Z" });
  expect((await pollBrowserHandoff(worker(`handoffs/${ticketId}`), ticketId)).status).toBe("focused");
  expect(mocks.queryOne.mock.calls[0][0]).toContain("q.lease_expires_at>now()");
  mocks.queryOne.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: ticketId, status: "resolved" });
  expect(await workerHandoffAction(worker(`handoffs/${ticketId}`), ticketId, { action: "resolved" }))
    .toMatchObject({ status: "resolved", duplicate: true });
});

it("shows assigned review work but rejects AE-triggered worker submission", async () => {
  mocks.query.mockImplementation(async (statement: string) => statement.includes("SELECT t.id,t.phase")
    ? [{ id: ticketId }] : statement.includes("SELECT a.id AS application_id,a.app_number,a.candidate_id")
      ? [] : statement.includes("SELECT a.id AS application_id")
      ? [{ application_id: requestId }] : []);
  const desk = await listAeAssist(aeId, false);
  expect(desk).toMatchObject({ viewerId: aeId, handoffs: [{ id: ticketId }], reviewTickets: [{ application_id: requestId }] });
  expect(mocks.query.mock.calls.find(call => call[0].includes("SELECT t.id,t.phase"))?.[1]).toEqual([aeId, false]);
  const answerQuery = mocks.query.mock.calls.find(call => call[0].includes("q.result->>'reason' IN"));
  expect(answerQuery?.[0]).toContain("COALESCE(a.application_stage,a.ae_stage)='ready_for_application'");
  expect(answerQuery?.[0]).toContain("a.assigned_to_user_id=$1");
  expect(answerQuery?.[0]).toContain("a.assigned_to_user_id IS NULL");
  expect(answerQuery?.[1]).toEqual([aeId, false]);
  await expect(aeHandoffAction(ticketId, aeId, false, { action: "submit" }))
    .rejects.toMatchObject({ status: 400 });
  await expect(reportBrowserHandoff(worker(`jobs/${requestId}/handoff`), requestId,
    { gateKey, phase: "review", reason: "final_review_ready", origin: "https://www.linkedin.com", profileVersion: "v1" }))
    .rejects.toMatchObject({ status: 400 });
  expect(mocks.queryOne).not.toHaveBeenCalled();
});

it.each(["cancel", "unresolved"] as const)("lets an assigned AE close a parked gate as %s", async action => {
  mocks.queryOne.mockResolvedValue({ id: ticketId, status: "unresolved" });
  await expect(aeHandoffAction(ticketId, aeId, false, { action })).resolves.toMatchObject({ status: "unresolved" });
  const sql = mocks.queryOne.mock.calls.at(-1)?.[0] as string;
  expect(sql).toContain("t.status='parked'");
  expect(sql).toContain("q.status='parked'");
  expect(sql).toContain("status='needs_human'");
  expect(mocks.queryOne.mock.calls.at(-1)?.[1]).toContain(action === "cancel" ? "parked_cancelled" : "parked_unresolved");
});

it("exposes handoff expiry for its scheduled route and enforces age and park-cycle caps", async () => {
  mocks.query.mockResolvedValue([]);
  await expireHandoffs();
  const sql = mocks.query.mock.calls[0][0] as string;
  expect(sql).toContain("t.created_at<=now()-interval '48 hours'");
  expect(sql).toContain("e.action='park'");
  expect(sql).toContain("parked_gate_exhausted");
});

it("keeps assigned review tickets visible before the live handoff flag or migration is enabled", async () => {
  vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "false");
  mocks.query.mockImplementation(async (statement: string) => statement.includes("a.app_number,a.candidate_id")
    ? [] : [{ application_id: requestId }]);
  const desk = await listAeAssist(aeId, false);
  expect(desk).toMatchObject({ enabled: false, handoffs: [], reviewTickets: [{ application_id: requestId }] });
  expect(mocks.query).toHaveBeenCalledTimes(2);
});

it("omits stale or empty answer tickets and scopes candidate lookups to the AE", async () => {
  mocks.query.mockImplementation(async (statement: string) => statement.includes("a.app_number,a.candidate_id")
    ? [{ application_id: requestId, candidate_id: gateKey }]
    : statement.includes("SELECT a.id AS application_id") ? [] : []);
  mocks.queryOne.mockResolvedValue(null);

  const desk = await listAeAssist(aeId, false);

  expect(desk.answerTickets).toEqual([{ application_id: requestId, candidate_id: gateKey }]);
  expect(desk.answerTickets[0]).not.toHaveProperty("questions");
  const candidateQuery = mocks.query.mock.calls.find(call => call[0].includes("q.result->>'reason' IN"));
  expect(candidateQuery?.[0]).toContain("a.assigned_to_user_id=$1");
  expect(candidateQuery?.[0]).toContain("a.assigned_to_user_id IS NULL");
  expect(candidateQuery?.[1]).toEqual([aeId, false]);
  expect(candidateQuery?.[0]).toContain("ORDER BY CASE WHEN a.assigned_to_user_id=$1 THEN 0 ELSE 1 END");
  expect(mocks.answerQuestionsForApplications).toHaveBeenCalledWith([], aeId);
});

it("batches questions only for assigned tickets and leaves unassigned tickets claimable without answer data", async () => {
  mocks.query.mockImplementation(async (statement: string) => statement.includes("q.result->>'reason' IN")
    ? [
      { application_id: requestId, candidate_id: gateKey, assigned_to_user_id: aeId, candidate_name: "Assigned" },
      { application_id: ticketId, candidate_id: gateKey, assigned_to_user_id: null, candidate_name: "Unassigned" },
    ] : []);
  mocks.answerQuestionsForApplications.mockResolvedValue(new Map([[requestId,
    { candidateId: gateKey, questions: ["Can you work onsite?"], runId: "run-1" }]]));

  const desk = await listAeAssist(aeId, false);

  expect(mocks.answerQuestionsForApplications).toHaveBeenCalledWith([requestId], aeId);
  expect(desk.canManageAssignments).toBe(false);
  expect(desk.answerTickets).toEqual([
    expect.objectContaining({ application_id: requestId, assigned_to_user_id: aeId,
      questions: ["Can you work onsite?"], runId: "run-1" }),
    expect.objectContaining({ application_id: ticketId, assigned_to_user_id: null }),
  ]);
  expect(desk.answerTickets[1]).not.toHaveProperty("questions");
});

it("does not expose a stale answer form if the ticket changed candidates or owners during refresh", async () => {
  mocks.query.mockImplementation(async (sql: string) => sql.includes("q.result->>'reason' IN") ? [
    { application_id: requestId, candidate_id: gateKey, assigned_to_user_id: aeId },
    { application_id: ticketId, candidate_id: gateKey, assigned_to_user_id: aeId },
  ] : []);
  mocks.answerQuestionsForApplications.mockResolvedValue(new Map([[requestId,
    { candidateId: "different-candidate", questions: ["Can you work onsite?"] }]]));
  const desk = await listAeAssist(aeId, false);
  expect(mocks.answerQuestionsForApplications).toHaveBeenCalledWith([requestId, ticketId], aeId);
  expect(desk.answerTickets).toEqual([]);
});
