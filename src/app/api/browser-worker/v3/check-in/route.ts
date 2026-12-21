import { visualHandshake } from "@/server/services/visualRecoveryService";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { checkInBrowserWorker } from "@/server/services/browserWorkerQueueService";
import { queueResponse } from "../_http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return queueResponse(async () => {
    await checkInBrowserWorker(request, await readPrepareJson(request, 64));
    return new Response(null, { status: 204, headers:visualHandshake(request) });
  });
}
