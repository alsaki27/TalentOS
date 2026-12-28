import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { enqueueArrivalMatching, enqueueScheduledCandidateLogging, continueScheduledCandidateLogging } from "@/server/services/scheduledCandidateLoggingService";
import { scheduledLoggingDay } from "@/lib/scheduledLoggingSchedule";
import { matchEvaluationStep } from "@/server/services/matchEvaluationService";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  return Boolean(secret && request.headers.get("authorization") === `Bearer ${secret}`);
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const requestedTrigger = request.headers.get("x-scheduled-logging-trigger");
  const evaluation = requestedTrigger === "tick" ? matchEvaluationStep() : Promise.resolve();
  try {
    // Minute ticks resume existing work, then start a batch for any fresh jobs
    // that have arrived. That also catches up after a missed or failed tick.
    if (requestedTrigger === "tick" || requestedTrigger === "daily") {
      const continued = await continueScheduledCandidateLogging();
      if (!("skipped" in continued)) return NextResponse.json({ok:true,result:continued});
      const accepted = await enqueueArrivalMatching();
      if ("skipped" in accepted || accepted.status !== "running") return NextResponse.json({ok:true,result:accepted});
      return NextResponse.json({ok:true,result:await continueScheduledCandidateLogging()});
    }
    const day=scheduledLoggingDay().day;
    const requestId=request.headers.get("x-scheduled-logging-request-id");
    const idempotencyId=requestId && /^[a-zA-Z0-9_-]{1,100}$/.test(requestId) ? requestId : randomUUID();
    const result=await enqueueScheduledCandidateLogging({
      triggerType:requestedTrigger === "manual"?"manual":"scheduled",
      runKey:requestedTrigger === "manual"?`scheduled-candidate-logging:workflow-dispatch:${idempotencyId}`:`scheduled-candidate-logging:daily:${day}`,
    });
    return NextResponse.json({ok:true,accepted:true,result},{status:202});
  } catch (error) {
    console.error("[Scheduled candidate logging] Cron run failed:", error);
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Scheduled candidate logging failed.",
    }, { status: 500 });
  } finally {
    await evaluation;
  }
}
