import { NextResponse } from "next/server";
import { reconcileReviewInventory } from "@/server/services/browserWorkerQueueService";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { queueResponse } from "../_http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return queueResponse(async () => NextResponse.json(await reconcileReviewInventory(request, await readPrepareJson(request, 64))));
}
