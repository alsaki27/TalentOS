import { NextResponse } from "next/server";
import { recheckReturnedTicket } from "@/server/services/aeReturnRecheck";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { answerResumeOnly, claimBrowserQueueJob, isAtsPreparationOnly, PREPARATION_SCOPE_HEADER, type ClaimPhase } from "@/server/services/browserWorkerQueueService";
import { queueResponse } from "../_http";
import { dispatchPendingAiReset, recoverPendingAiHandoff } from "@/server/services/aiApplyRoutingService";
import { discoverReviewedTicket } from "@/server/services/aiApplyBacklogService";
import { recoverAnswersForPollingPc, recoverForPollingPc } from "@/server/services/aiApplyStaffRecovery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request) {
  let phase: ClaimPhase | "read_request" | "reset_recovery" | "staff_recovery" | "discovery" | "handoff" = "read_request";
  const mark = (stage: ClaimPhase) => { phase = stage; };
  return queueResponse(async () => {
    const input = await readPrepareJson(request, 64);
    const scoped = request.headers.has(PREPARATION_SCOPE_HEADER);
    const answersOnly = scoped && answerResumeOnly(request);
    // These recovery paths can enqueue a request but cannot issue a lease.
    const recover = async () => {
      if (answersOnly) {
        phase = "staff_recovery";
        return recoverAnswersForPollingPc(request,input);
      }
      if (scoped) {
        phase = "staff_recovery";
        if (await recoverAnswersForPollingPc(request, input)) return true;
      }
      phase = "reset_recovery";
      if (await dispatchPendingAiReset(request, input)) return true;
      if (scoped) return false;
      phase = "staff_recovery";
      if (await recoverForPollingPc(request, input)) return true;
      phase = "discovery";
      if (await discoverReviewedTicket(request, input)) return true;
      if (await recheckReturnedTicket(request, input)) return true;
      phase = "handoff";
      return !isAtsPreparationOnly(input) && await recoverPendingAiHandoff();
    };
    let claim = await claimBrowserQueueJob(request, input, () => recoverAnswersForPollingPc(request, input), mark);
    if (!claim && await recover()) claim = await claimBrowserQueueJob(request, input, undefined, mark);
    const response = claim ? NextResponse.json(claim) : new Response(null, { status: 204 });
    if (scoped) response.headers.set(PREPARATION_SCOPE_HEADER,answersOnly ? "answers" : "active");
    return response;
  }, (error): Record<string, string> => {
    // Use a fixed vocabulary. Never log messages, SQL, request bodies or identifiers.
    const code = (error as { code?: unknown } | null)?.code;
    const cause = typeof code === "string" && ["40001","40P01","55P03","57014","ECONNRESET","ETIMEDOUT","53300","08006"].includes(code)
      ? code : "unclassified";
    const safe = phase !== "claim_transaction" && phase !== "claim_commit" && phase !== "lease_response";
    console.error("[worker-claim] internal error", { phase, cause, outcome: safe ? "no-lease" : "unknown" });
    return safe ? { "X-TalentOS-Claim-Outcome": "no-lease" } : {};
  });
}
