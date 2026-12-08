import { NextResponse } from "next/server";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { BrowserWorkerGrantRefusedError, reserveEmployerBrowserAttempt } from "@/server/services/browserWorkerSubmissionService";
import { queueResponse } from "../../../_http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => {
    try {
      return NextResponse.json(await reserveEmployerBrowserAttempt(request, params.id, await readPrepareJson(request)), { status: 201 });
    } catch (error) {
      if (!(error instanceof BrowserWorkerGrantRefusedError)) throw error;
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
  });
}
