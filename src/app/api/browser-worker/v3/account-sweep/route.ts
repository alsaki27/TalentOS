// POST /api/browser-worker/v3/account-sweep   Auth: the registered worker named in ACCOUNT_SWEEP_WORKER.
// { action: "list" | "start" | "link" | "save" | "confirm" }. See src/server/services/accountSweep.ts.
import { NextResponse } from "next/server";
import { queueResponse } from "../_http";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { accountSweep } from "@/server/services/accountSweep";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return queueResponse(async () => {
    let body: unknown;
    try {
      const raw = await request.text();
      if (new TextEncoder().encode(raw).byteLength > 2048) throw new Error("oversize");
      body = JSON.parse(raw);
    } catch { throw new BrowserWorkerQueueError(400, "Invalid account sweep request"); }
    return NextResponse.json(await accountSweep(request, body));
  });
}
