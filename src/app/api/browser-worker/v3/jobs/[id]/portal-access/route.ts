import { NextResponse } from "next/server";
import { queueResponse } from "../../../_http";
import { BrowserWorkerQueueError, withQueueLease } from "@/server/services/browserWorkerQueueService";
import type { PortalOperation } from "@/server/services/portalAccessPolicy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const operations: readonly PortalOperation[] = [
  "navigate","redirect","frame","facts","resume","capture","prepare","upload","account","proof",
];

// A pre-effect authorization is never cached. The worker checks its local page
// and exact URL separately. No input can substitute another grant or URL.
export function GET(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => {
    const args = new URL(request.url).searchParams;
    const operation = operations.find(op => op === args.get("operation"));
    if (!operation || Array.from(args).length !== 1) throw new BrowserWorkerQueueError(400,"Invalid portal operation");
    await withQueueLease(request,params.id,async job => {
      if (!job.portal_access_id) throw new BrowserWorkerQueueError(409,"A pinned posting permission is required");
    },operation);
    return new NextResponse(null,{status:204});
  });
}
