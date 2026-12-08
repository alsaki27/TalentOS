import { NextResponse } from "next/server";
import { BrowserWorkerPrepareError, readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { BrowserWorkerGrantRefusedError, reserveEmployerBrowserAttempt } from "@/server/services/browserWorkerSubmissionService";
import { queueResponse } from "../../../_http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => {
    try {
      return NextResponse.json(await reserveEmployerBrowserAttempt(request, params.id, await readPrepareJson(request)), { status: 201 });
    } catch (error) {
      if (error instanceof BrowserWorkerGrantRefusedError) {
        console.warn("[AI Apply] Browser submission authorization refused", { requestId: params.id, code: error.code });
        return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
      }
      if (!(error instanceof BrowserWorkerPrepareError || error instanceof BrowserWorkerQueueError)) {
        // Keep DB messages, candidate data and worker credentials out of Workers Logs.
        const requestId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(params.id) ? params.id : undefined;
        console.error("[AI Apply] Browser submission authorization failed", { requestId });
      }
      throw error;
    }
  });
}
