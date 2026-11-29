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
    return NextResponse.json(await listAiApplyCandidateWorkers(new URL(request.url).searchParams.get("applicationId") ?? ""));
  });
}

export function POST(request: Request) {
  return queueResponse(async () => {
    const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    assertQueueOperatorOrigin(request);
    const body = await readPrepareJson(request) as { applicationId?: string; workerId?: string; intent?: unknown } | null;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some(k => !["applicationId","workerId","intent"].includes(k)) ||
        (body.intent !== undefined && body.intent !== "submit_linkedin")) {
      throw new BrowserWorkerQueueError(400,"Invalid routing fields");
    }
    const result = await routeAiApplyTicket(body.applicationId ?? "", context!.user.id,
      request.headers.get("Idempotency-Key") ?? "", body.workerId ?? null, false, body.intent === "submit_linkedin");
    return NextResponse.json(result, { status: result.reason ? 409 : 200 });
  });
}
