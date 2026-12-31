// GET -> at the end of the day, email admins the calls waiting to be matched. Meant to be ticked every minute.
// Same CRON_SECRET bearer pattern as other /api/cron/* routes.

import { NextRequest, NextResponse } from "next/server";
import { sendCallDigest } from "@/server/services/callDigest";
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
  await recordJobAttempt("call-digest");

  try {
    const result = await sendCallDigest();
    await recordJobSuccess("call-digest", Date.now() - startedMs, JSON.stringify(result));
    return NextResponse.json({ ok: true, ...result });
  } catch (err: any) {
    await recordJobFailure("call-digest", err.message ?? "call digest failed", Date.now() - startedMs);
    return NextResponse.json({ error: err.message ?? "call digest failed" }, { status: 500 });
  }
}
