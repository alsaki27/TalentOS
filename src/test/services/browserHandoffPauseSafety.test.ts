import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn(), effective: vi.fn(), enabledIgnoringPause: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query, queryOne: mocks.queryOne }));
vi.mock("@/server/services/automationControls", () => ({
  isAutomationEffective: mocks.effective,
  isAutomationEnabledIgnoringPause: mocks.enabledIgnoringPause,
  isAiApplyPaused: async () => true,
  refreshAutomationSnapshot: async () => undefined,
  isAutomationEffectiveCached: () => true,
  dbPilotCandidateIdsCached: () => null,
  dbPilotEnrollmentActiveCached: () => false,
}));
vi.mock("@/server/services/aiApplyTicketAnswers", () => ({ getAiTicketQuestionsForApplications: async () => new Map() }));
import { aeHandoffAction, listAeAssist, pollBrowserHandoff, reportBrowserHandoff, workerHandoffAction } from
  "@/server/services/browserHandoffService";

const requestId = "20000000-0000-4000-8000-000000000001";
const ticketId = "20000000-0000-4000-8000-000000000002";
const aeId = "20000000-0000-4000-8000-000000000003";
const gateKey = "20000000-0000-4000-8000-000000000004";
const worker = () => new Request(`https://talentos.test/api/browser-worker/v3/handoffs/${ticketId}`, {
  headers: { authorization: `Bearer tbwq_${"a".repeat(64)}`, "X-Browser-Worker-Lease": `tblq_${"b".repeat(64)}` },
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "true");
  // Paused: the feature's environment ceiling and DB dial remain enabled.
  mocks.effective.mockResolvedValue(false);
  mocks.enabledIgnoringPause.mockResolvedValue(true);
  mocks.query.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());

it("keeps an authenticated existing worker handoff poll live while paused", async () => {
  mocks.queryOne.mockResolvedValue({ id: ticketId, status: "focused", phase: "gate",
    deadline_at: "2026-12-14T20:20:00Z", lease_expires_at: "2026-12-14T20:01:30Z" });
  await expect(pollBrowserHandoff(worker(), ticketId)).resolves.toMatchObject({ ticketId, status: "focused" });
});

it.each(["focused", "resolved", "verification_failed"])("accepts an existing worker %s acknowledgment while paused", async action => {
  mocks.queryOne.mockResolvedValue({ id: ticketId, status: action === "verification_failed" ? "focused" : action });
  await expect(workerHandoffAction(worker(), ticketId, { action })).resolves.toMatchObject({ ticketId });
});

it.each(["focus", "resume", "heartbeat", "release", "unresolved"])("lets an already owning AE %s a live handoff while paused", async action => {
  // The database remains the authority for the current ticket, live worker lease,
  // current AE claim, and assignment. No browser action is authorized by a flag.
  mocks.queryOne.mockImplementation(async (statement: string) => statement.includes("COALESCE($4,t.status)")
    ? { id: ticketId, status: action === "resume" ? "resume_requested" : "focused" } : null);
  await expect(aeHandoffAction(ticketId, aeId, false, { action })).resolves.toMatchObject({ ticketId });
});

it.each(["park", "closed"])("allows authenticated terminal worker %s cleanup after the feature is hard-off", async action => {
  vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "false");
  mocks.enabledIgnoringPause.mockResolvedValue(false);
  mocks.queryOne.mockResolvedValue({ id: ticketId, status: action === "park" ? "parked" : "unresolved" });
  await expect(workerHandoffAction(worker(), ticketId, { action })).resolves.toMatchObject({ ticketId,
    status: action === "park" ? "parked" : "unresolved" });
});

it("keeps existing handoffs visible to their AE during Pause all", async () => {
  mocks.query.mockImplementation(async (statement: string) => statement.includes("SELECT t.id,t.phase")
    ? [{ id: ticketId, ae_user_id: aeId, status: "focused" }] : []);
  const desk = await listAeAssist(aeId, false);
  expect(desk.handoffs).toEqual([{ id: ticketId, ae_user_id: aeId, status: "focused" }]);
});

it("does not create another gate while paused", async () => {
  await expect(reportBrowserHandoff(worker(), requestId, {
    gateKey, phase: "gate", reason: "captcha_required", origin: "https://example.test", profileVersion: "v1",
  })).rejects.toMatchObject({ status: 404 });
  expect(mocks.queryOne).not.toHaveBeenCalled();
});


it.each(["cancel", "unresolved"])("allows an assigned AE to close an existing parked ticket as %s after hard-off", async action => {
  vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "false");
  mocks.enabledIgnoringPause.mockResolvedValue(false);
  mocks.queryOne.mockResolvedValue({ id: ticketId, status: "unresolved" });
  await expect(aeHandoffAction(ticketId, aeId, false, { action })).resolves.toEqual({ ticketId, status: "unresolved" });
});

it("does not start a new AE claim while paused", async () => {
  await expect(aeHandoffAction(ticketId, aeId, false, { action: "claim" })).rejects.toMatchObject({ status: 404 });
  expect(mocks.queryOne).not.toHaveBeenCalled();
});

it.each(["focused", "resolved", "verification_failed"])("does not authorize active worker %s with the ceiling off", async action => {
  vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "false");
  mocks.enabledIgnoringPause.mockResolvedValue(false);
  await expect(workerHandoffAction(worker(), ticketId, { action })).rejects.toMatchObject({ status: 404 });
  expect(mocks.queryOne).not.toHaveBeenCalled();
});

it.each(["park", "closed"])("still requires worker authentication for terminal %s cleanup after hard-off", async action => {
  vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "false");
  await expect(workerHandoffAction(new Request("https://talentos.test"), ticketId, { action }))
    .rejects.toMatchObject({ status: 401 });
  expect(mocks.queryOne).not.toHaveBeenCalled();
});
