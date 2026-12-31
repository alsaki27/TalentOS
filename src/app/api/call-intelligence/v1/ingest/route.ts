import { ingestSchema, isIngestAuthorized, MAX_INGEST_BYTES, parseJson, readBounded, reply } from "@/lib/calls/ingest";
import { ingestCall, owedChunks } from "@/server/services/callIngest";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!await isIngestAuthorized(request)) return reply({ error: "Unauthorized" }, 401);
  const bytes = await readBounded(request, MAX_INGEST_BYTES);
  if (!bytes) return reply({ error: "Request is too large." }, 413);
  const body = ingestSchema.safeParse(parseJson(bytes));
  if (!body.success) return reply({ error: "Invalid call description." }, 400);
  const { run, duplicate } = await ingestCall(body.data);
  return reply({ run_id: run.id, state: run.processing_state, duplicate, missing_chunks: owedChunks(run) }, 202);
}
