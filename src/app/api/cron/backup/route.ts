// src/app/api/cron/backup/route.ts
// GET -> daily snapshot of candidates/jobs/applications/resumes to R2
// (see vercel.json for the schedule). Gated by CRON_SECRET, same pattern as
// /api/cron/import-sources — src/middleware.ts's /api/cron bypass covers this too.

import { NextRequest, NextResponse } from "next/server";
import { storeBackupSnapshot } from "@/lib/backup";
import { recordAuditEvent } from "@/server/repositories/auditLogRepository";
import { recordJobAttempt, recordJobSuccess, recordJobFailure } from "@/server/services/scheduledJobService";

export const dynamic = "force-dynamic";

function isAuthorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

async function logBackupAttempt(action: "backup.created" | "backup.failed", metadata: Record<string, unknown>) {
  // There is no "system" user row, so the entry has no actor id. A logging
  // failure must not turn a saved backup into a failed run.
  try {
    await recordAuditEvent({
      actor_user_id: null,
      actor_email: "system@talentos",
      action,
      entity_type: "backup",
      metadata,
    });
  } catch (err) {
    console.error("Backup audit entry failed:", err);
  }
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const startedMs = Date.now();
  const startedAt = new Date().toISOString();
  await recordJobAttempt("backup");

  try {
    const { path, counts } = await storeBackupSnapshot();
    await logBackupAttempt("backup.created", {
      storedAt: new Date().toISOString(),
      startedAt,
      path,
      counts,
    });
    const durationMs = Date.now() - startedMs;
    const summary = JSON.stringify({ path, counts, startedAt });
    await recordJobSuccess("backup", durationMs, summary);
    return NextResponse.json({ path, counts });
  } catch (err: any) {
    const durationMs = Date.now() - startedMs;
    const errMsg = err.message ?? "backup failed";
    await logBackupAttempt("backup.failed", {
      startedAt,
      error: errMsg,
    });
    await recordJobFailure("backup", errMsg, durationMs);
    return NextResponse.json({ error: errMsg }, { status: 500 });
  }
}
