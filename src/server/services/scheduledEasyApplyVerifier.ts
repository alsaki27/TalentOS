import puppeteer, { type Browser } from "@cloudflare/puppeteer";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  claimEasyApplyRecheck, configuredRecheckOrigins, recordEasyApplyRecheck, RECHECK_RATE_LIMIT_REASON,
} from "./jobEasyApplyRecheckService";
import { inspectScheduledEasyApplyPosting } from "./easyApplyPostingInspection";

// Internal lease owner. The extension endpoint continues requiring its own
// dedicated authenticated key and cannot ask to use this scheduled identity.
const scheduledLeaseOwner = "5646e43c-b2ea-4144-ba42-ae90e4f124fc";
const batchLimit = 16;
const runBudgetMs = 55_000;
const inspectionBudgetMs = 12_000;

export async function runScheduledEasyApplyVerification() {
  const allowed = configuredRecheckOrigins();
  if (!allowed.length) return { status: "unconfigured" as const };
  const { env } = getCloudflareContext();
  const binding = (env as unknown as { RESUME_BROWSER?: Parameters<typeof puppeteer.launch>[0] }).RESUME_BROWSER;
  if (!binding) return { status: "browser_unavailable" as const };

  const deadline = Date.now() + runBudgetMs;
  const totals = { checked: 0, native: 0, external: 0, closed: 0, unknown: 0, tagsSaved: 0, stale: 0 };
  let availableOrigins = [...allowed];
  let browser: Browser | undefined;
  try {
    while (availableOrigins.length && totals.checked + totals.stale < batchLimit && Date.now() + inspectionBudgetMs < deadline) {
      const check = await claimEasyApplyRecheck(scheduledLeaseOwner, availableOrigins, allowed);
      if (!check) break;
      browser ??= await puppeteer.launch(binding);
      const result = await inspectScheduledEasyApplyPosting(browser, check.postingUrl, check.postingKey, availableOrigins)
        .catch(() => ({ mode: "unknown" as const, reason: "posting_inspection_failed" }));
        const saved = await recordEasyApplyRecheck(scheduledLeaseOwner, {
          jobId: check.jobId, leaseId: check.leaseId, postingKey: check.postingKey, ...result,
          ...(process.env.JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED === "true" ? { evidenceSource: "background_verifier" as const } : {}),
        }, allowed);
      if (saved.accepted) {
        totals.checked++;
        totals[result.mode]++;
        if (saved.tagSaved) totals.tagsSaved++;
      } else totals.stale++;
      // A board's Retry-After governs that origin. Other boards can still run.
      if (result.reason === RECHECK_RATE_LIMIT_REASON) {
        const origin = new URL(check.postingUrl).origin;
        availableOrigins = availableOrigins.filter(value => value !== origin);
      }
    }
    return { status: "completed" as const, ...totals };
  } finally {
    await browser?.close();
  }
}
