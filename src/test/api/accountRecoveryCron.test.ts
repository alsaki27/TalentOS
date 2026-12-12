import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ expire: vi.fn() }));
vi.mock("@/server/services/accountRecoveryBroker", () => ({ expireEmployerAccountRecovery: mocks.expire }));
import { POST } from "@/app/api/cron/account-recovery/route";

describe("account recovery cleanup cron", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "fixture-cron-secret");
    vi.stubEnv("ACCOUNT_RECOVERY_ENABLED", "false");
    mocks.expire.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("runs TTL cleanup while account recovery is disabled", async () => {
    mocks.expire.mockResolvedValue({ expired: 2, tablesReady: true });
    const request = new NextRequest("https://talentos.test/api/cron/account-recovery", { method: "POST",
      headers: { authorization: "Bearer fixture-cron-secret" } });
    const response = await POST(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok", expired: 2 });
    expect(mocks.expire).toHaveBeenCalledOnce();
  });

  it("reports missing recovery migrations without failing the cron", async () => {
    mocks.expire.mockResolvedValue({ expired: 0, tablesReady: false });
    const request = new NextRequest("https://talentos.test/api/cron/account-recovery", { method: "POST",
      headers: { authorization: "Bearer fixture-cron-secret" } });
    const response = await POST(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "waiting_for_migration", expired: 0 });
  });
});
