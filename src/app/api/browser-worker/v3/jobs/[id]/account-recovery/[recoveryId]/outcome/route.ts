import { NextResponse } from "next/server";
import { queueResponse } from "@/app/api/browser-worker/v3/_http";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { reportEmployerRecoveryOutcome } from "@/server/services/accountRecoveryBroker";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: { id: string; recoveryId: string } }) {
  return queueResponse(async () => {
    let body: unknown;
    try {
      const raw = await request.text();
      if (new TextEncoder().encode(raw).byteLength > 1024) throw new Error("oversize");
      body = JSON.parse(raw);
    } catch { throw new BrowserWorkerQueueError(400, "Invalid recovery outcome"); }
    const result = await reportEmployerRecoveryOutcome(request, params.id, params.recoveryId, body);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store, private" } });
  });
}
