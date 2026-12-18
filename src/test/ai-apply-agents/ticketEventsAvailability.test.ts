import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queryOne: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ queryOne: mocks.queryOne }));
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

async function freshAvailabilityModule() {
  vi.resetModules();
  return import("@/server/services/aiApplyAgents/ticketEvents");
}

describe("AI Apply ticket event feature gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it("is disabled by default without checking the database", async () => {
    delete process.env.AI_APPLY_TICKET_EVENTS_ENABLED;
    const { isTicketEventRecordingAvailable } = await freshAvailabilityModule();
    await expect(isTicketEventRecordingAvailable()).resolves.toBe(false);
    expect(mocks.queryOne).not.toHaveBeenCalled();
  });

  it("fails open and logs once when enabled but required tables are missing", async () => {
    vi.stubEnv("AI_APPLY_TICKET_EVENTS_ENABLED", "true");
    mocks.queryOne.mockResolvedValue({ events: null, outbox: null, settings: null });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { isTicketEventRecordingAvailable } = await freshAvailabilityModule();

    await expect(isTicketEventRecordingAvailable()).resolves.toBe(false);
    await expect(isTicketEventRecordingAvailable()).resolves.toBe(false);
    expect(mocks.queryOne).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toContain("continuing without events");
    error.mockRestore();
  });

  it("checks all three tables and caches an available result", async () => {
    vi.stubEnv("AI_APPLY_TICKET_EVENTS_ENABLED", "true");
    mocks.queryOne.mockResolvedValue({ events: "ai_apply_ticket_events", outbox: "ai_apply_outbox", settings: "ai_apply_agent_settings", idempotencyColumn: true, idempotencyIndex: true });
    const { isTicketEventRecordingAvailable } = await freshAvailabilityModule();

    await expect(isTicketEventRecordingAvailable()).resolves.toBe(true);
    await expect(isTicketEventRecordingAvailable()).resolves.toBe(true);
    expect(mocks.queryOne).toHaveBeenCalledTimes(1);
    expect(mocks.queryOne.mock.calls[0][0]).toContain("to_regclass('ai_apply_ticket_events')");
    expect(mocks.queryOne.mock.calls[0][0]).toContain("to_regclass('ai_apply_outbox')");
    expect(mocks.queryOne.mock.calls[0][0]).toContain("to_regclass('ai_apply_agent_settings')");
    expect(mocks.queryOne.mock.calls[0][0]).toContain("ai_apply_ticket_events_idempotency_key_idx");
  });

  it("lets a stage save check the event tables while an earlier request's check is pending", async () => {
    vi.stubEnv("AI_APPLY_TICKET_EVENTS_ENABLED", "true");
    const tables = { events: "events", outbox: "outbox", settings: "settings", idempotencyColumn: true, idempotencyIndex: true };
    const firstRead = Promise.withResolvers<typeof tables>();
    mocks.queryOne.mockReturnValueOnce(firstRead.promise).mockResolvedValue(tables);
    const { isTicketEventRecordingAvailable } = await freshAvailabilityModule();
    const earlierRequest = isTicketEventRecordingAvailable();
    try {
      await expect(Promise.race([
        isTicketEventRecordingAvailable(),
        new Promise(resolve => setTimeout(() => resolve("blocked by earlier request"), 100)),
      ])).resolves.toBe(true);
      expect(mocks.queryOne).toHaveBeenCalledTimes(2);
    } finally {
      firstRead.resolve(tables);
      await earlierRequest;
    }
  });

  it("fails open when migration 180 has not added the event idempotency column", async () => {
    vi.stubEnv("AI_APPLY_TICKET_EVENTS_ENABLED", "true");
    mocks.queryOne.mockResolvedValue({ events: "ai_apply_ticket_events", outbox: "ai_apply_outbox", settings: "ai_apply_agent_settings", idempotencyColumn: false, idempotencyIndex: false });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { isTicketEventRecordingAvailable } = await freshAvailabilityModule();

    await expect(isTicketEventRecordingAvailable()).resolves.toBe(false);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it("fails open when the idempotency index is missing after the column exists", async () => {
    vi.stubEnv("AI_APPLY_TICKET_EVENTS_ENABLED", "true");
    mocks.queryOne.mockResolvedValue({ events: "ai_apply_ticket_events", outbox: "ai_apply_outbox", settings: "ai_apply_agent_settings", idempotencyColumn: true, idempotencyIndex: false });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { isTicketEventRecordingAvailable } = await freshAvailabilityModule();

    await expect(isTicketEventRecordingAvailable()).resolves.toBe(false);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it("skips the optional candidate-thread lookup when event recording is disabled", async () => {
    delete process.env.AI_APPLY_TICKET_EVENTS_ENABLED;
    const { isCandidateQuestionThreadStoreAvailable } = await freshAvailabilityModule();

    await expect(isCandidateQuestionThreadStoreAvailable()).resolves.toBe(false);
    expect(mocks.queryOne).not.toHaveBeenCalled();
  });

  it("fails safe and caches a missing migration 179 thread table", async () => {
    vi.stubEnv("AI_APPLY_TICKET_EVENTS_ENABLED", "true");
    mocks.queryOne
      .mockResolvedValueOnce({ events: "ai_apply_ticket_events", outbox: "ai_apply_outbox", settings: "ai_apply_agent_settings", idempotencyColumn: true, idempotencyIndex: true })
      .mockResolvedValueOnce({ threads: null });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { isCandidateQuestionThreadStoreAvailable } = await freshAvailabilityModule();

    await expect(isCandidateQuestionThreadStoreAvailable()).resolves.toBe(false);
    await expect(isCandidateQuestionThreadStoreAvailable()).resolves.toBe(false);
    expect(mocks.queryOne).toHaveBeenCalledTimes(2);
    expect(mocks.queryOne.mock.calls[1][0]).toContain("to_regclass('ai_apply_candidate_question_threads')");
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toContain("continuing without reply events");
    error.mockRestore();
  });
});
