import { isIngestAuthorized, isUuid, reply } from "@/lib/calls/ingest";
import { findRun, owedChunks, queueCall } from "@/server/services/callIngest";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: { id: string } }) {
  if (!await isIngestAuthorized(request)) return reply({ error: "Unauthorized" }, 401);
  const run = isUuid(params.id) ? await findRun(params.id) : null;
  if (!run) return reply({ error: "Not found" }, 404);
  const missing = owedChunks(run);
  if (missing.length) return reply({ error: "Chunks are missing.", missing_chunks: missing }, 422);
  if (run.processing_state !== "receiving" && run.processing_state !== "failed") {
    return reply({ state: run.processing_state }, 202);
  }
  await queueCall(run.id);
  return reply({ state: "queued" }, 202);
}
