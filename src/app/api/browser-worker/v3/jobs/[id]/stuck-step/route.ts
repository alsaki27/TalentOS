import { NextResponse } from "next/server";
import { queueResponse } from "@/app/api/browser-worker/v3/_http";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { handleStuckStep } from "@/server/services/aiApplyAgents/stuckStepService";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => {
    let body: unknown;
    try {
      const raw = await request.text();
      if (raw.length > 2048) throw new Error("oversized");
      body = JSON.parse(raw);
    } catch {
      throw new BrowserWorkerQueueError(400, "Invalid stuck step");
    }
    return NextResponse.json(await handleStuckStep(request, params.id, body), { headers: { "Cache-Control": "no-store" } });
  });
}
