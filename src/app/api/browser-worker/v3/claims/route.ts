import { NextResponse } from "next/server";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { claimBrowserQueueJob, isAtsPreparationOnly } from "@/server/services/browserWorkerQueueService";
import { queueResponse } from "../_http";
import { dispatchPendingAiReset, recoverPendingAiHandoff } from "@/server/services/aiApplyRoutingService";
import { discoverReviewedTicket } from "@/server/services/aiApplyBacklogService";
import { recoverAnswersForPollingPc, recoverForPollingPc } from "@/server/services/aiApplyStaffRecovery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return queueResponse(async () => {
    const input = await readPrepareJson(request, 64);
    let claim = await claimBrowserQueueJob(request, input, () => recoverAnswersForPollingPc(request, input));
    if (!claim && (await dispatchPendingAiReset(request,input) || await recoverForPollingPc(request,input) ||
        await discoverReviewedTicket(request, input) || (!isAtsPreparationOnly(input) && await recoverPendingAiHandoff()))) {
      claim = await claimBrowserQueueJob(request, input);
    }
    return claim ? NextResponse.json(claim) : new Response(null, { status: 204 });
  });
}
