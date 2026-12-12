import { beforeEach, expect, it, vi } from "vitest";

const expire = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/browserHandoffService", () => ({ expireHandoffs: expire }));
const controls = vi.hoisted(() => ({ effective: vi.fn() }));
vi.mock("@/server/services/automationControls", () => ({ isAutomationEffective: controls.effective }));
import { POST } from "@/app/api/cron/browser-handoffs/route";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CRON_SECRET", "synthetic-cron-secret");
  vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "true");
  controls.effective.mockResolvedValue(true);
});

it("requires the cron bearer secret", async () => {
  const response = await POST(new Request("https://talentos.test/api/cron/browser-handoffs", { method: "POST" }));
  expect(response.status).toBe(401);
  expect(expire).not.toHaveBeenCalled();
});

it("expires parked handoffs when called by the scheduler", async () => {
  const response = await POST(new Request("https://talentos.test/api/cron/browser-handoffs", {
    method: "POST", headers: { authorization: "Bearer synthetic-cron-secret" },
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "ok" });
  expect(expire).toHaveBeenCalledOnce();
});

it("skips with 200 when the environment ceiling is off", async () => {
  vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "false");
  const response = await POST(new Request("https://talentos.test/api/cron/browser-handoffs", {
    method: "POST", headers: { authorization: "Bearer synthetic-cron-secret" },
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ skipped: true });
  expect(expire).not.toHaveBeenCalled();
});

it("skips with 200 when the automation control is off", async () => {
  controls.effective.mockResolvedValue(false);
  const response = await POST(new Request("https://talentos.test/api/cron/browser-handoffs", {
    method: "POST", headers: { authorization: "Bearer synthetic-cron-secret" },
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ skipped: true });
  expect(expire).not.toHaveBeenCalled();
});
