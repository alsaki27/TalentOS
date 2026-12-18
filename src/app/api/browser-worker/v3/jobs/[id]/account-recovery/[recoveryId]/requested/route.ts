import { NextResponse } from "next/server";
import { queueResponse } from "@/app/api/browser-worker/v3/_http";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { reportEmployerRecoveryRequested } from "@/server/services/accountRecoveryBroker";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: { id: string; recoveryId: string } }) {
  return queueResponse(async () => {
    const raw = await request.text();
    if (raw.length > 16) throw new BrowserWorkerQueueError(400, "Invalid recovery acknowledgement");
    const result = await reportEmployerRecoveryRequested(request, params.id, params.recoveryId);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store, private" } });
  });
}
