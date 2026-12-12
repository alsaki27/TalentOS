import { NextResponse } from "next/server";
import { queueResponse } from "@/app/api/browser-worker/v3/_http";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { requestEmployerAccountRecovery } from "@/server/services/accountRecoveryBroker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => {
    let body: unknown;
    try {
      const raw = await request.text();
      if (new TextEncoder().encode(raw).byteLength > 2048) throw new Error("oversize");
      body = JSON.parse(raw);
    } catch { throw new BrowserWorkerQueueError(400, "Invalid account recovery request"); }
    const result = await requestEmployerAccountRecovery(request, params.id, body);
    return NextResponse.json(result, { status: 202, headers: { "Cache-Control": "no-store, private" } });
  });
}
