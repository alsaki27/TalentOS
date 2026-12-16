import { NextResponse } from "next/server";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { recordPortalDiscoveryCase } from "@/server/services/portalCoverageService";
import { queueResponse } from "../../_http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return queueResponse(async () => {
    const result = await recordPortalDiscoveryCase(request, await readPrepareJson(request, 32));
    return NextResponse.json(result, { status: result.duplicate ? 200 : 201, headers: { "Cache-Control": "no-store, private" } });
  });
}
