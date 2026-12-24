import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/ai/jobCategorization", () => ({ processPendingCategorization: vi.fn() }));
vi.mock("@/server/services/scheduledJobService", () => ({
  recordJobAttempt: vi.fn(),
  recordJobSuccess: vi.fn(),
  recordJobFailure: vi.fn(),
}));

import { GET } from "@/app/api/cron/categorize-jobs/route";
import { processPendingCategorization } from "@/lib/ai/jobCategorization";
import { recordJobSuccess, recordJobFailure } from "@/server/services/scheduledJobService";

const run = () =>
  GET(new NextRequest("http://localhost/api/cron/categorize-jobs", {
    headers: { authorization: "Bearer test-secret" },
  }));

/** Each mocked batch takes `batchMs` of fake time. */
function mockBatch(batch: { processed: number; failed: number; stoppedAtDeadline?: boolean }, batchMs: number) {
  (processPendingCategorization as any).mockImplementation(async () => {
    vi.advanceTimersByTime(batchMs);
    return { remainingPending: 500, ...batch };
  });
}

describe("GET /api/cron/categorize-jobs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.stubEnv("CRON_SECRET", "test-secret");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("returns within the scheduler's 300s timeout when the backlog is large", async () => {
    const startedAt = Date.now();
    mockBatch({ processed: 20, failed: 0 }, 70_000);

    const response = await run();

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ processed: 60, remainingPending: 500, stoppedAtTimeBudget: true });
    expect(processPendingCategorization).toHaveBeenCalledTimes(3);
    expect((processPendingCategorization as any).mock.calls[0][0].deadlineAt).toBe(startedAt + 180_000);
    expect(recordJobSuccess).toHaveBeenCalledTimes(1);
  });

  it("stops after a batch that was cut short by the deadline", async () => {
    mockBatch({ processed: 4, failed: 0, stoppedAtDeadline: true }, 1_000);

    const response = await run();

    expect(await response.json()).toMatchObject({ processed: 4, stoppedAtTimeBudget: true });
    expect(processPendingCategorization).toHaveBeenCalledTimes(1);
  });

  it("fails the run when every attempted job failed", async () => {
    mockBatch({ processed: 0, failed: 3 }, 100_000);

    const response = await run();

    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ processed: 0, failed: 6 });
    expect(recordJobFailure).toHaveBeenCalledTimes(1);
    expect(recordJobSuccess).not.toHaveBeenCalled();
  });
});
