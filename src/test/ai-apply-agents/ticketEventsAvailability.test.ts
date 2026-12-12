import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queryOne: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ queryOne: mocks.queryOne }));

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
    mocks.queryOne.mockResolvedValue({ events: "ai_apply_ticket_events", outbox: "ai_apply_outbox", settings: "ai_apply_agent_settings" });
    const { isTicketEventRecordingAvailable } = await freshAvailabilityModule();

    await expect(isTicketEventRecordingAvailable()).resolves.toBe(true);
    await expect(isTicketEventRecordingAvailable()).resolves.toBe(true);
    expect(mocks.queryOne).toHaveBeenCalledTimes(1);
    expect(mocks.queryOne.mock.calls[0][0]).toContain("to_regclass('ai_apply_ticket_events')");
    expect(mocks.queryOne.mock.calls[0][0]).toContain("to_regclass('ai_apply_outbox')");
    expect(mocks.queryOne.mock.calls[0][0]).toContain("to_regclass('ai_apply_agent_settings')");
  });
});
