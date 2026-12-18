import { NextRequest, NextResponse } from "next/server";
import { isEasyApplyTagsEnabled } from "@/lib/easyApply";
import { runScheduledEasyApplyVerification } from "@/server/services/scheduledEasyApplyVerifier";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isEasyApplyTagsEnabled() || process.env.EASY_APPLY_RECHECKS_ENABLED !== "true") {
    return NextResponse.json({ status: "disabled" });
  }
  try {
    const result = await runScheduledEasyApplyVerification();
    return NextResponse.json(result, { status: result.status === "completed" ? 200 : 503 });
  } catch {
    console.error("[easy-apply-recheck] Scheduled posting verification failed.");
    return NextResponse.json({ error: "Could not verify Easy Apply postings." }, { status: 500 });
  }
}
