import { NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { isApplicationFactUuid } from "@/lib/candidateApplicationFacts";
import { validInterval } from "@/lib/aiApplyStaffTime";
import { assertQueueOperatorOrigin, queueResponse } from "@/app/api/browser-worker/v3/_http";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { recordStaffInterval, timingEnabled } from "@/server/services/aiApplyStaffTime";

export const dynamic = "force-dynamic";

export function POST(request: Request, { params }: { params: { id: string } }) {
  return queueResponse(async () => {
    const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
    if (response) return response;
    assertQueueOperatorOrigin(request);
    if (!timingEnabled()) throw new BrowserWorkerQueueError(404, "Staff timing is off.");
    const interval = await readPrepareJson(request);
    if (!isApplicationFactUuid(params.id) || !validInterval(interval)) {
      throw new BrowserWorkerQueueError(400, "Invalid work interval.");
    }
    const saved = await recordStaffInterval(params.id, context.user.id, context.profile.role, interval);
    if (!saved) throw new BrowserWorkerQueueError(409, "Ticket or interval changed.");
    return new NextResponse(null, { status: 204 });
  });
}
