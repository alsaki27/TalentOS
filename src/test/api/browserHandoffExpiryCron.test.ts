import { beforeEach, expect, it, vi } from "vitest";

const expire = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/browserHandoffService", () => ({ expireHandoffs: expire }));
import { POST } from "@/app/api/cron/browser-handoffs/route";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CRON_SECRET", "synthetic-cron-secret");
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
