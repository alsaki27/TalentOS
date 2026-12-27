// src/app/api/ops/export/route.ts
// GET -> admin-triggered on-demand backup download (same snapshot the daily cron
// takes, but immediate and returned directly as a file instead of stored).

import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { backupSnapshotJson } from "@/lib/backup";

export const dynamic = "force-dynamic";

export async function GET() {
  const { response } = await requireCurrentUser(["admin"]);
  if (response) return response;

  const takenAt = new Date().toISOString();
  const filename = `skarion-backup-${takenAt.replace(/[:.]/g, "-")}.json`;
  const pieces = backupSnapshotJson(takenAt, {});
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await pieces.next();
      if (done) controller.close();
      else controller.enqueue(encoder.encode(value));
    },
    async cancel() {
      await pieces.return();
    },
  });

  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
