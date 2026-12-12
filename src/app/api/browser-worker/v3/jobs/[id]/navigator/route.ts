import { NextResponse } from "next/server";
import { queueResponse } from "@/app/api/browser-worker/v3/_http";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { proposeAiApplyFormNavigation } from "@/server/services/aiApplyAgents/formNavigatorService";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => {
    let body: unknown;
    try {
      const raw = await request.text();
      if (new TextEncoder().encode(raw).byteLength > 96 * 1024) throw new Error("oversized");
      body = JSON.parse(raw);
    } catch {
      throw new BrowserWorkerQueueError(400, "Invalid navigator request");
    }
    const result = await proposeAiApplyFormNavigation(request, params.id, body);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  });
}
