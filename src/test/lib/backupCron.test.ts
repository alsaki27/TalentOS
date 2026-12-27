import { describe, expect, it, vi } from "vitest";

const recordAuditEvent = vi.fn(async (_entry: Record<string, unknown>) => {
  throw new Error("insert refused");
});
const recordJobSuccess = vi.fn(async (..._args: unknown[]) => undefined);
vi.mock("@/server/repositories/auditLogRepository", () => ({ recordAuditEvent }));
vi.mock("@/server/services/scheduledJobService", () => ({
  recordJobAttempt: vi.fn(),
  recordJobFailure: vi.fn(),
  recordJobSuccess,
}));
vi.mock("@/lib/backup", () => ({
  storeBackupSnapshot: vi.fn(async () => ({ path: "backups/x.json", counts: { jobs: 1 } })),
}));

describe("backup cron", () => {
  it("succeeds when the audit entry cannot be written", async () => {
    vi.stubEnv("CRON_SECRET", "s");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { GET } = await import("@/app/api/cron/backup/route");

    const res = await GET(new Request("https://x/api/cron/backup", { headers: { authorization: "Bearer s" } }) as never);

    expect(res.status).toBe(200);
    expect(recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ actor_user_id: null, action: "backup.created" }));
    expect(recordJobSuccess).toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});
