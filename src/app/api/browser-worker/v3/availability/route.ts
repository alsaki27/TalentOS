import { visualHandshake } from "@/server/services/visualRecoveryService";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { answerResumeOnly, PREPARATION_SCOPE_HEADER, updateBrowserWorkerAvailability } from "@/server/services/browserWorkerQueueService";
import { queueResponse } from "../_http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return queueResponse(async () => {
    await updateBrowserWorkerAvailability(request, await readPrepareJson(request, 64));
    const response = new Response(null, { status: 204, headers:visualHandshake(request) });
    if (request.headers.has(PREPARATION_SCOPE_HEADER)) response.headers.set(PREPARATION_SCOPE_HEADER,answerResumeOnly(request) ? "answers" : "active");
    return response;
  });
}
