import { NextResponse } from "next/server";
import { queueResponse } from "@/app/api/browser-worker/v3/_http";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { saveEmployerResetPassword } from "@/server/services/accountRecoveryBroker";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: { id: string; recoveryId: string } }) {
  return queueResponse(async () => {
    let body: unknown;
    try {
      const raw = await request.text();
      if (new TextEncoder().encode(raw).byteLength > 4096) throw new Error("oversize");
      body = JSON.parse(raw);
    } catch { throw new BrowserWorkerQueueError(400, "Invalid reset credential"); }
    const result = await saveEmployerResetPassword(request, params.id, params.recoveryId, body);
    return NextResponse.json(result, { status: 201, headers: { "Cache-Control": "no-store, private" } });
  });
}
