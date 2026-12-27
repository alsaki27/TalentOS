import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queryOne: vi.fn(), request: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ query: vi.fn(), queryOne: mocks.queryOne, sql: vi.fn() }));
vi.mock("@/server/services/scheduledLoggingExecution", async (load) => ({
  ...(await load<object>()), claimLoggingRun: vi.fn(), requestLoggingRun: mocks.request,
}));
import { enqueueArrivalMatching } from "@/server/services/scheduledCandidateLoggingService";

const config = { is_enabled: true, ai_calls_per_run: 200, max_applications_per_run: 100, jobs_per_run: 100,
  job_freshness_days: 3, assigned_by_user_id: "a", application_owner_user_id: "b" };
const state = { is_enabled: true, waiting: true, ai_left: 40, review_left: 7 };

describe("matching jobs as they arrive", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.request.mockResolvedValue({ id: "r", status: "running", config_snapshot: { execution: { phase: "queued" } } });
  });

  it.each([{ waiting: false }, { ai_left: 0 }, { review_left: -3 }, { is_enabled: false }])("starts nothing when %o", async (change) => {
    mocks.queryOne.mockResolvedValueOnce({ calls: 0, failed: 0 }).mockResolvedValueOnce({ ...state, ...change });
    expect(await enqueueArrivalMatching()).toMatchObject({ skipped: true });
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("holds off while nearly every AI check is failing", async () => {
    mocks.queryOne.mockResolvedValueOnce({ calls: 40, failed: 39 });
    expect(await enqueueArrivalMatching()).toMatchObject({ skipped: true });
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("gives the batch only what is left of the day's limits", async () => {
    mocks.queryOne.mockResolvedValueOnce({ calls: 30, failed: 3 }).mockResolvedValueOnce(state).mockResolvedValueOnce(config);
    await enqueueArrivalMatching(new Date("2026-12-27T18:33:40Z"));
    const input = mocks.request.mock.calls[0][0];
    expect(input.runKey).toBe("scheduled-candidate-logging:arrival:2026-12-27T18:30");
    expect(input.snapshot.settings).toMatchObject({ ai_calls_per_run: 40, max_applications_per_run: 7 });
  });
});
