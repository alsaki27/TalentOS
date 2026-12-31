// GET -> send pending call-minutes emails. Meant to be ticked every minute.
// Same CRON_SECRET bearer pattern as other /api/cron/* routes.

import { NextRequest, NextResponse } from "next/server";
import { sendPendingCallEmails } from "@/server/services/callEmail";
import { recordJobAttempt, recordJobSuccess, recordJobFailure } from "@/server/services/scheduledJobService";

export const dynamic = "force-dynamic";

function isAuthorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const startedMs = Date.now();
  await recordJobAttempt("call-email");

  try {
    const result = await sendPendingCallEmails();
    await recordJobSuccess("call-email", Date.now() - startedMs, JSON.stringify(result));
    return NextResponse.json({ ok: true, ...result });
  } catch (err: any) {
    await recordJobFailure("call-email", err.message ?? "call email failed", Date.now() - startedMs);
    return NextResponse.json({ error: err.message ?? "call email failed" }, { status: 500 });
  }
}
