import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { queueResponse } from "@/app/api/browser-worker/v3/_http";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";
import { staffTimeReport, timingEnabled } from "@/server/services/aiApplyStaffTime";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return queueResponse(async () => {
    const { response } = await requireCurrentUser(["admin","manager"]);
    if (response) return response;
    if (!timingEnabled()) throw new BrowserWorkerQueueError(404, "Staff timing is off.");
    const days = Number(new URL(request.url).searchParams.get("days") ?? 14);
    if (!Number.isInteger(days) || days < 1 || days > 31) throw new BrowserWorkerQueueError(400, "Choose 1 to 31 days.");
    return NextResponse.json({ days, tickets: await staffTimeReport(days) });
  });
}
