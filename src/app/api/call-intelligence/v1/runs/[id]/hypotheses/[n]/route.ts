import { chunkSchema, digest, isIngestAuthorized, isUuid, MAX_CHUNK_BYTES, parseJson, readBounded, reply } from "@/lib/calls/ingest";
import { findRun, saveChunk } from "@/server/services/callIngest";

export const dynamic = "force-dynamic";

/** `n` counts from 0, matching the position of the hash in chunk_sha256. */
export async function PUT(request: Request, { params }: { params: { id: string; n: string } }) {
  if (!await isIngestAuthorized(request)) return reply({ error: "Unauthorized" }, 401);
  const run = isUuid(params.id) ? await findRun(params.id) : null;
  if (!run) return reply({ error: "Not found" }, 404);
  const n = /^\d{1,4}$/.test(params.n) ? Number(params.n) : -1;
  if (n < 0 || n >= run.expected_chunks) return reply({ error: "No such chunk." }, 404);
  const bytes = await readBounded(request, MAX_CHUNK_BYTES);
  if (!bytes) return reply({ error: "Chunk is larger than 512 KiB." }, 413);
  const hash = await digest(bytes);
  if (hash !== request.headers.get("x-content-sha256")?.toLowerCase() || hash !== run.chunk_sha256[n]) {
    return reply({ error: "Chunk does not match its declared SHA-256." }, 422);
  }
  // A repeat of what was already accepted.
  if (run.processing_state !== "receiving") return reply({ run_id: run.id, state: run.processing_state });
  const body = chunkSchema.safeParse(parseJson(bytes));
  if (!body.success) return reply({ error: "Invalid segments." }, 400);
  if (!await saveChunk(run.id, n, hash, body.data.segments)) return reply({ error: "The call changed. Read its state and retry." }, 409);
  return reply({ run_id: run.id, state: "receiving" });
}
