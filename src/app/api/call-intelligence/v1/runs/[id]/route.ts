import { isIngestAuthorized, isUuid, reply } from "@/lib/calls/ingest";
import { findRun, owedChunks } from "@/server/services/callIngest";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: { id: string } }) {
  if (!await isIngestAuthorized(request)) return reply({ error: "Unauthorized" }, 401);
  const run = isUuid(params.id) ? await findRun(params.id) : null;
  if (!run) return reply({ error: "Not found" }, 404);
  return reply({ run_id: run.id, state: run.processing_state, missing_chunks: owedChunks(run),
    has_audio: Boolean(run.audio_object_key), error: run.processing_error });
}
