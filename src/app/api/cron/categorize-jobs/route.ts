// src/app/api/cron/categorize-jobs/route.ts
// GET -> safety net for job categorization. The primary mechanism is the client-driven
// batch loop right after import (src/app/jobs/page.tsx -> /api/jobs/categorize/process);
// this catches anything left pending if a browser tab closed mid-import or a large bulk
// import wasn't fully drained. Same CRON_SECRET bearer pattern as the other
// /api/cron/* routes (see src/app/api/cron/digest/route.ts) and vercel.json.

import { NextRequest, NextResponse } from "next/server";
import { processPendingCategorization } from "@/lib/ai/jobCategorization";
import { recordJobAttempt, recordJobSuccess, recordJobFailure } from "@/server/services/scheduledJobService";

export const dynamic = "force-dynamic";

const MAX_BATCHES = 10; // up to 10 * 20 = 200 jobs per cron run
// Each job is one sequential AI call, so the job count alone does not bound the
// request. scheduled-jobs.yml stops waiting after 300s; stop starting jobs well
// before that and leave the rest pending for the next run.
const TIME_BUDGET_MS = 180_000;

function isAuthorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const startedMs = Date.now();
  await recordJobAttempt("categorize-jobs");

  let totalProcessed = 0;
  let totalFailed = 0;
  let remainingPending = 0;
  let yieldedToResumePipeline = false;
  let stoppedAtTimeBudget = false;
  const deadlineAt = startedMs + TIME_BUDGET_MS;

  try {
    for (let i = 0; i < MAX_BATCHES; i++) {
      const result = await processPendingCategorization({ limit: 20, triggeredBy: "cron", deadlineAt });
      totalProcessed += result.processed;
      totalFailed += result.failed;
      remainingPending = result.remainingPending;
      // Phase 6 quota-aware batching: the batch stood down so the resume
      // pipeline can use the shared OpenCode quota. Looping again would just
      // re-check and re-yield MAX_BATCHES times - stop and let the next
      // scheduled run pick the backlog up.
      if (result.yieldedToResumePipeline) {
        yieldedToResumePipeline = true;
        break;
      }
      if (result.stoppedAtDeadline || (remainingPending > 0 && Date.now() >= deadlineAt)) {
        stoppedAtTimeBudget = true;
        break;
      }
      if (remainingPending === 0 || (result.processed === 0 && result.failed === 0)) break;
    }

    const durationMs = Date.now() - startedMs;
    const counts = { processed: totalProcessed, failed: totalFailed, remainingPending, yieldedToResumePipeline, stoppedAtTimeBudget };
    // A provider outage must still turn the scheduled run red now that slow
    // runs return before the caller's timeout.
    if (totalProcessed === 0 && totalFailed > 0) {
      const error = `categorization failed for all ${totalFailed} attempted job(s)`;
      await recordJobFailure("categorize-jobs", error, durationMs);
      return NextResponse.json({ error, ...counts }, { status: 502 });
    }
    const summary = JSON.stringify({ totalProcessed, totalFailed, remainingPending, yieldedToResumePipeline, stoppedAtTimeBudget });
    await recordJobSuccess("categorize-jobs", durationMs, summary);
    return NextResponse.json(counts);
  } catch (err: any) {
    const durationMs = Date.now() - startedMs;
    await recordJobFailure("categorize-jobs", err.message ?? "categorization failed", durationMs);
    return NextResponse.json({ error: err.message ?? "categorization failed" }, { status: 500 });
  }
}
