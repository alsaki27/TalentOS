import { NextResponse } from "next/server";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { reconcileLinkedInSubmissionEmails } from "@/server/services/browserWorkerSubmissionService";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isAiApplyQueueEnabled()) return NextResponse.json({ status: "disabled" });
  try {
    return NextResponse.json(await reconcileLinkedInSubmissionEmails());
  } catch {
    console.error("[linkedin-submission-reconcile] Automatic verification failed.");
    return NextResponse.json({ error: "Could not verify LinkedIn submissions." }, { status: 503 });
  }
}
