import { existsSync } from "node:fs";
import type { Browser } from "@cloudflare/puppeteer";
import { chromium } from "@playwright/test";
import { describe, expect, it, vi } from "vitest";
import { inspectScheduledEasyApplyPosting, inspectScheduledPostingDom } from "@/server/services/easyApplyPostingInspection";

const base = "https://www.linkedin.com";
const posting = base + "/jobs/view/56789/";

describe("scheduled public posting requests", () => {
  function fixture(status: number, headers: Record<string, string> = {}) {
    const events: Record<string, (...args: any[]) => unknown> = {};
    const requests: string[] = [];
    const mainFrame = {};
    const denied = [base + "/jobs/view/12345/", base + "/asset.js", posting, "https://employer.example.test/apply"];
    const response = { url: () => posting, status: () => status, headers: () => headers };
    const makeRequest = (url: string, method: string, navigation: boolean) => ({
      method: () => method, url: () => url, isNavigationRequest: () => navigation, frame: () => mainFrame,
      continue: () => requests.push(`allowed ${method} ${url}`),
      abort: () => requests.push(`blocked ${method} ${url}`),
    });
    const close = vi.fn(async () => undefined);
    const page = {
      setJavaScriptEnabled: vi.fn(),
      setBypassServiceWorker: vi.fn(),
      setRequestInterception: vi.fn(),
      on: (event: string, listener: (...args: any[]) => unknown) => { events[event] = listener; },
      mainFrame: () => mainFrame,
      url: () => posting,
      evaluate: vi.fn(async () => ({ mode: "native", reason: "native_easy_apply_visible" })),
      goto: async () => {
        await events.request(makeRequest(posting, "GET", true));
        await events.response(response);
        await events.request(makeRequest(denied[0], "GET", true));
        await events.request(makeRequest(denied[1], "GET", false));
        await events.request(makeRequest(denied[2], "POST", true));
        await events.request(makeRequest(denied[3], "GET", true));
        if (status >= 300 && status < 400) throw new Error("fixture redirect blocked");
        return response;
      },
    };
    const createBrowserContext = vi.fn(async () => ({ newPage: async () => page, close }));
    return { browser: { createBrowserContext } as unknown as Browser, createBrowserContext, requests, close, page };
  }

  it("only loads the exact anonymous posting GET with page scripts and service workers disabled", async () => {
    const sample = fixture(200);
    await expect(inspectScheduledEasyApplyPosting(sample.browser, posting, "linkedin:56789", [base]))
      .resolves.toMatchObject({ mode: "native" });
    expect(sample.page.setJavaScriptEnabled).toHaveBeenCalledExactlyOnceWith(false);
    expect(sample.page.setBypassServiceWorker).toHaveBeenCalledExactlyOnceWith(true);
    expect(sample.requests).toEqual([
      `allowed GET ${posting}`, `blocked GET ${base}/jobs/view/12345/`, `blocked GET ${base}/asset.js`,
      `blocked POST ${posting}`, "blocked GET https://employer.example.test/apply",
    ]);
    expect(sample.close).toHaveBeenCalledTimes(1);
  });

  it("fails closed on an unapproved origin or posting identity before opening Chromium", async () => {
    const sample = fixture(200);
    for (const [url, key, allowed] of [
      [posting, "linkedin:56787", [base]], [posting, "linkedin:56789", ["https://www.indeed.com"]],
      [posting + "?redirect=https://employer.example.test", "linkedin:56789", [base]],
      ["https://www.linkedin.com.example.test/jobs/view/56789/", "linkedin:56789", ["https://www.linkedin.com.example.test"]],
    ] as const) {
      await expect(inspectScheduledEasyApplyPosting(sample.browser, url, key, allowed))
        .resolves.toEqual({ mode: "unknown", reason: "posting_not_approved" });
    }
    expect(sample.createBrowserContext).not.toHaveBeenCalled();
  });

  it.each([
    [302, { location: "https://employer.example.test/apply" }, { mode: "unknown", reason: "posting_redirect_blocked" }],
    [403, {}, { mode: "unknown", reason: "posting_access_denied" }],
    [410, {}, { mode: "closed", reason: "posting_unavailable" }],
    [429, { "retry-after": "1200" }, { mode: "unknown", reason: "posting_rate_limited", retryAfterSeconds: 1200 }],
  ])("keeps HTTP %i distinct from native proof", async (status, headers, observation) => {
    const sample = fixture(status, headers);
    await expect(inspectScheduledEasyApplyPosting(sample.browser, posting, "linkedin:56789", [base])).resolves.toEqual(observation);
    expect(sample.page.evaluate).not.toHaveBeenCalled();
  });
});

const localExecutable = process.env.TEST_BRAVE_EXECUTABLE ?? [
  "C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  chromium.executablePath(),
].find(existsSync);

it.skipIf(!localExecutable)("inspects the actual Chromium DOM across supported portal layouts without operating the page", async () => {
  const browser = await chromium.launch({ executablePath: localExecutable, headless: true });
  try {
    const page = await browser.newPage({ javaScriptEnabled: false });
    const domCases = [
      ["linkedin", '<header><h1>Fixture role</h1><button type="button">Easy Apply</button></header>', "native", "native_easy_apply_visible"],
      ["linkedin", '<section aria-label="Primary content"><button type="button" aria-label="Easy Apply to this job">Apply</button><button type="button">Save the job</button><h2>Related jobs</h2><button type="button">Easy Apply</button></section>', "native", "native_easy_apply_visible"],
      ["linkedin", '<section aria-label="Primary content"><button type="button" aria-label="Easy Apply to this job">Apply</button></section>', "unknown", "posting_scope_unverified"],
      ["linkedin", '<header><h1>Fixture role</h1><a href="https://employer.example.test/jobs/1">Apply</a></header>', "external", "external_apply_link"],
      ["linkedin", '<header><h1>Fixture role</h1><button><svg data-svg-class-name="apply-button__offsite-apply-icon-svg"></svg>Apply</button><button><svg data-svg-class-name="apply-button__offsite-apply-icon-svg"></svg>Apply</button></header>', "external", "external_apply_link"],
      ["linkedin", '<header><h1>Fixture role</h1><button type="button">Easy Apply</button><a href="https://employer.example.test/jobs/1">Apply</a></header>', "unknown", "apply_controls_ambiguous"],
      ["indeed", '<section><h1>Fixture role</h1><button type="button">Apply now</button><span>Easily apply</span></section>', "native", "native_easy_apply_visible"],
      ["indeed", '<section><h1>Fixture role</h1><a href="https://smartapply.indeed.com/start">Apply with Indeed</a></section>', "native", "native_easy_apply_visible"],
      ["indeed", '<section><h1>Fixture role</h1><a href="https://employer.example.test/jobs/1">Apply on company site</a></section>', "external", "external_apply_marker"],
      ["glassdoor", '<section><h1>Fixture role</h1><button type="button">Easy Apply</button></section>', "native", "native_easy_apply_visible"],
      ["glassdoor", '<section><h1>Fixture role</h1><button type="button">Easy Apply</button></section><aside><h2>Verify you are human</h2></aside>', "unknown", "posting_human_verification_required"],
      ["simplyhired", '<section><h1>Fixture role</h1><a href="/opaque">Quick Apply</a></section>', "unknown", "quick_apply_destination_unverified"],
      ["indeed", '<section><h1>Fixture role</h1><p>This job has expired.</p></section>', "closed", "posting_closed"],
    ] as const;
    for (const [platform, html, mode, reason] of domCases) {
      await page.setContent(`<main>${html}</main>`);
      await expect(page.evaluate(inspectScheduledPostingDom, platform)).resolves.toEqual({ mode, reason });
    }
  } finally { await browser.close(); }
}, 30_000);
