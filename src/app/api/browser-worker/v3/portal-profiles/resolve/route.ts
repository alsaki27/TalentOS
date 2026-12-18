import { NextResponse } from "next/server";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { assertPortalWorkerRegistered } from "@/server/services/portalCoverageService";
import { resolveApprovedPortalProfile } from "@/server/services/portalProfileResolver";
import { queueResponse } from "../../_http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return queueResponse(async () => {
    await assertPortalWorkerRegistered(request);
    const body = await readPrepareJson(request, 32);
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(k => !["jobUrl","expectedProfileKey","expectedPlaybookVersion"].includes(k))) {
      throw new BrowserWorkerQueueError(400, "Invalid portal profile lookup");
    }
    const input = body as Record<string, unknown>;
    if (typeof input.jobUrl !== "string" || input.jobUrl.length > 2048 ||
        (input.expectedProfileKey !== undefined && typeof input.expectedProfileKey !== "string") ||
        (input.expectedPlaybookVersion !== undefined && (!Number.isInteger(input.expectedPlaybookVersion) || Number(input.expectedPlaybookVersion) < 1))) {
      throw new BrowserWorkerQueueError(400, "Invalid portal profile lookup");
    }
    const result = await resolveApprovedPortalProfile({ jobUrl: input.jobUrl,
      ...(typeof input.expectedProfileKey === "string" ? { expectedProfileKey: input.expectedProfileKey } : {}),
      ...(typeof input.expectedPlaybookVersion === "number" ? { expectedPlaybookVersion: input.expectedPlaybookVersion } : {}) });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store, private" } });
  });
}
