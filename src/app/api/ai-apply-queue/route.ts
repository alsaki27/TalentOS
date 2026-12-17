import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { listAiApplyCandidateWorkers, routeAiApplyTicket } from "@/server/services/aiApplyRoutingService";
import { assertQueueOperatorOrigin, queueResponse } from "../browser-worker/v3/_http";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return queueResponse(async () => {
    const { response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    const url = new URL(request.url);
    return NextResponse.json(await listAiApplyCandidateWorkers(url.searchParams.get("applicationId") ?? "",
      url.searchParams.get("manualSelection") === "true"));
  });
}

export function POST(request: Request) {
  return queueResponse(async () => {
    const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    assertQueueOperatorOrigin(request);
    const body = await readPrepareJson(request) as { applicationId?: string; workerId?: string; intent?: unknown; manualSelection?: unknown } | null;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(k => !["applicationId","workerId","intent","manualSelection"].includes(k)) ||
        (body.intent !== undefined && body.intent !== "submit_linkedin") ||
        (body.manualSelection !== undefined && typeof body.manualSelection !== "boolean") ||
        (body.manualSelection === true && body.intent !== undefined)) {
      throw new BrowserWorkerQueueError(400,"Invalid routing fields");
    }
    const routeArgs = [body.applicationId ?? "", context!.user.id,
      request.headers.get("Idempotency-Key") ?? "", body.workerId ?? null, false, body.intent === "submit_linkedin"] as const;
    const result = body.manualSelection === true
      ? await routeAiApplyTicket(...routeArgs, undefined, undefined, "ae", undefined, { manualSelection: true })
      : await routeAiApplyTicket(...routeArgs);
    return NextResponse.json(result, { status: result.reason ? 409 : 200 });
  });
}
