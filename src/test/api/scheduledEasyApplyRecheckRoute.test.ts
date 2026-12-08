import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isEasyApplyRecheckTick } from "@/lib/easyApplyRecheckSchedule";
import { POST } from "@/app/api/cron/easy-apply-recheck/route";
import { runScheduledEasyApplyVerification } from "@/server/services/scheduledEasyApplyVerifier";

vi.mock("@/server/services/scheduledEasyApplyVerifier", () => ({
  runScheduledEasyApplyVerification: vi.fn(),
}));

const request = (token?: string) => new NextRequest("https://talent.example.test/api/cron/easy-apply-recheck", {
  method: "POST",
  headers: token ? { Authorization: `Bearer ${token}` } : {},
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("Cloudflare Easy Apply tick", () => {
  it("uses the controller timestamp on minute ticks, once per five UTC minutes", () => {
    for (let minute = 0; minute < 60; minute++) {
      expect(isEasyApplyRecheckTick("* * * * *", Date.UTC(2026, 11, 8, 13, minute))).toBe(minute % 5 === 0);
    }
    expect(isEasyApplyRecheckTick("0 18 * * *", Date.UTC(2026, 11, 8, 18))).toBe(false);
    expect(isEasyApplyRecheckTick("* * * * *", Number.NaN)).toBe(false);
  });
});

describe("scheduled verification endpoint", () => {
  it("rejects missing or incorrect cron authentication without running verification", async () => {
    vi.stubEnv("CRON_SECRET", "scheduled-secret");
    vi.stubEnv("EASY_APPLY_TAGS_ENABLED", "true");
    vi.stubEnv("EASY_APPLY_RECHECKS_ENABLED", "true");
    expect((await POST(request())).status).toBe(401);
    expect((await POST(request("test-extension-key"))).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "");
    expect((await POST(request("scheduled-secret"))).status).toBe(401);
    expect(runScheduledEasyApplyVerification).not.toHaveBeenCalled();
  });

  it("checks the existing feature flags and returns limited run results", async () => {
    vi.stubEnv("CRON_SECRET", "scheduled-secret");
    vi.stubEnv("EASY_APPLY_TAGS_ENABLED", "true");
    vi.stubEnv("EASY_APPLY_RECHECKS_ENABLED", "false");
    expect(await (await POST(request("scheduled-secret"))).json()).toEqual({ status: "disabled" });
    expect(runScheduledEasyApplyVerification).not.toHaveBeenCalled();

    vi.stubEnv("EASY_APPLY_RECHECKS_ENABLED", "true");
    const summary = { status: "completed" as const, checked: 4, native: 1, external: 1, closed: 1, unknown: 1, tagsSaved: 1, stale: 0 };
    vi.mocked(runScheduledEasyApplyVerification).mockResolvedValueOnce(summary).mockResolvedValueOnce({ status: "browser_unavailable" });
    const response = await POST(request("scheduled-secret"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(summary);
    expect((await POST(request("scheduled-secret"))).status).toBe(503);
  });
});
