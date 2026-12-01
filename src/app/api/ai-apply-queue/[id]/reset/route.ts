import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { resetAiApplyActivity } from "@/server/services/aiApplyRoutingService";
import { assertQueueOperatorOrigin, queueResponse } from "@/app/api/browser-worker/v3/_http";

export const dynamic = "force-dynamic";

export function POST(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => {
    const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    assertQueueOperatorOrigin(request);
    if (!isApplicationFactUuid(params.id)) throw new BrowserWorkerQueueError(400, "Invalid application ID.");
    const body = await readPrepareJson(request) as { runId?: unknown; createdAt?: unknown; workerId?: unknown } | null;
    if (!body || Array.isArray(body) || Object.keys(body).some(key => !["runId", "createdAt", "workerId"].includes(key)) ||
        (body.workerId !== undefined && body.workerId !== null && !isApplicationFactUuid(body.workerId)) ||
        (body.runId !== null && !isApplicationFactUuid(body.runId)) || typeof body.createdAt !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(body.createdAt) ||
        !Number.isFinite(Date.parse(body.createdAt))) {
      throw new BrowserWorkerQueueError(400, "Refresh the activity before resetting this ticket.");
    }
    const result = await resetAiApplyActivity(params.id, context.user.id, {
      runId: body.runId as string | null,
      createdAt: body.createdAt,
    }, body.workerId as string | null | undefined);
    return NextResponse.json(result, { status: result.reason ? 409 : 200 });
  });
}
