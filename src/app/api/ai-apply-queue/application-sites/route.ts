import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { queueResponse } from "@/app/api/browser-worker/v3/_http";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { readAiApplySiteSummary } from "@/server/services/aiApplySiteSummary";

export const dynamic = "force-dynamic";

export function GET() {
  return queueResponse(async () => {
    const { response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    if (!isAiApplyQueueEnabled()) throw new BrowserWorkerQueueError(404, "AI Apply Queue is disabled.");
    return NextResponse.json(await readAiApplySiteSummary());
  });
}
