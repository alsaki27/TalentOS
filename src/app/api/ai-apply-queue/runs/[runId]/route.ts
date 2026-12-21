import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, DESTRUCTIVE_MANAGER_ROLES, hasRole, requireCurrentUser } from "@/lib/auth";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { getAiApplyRun } from "@/server/repositories/aiApplyRun";
import { queueResponse } from "@/app/api/browser-worker/v3/_http";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";

export const dynamic = "force-dynamic";

export function GET(_request: Request, { params }: { params: { runId: string } }) {
  return queueResponse(async () => {
    const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    if (!isAiApplyQueueEnabled()) throw new BrowserWorkerQueueError(404, "AI Auto Apply is disabled.");
    if (!isApplicationFactUuid(params.runId)) throw new BrowserWorkerQueueError(400, "Invalid AI activity link.");
    const canOpenCase = context?.profile.role === "admin" || context?.profile.role === "manager";
    const ticket = canOpenCase ? await getAiApplyRun(params.runId, true) : await getAiApplyRun(params.runId);
    if (!ticket) throw new BrowserWorkerQueueError(404, "This AI activity is unavailable.");
    const [visible] = ticket.current && ticket.ai_apply?.missingQuestions?.length
      ? await (await import("@/server/services/aiApplyQueueQuestions")).withQueueQuestions([ticket],
        hasRole(context!.profile, DESTRUCTIVE_MANAGER_ROLES) ? undefined : context!.profile.user_id)
      : [ticket];
    return NextResponse.json(visible, { headers: { "Cache-Control": "no-store, private" } });
  });
}
