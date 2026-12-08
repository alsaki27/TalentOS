import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runScheduledEasyApplyVerification } from "@/server/services/scheduledEasyApplyVerifier";
import { claimEasyApplyRecheck, configuredRecheckOrigins, recordEasyApplyRecheck } from "@/server/services/jobEasyApplyRecheckService";
import { inspectScheduledEasyApplyPosting } from "@/server/services/easyApplyPostingInspection";

const cloudflare = vi.hoisted(() => ({
  launch: vi.fn(), close: vi.fn(), context: vi.fn(),
}));
vi.mock("@cloudflare/puppeteer", () => ({ default: { launch: cloudflare.launch } }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: cloudflare.context }));
vi.mock("@/server/services/jobEasyApplyRecheckService", () => ({
  claimEasyApplyRecheck: vi.fn(), configuredRecheckOrigins: vi.fn(), recordEasyApplyRecheck: vi.fn(),
  RECHECK_RATE_LIMIT_REASON: "posting_rate_limited",
}));
vi.mock("@/server/services/easyApplyPostingInspection", () => ({
  inspectScheduledEasyApplyPosting: vi.fn(),
}));

const linkedIn = "https://www.linkedin.com";
const indeed = "https://www.indeed.com";
const origins = [linkedIn, indeed];
const check = {
  jobId: "b3c9dba1-5d6c-4c54-bc10-a075bd89d23e",
  leaseId: "95d1e7c2-84a2-4d84-9a42-6a32dee63986",
  postingKey: "linkedin:12345",
  postingUrl: `${linkedIn}/jobs/view/12345/`,
  leaseExpiresAt: new Date(Date.now() + 120_000).toISOString(),
};
const accepted = { accepted: true, tagSaved: true };
const native = { mode: "native" as const, reason: "native_easy_apply_visible" };

beforeEach(() => {
  vi.mocked(configuredRecheckOrigins).mockReturnValue(origins);
  cloudflare.context.mockReturnValue({ env: { RESUME_BROWSER: "fixture-browser-binding" } });
  cloudflare.launch.mockResolvedValue({ close: cloudflare.close });
  cloudflare.close.mockResolvedValue(undefined);
  vi.mocked(inspectScheduledEasyApplyPosting).mockResolvedValue(native);
  vi.mocked(recordEasyApplyRecheck).mockResolvedValue(accepted);
});

afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});

describe("scheduled verifier work", () => {
  it("doesn't open a browser when there is no claim or configuration", async () => {
    vi.mocked(configuredRecheckOrigins).mockReturnValueOnce([]);
    await expect(runScheduledEasyApplyVerification()).resolves.toEqual({ status: "unconfigured" });
    cloudflare.context.mockReturnValueOnce({ env: {} });
    await expect(runScheduledEasyApplyVerification()).resolves.toEqual({ status: "browser_unavailable" });
    vi.mocked(claimEasyApplyRecheck).mockResolvedValueOnce(null);
    await expect(runScheduledEasyApplyVerification()).resolves.toMatchObject({ status: "completed", checked: 0 });
    expect(cloudflare.launch).not.toHaveBeenCalled();
  });

  it("uses one internal owner and reports provider delay while continuing other approved origins", async () => {
    const other = {
      ...check, postingUrl: `${indeed}/viewjob?jk=1234567890abcdef`, postingKey: "indeed:1234567890abcdef",
    };
    vi.mocked(claimEasyApplyRecheck).mockResolvedValueOnce(check).mockResolvedValueOnce(other).mockResolvedValueOnce(null);
    vi.mocked(inspectScheduledEasyApplyPosting).mockResolvedValueOnce({
      mode: "unknown", reason: "posting_rate_limited", retryAfterSeconds: 900,
    });
    vi.mocked(recordEasyApplyRecheck).mockResolvedValueOnce({ accepted: true, tagSaved: false, retryAfterSeconds: 900 });
    await expect(runScheduledEasyApplyVerification()).resolves.toMatchObject({ checked: 2, unknown: 1, native: 1, tagsSaved: 1 });
    const [[owner, first], [sameOwner, remaining]] = vi.mocked(claimEasyApplyRecheck).mock.calls;
    expect(owner).toBe(sameOwner);
    expect(first).toEqual(origins);
    expect(remaining).toEqual([indeed]);
    expect(recordEasyApplyRecheck).toHaveBeenNthCalledWith(1, owner, {
      jobId: check.jobId, leaseId: check.leaseId, postingKey: check.postingKey,
      mode: "unknown", reason: "posting_rate_limited", retryAfterSeconds: 900,
    }, origins);
    expect(cloudflare.launch).toHaveBeenCalledTimes(1);
    expect(cloudflare.close).toHaveBeenCalledTimes(1);
  });

  it("bounds an ongoing backlog and always closes its browser", async () => {
    vi.mocked(claimEasyApplyRecheck).mockResolvedValue(check);
    await expect(runScheduledEasyApplyVerification()).resolves.toMatchObject({ checked: 16, tagsSaved: 16 });
    expect(claimEasyApplyRecheck).toHaveBeenCalledTimes(16);
    expect(cloudflare.close).toHaveBeenCalledTimes(1);
  });

  it("stops starting inspections before its deadline and leaves stale outcomes alone", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.mocked(claimEasyApplyRecheck).mockResolvedValue(check);
    vi.mocked(inspectScheduledEasyApplyPosting).mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 44_000);
      return native;
    });
    vi.mocked(recordEasyApplyRecheck).mockResolvedValue({ accepted: false, tagSaved: false });
    await expect(runScheduledEasyApplyVerification()).resolves.toMatchObject({ checked: 0, stale: 1, tagsSaved: 0 });
    expect(claimEasyApplyRecheck).toHaveBeenCalledTimes(1);
    expect(cloudflare.close).toHaveBeenCalledTimes(1);
  });
});
