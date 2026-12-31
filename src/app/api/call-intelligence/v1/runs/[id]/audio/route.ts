import { AUDIO_TYPES, digest, isIngestAuthorized, isUuid, MAX_AUDIO_BYTES, readBounded, reply } from "@/lib/calls/ingest";
import { callAudioKey, storeCallAudio } from "@/server/services/callAudio";
import { findRun, saveAudioRecord } from "@/server/services/callIngest";

export const dynamic = "force-dynamic";

export async function PUT(request: Request, { params }: { params: { id: string } }) {
  if (!await isIngestAuthorized(request)) return reply({ error: "Unauthorized" }, 401);
  const run = isUuid(params.id) ? await findRun(params.id) : null;
  if (!run) return reply({ error: "Not found" }, 404);
  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
  if (!Object.hasOwn(AUDIO_TYPES, contentType)) return reply({ error: "Send audio/mp4 or audio/wav." }, 415);
  const declared = request.headers.get("x-content-sha256")?.toLowerCase() ?? "";
  if (!/^[a-f0-9]{64}$/.test(declared)) return reply({ error: "X-Content-SHA256 is required." }, 400);
  if (run.audio_object_key && run.audio_sha256 === declared) return reply({ run_id: run.id, has_audio: true });
  if (run.audio_object_key && run.processing_state !== "receiving") return reply({ error: "This call already has its audio." }, 409);
  const bytes = await readBounded(request, MAX_AUDIO_BYTES);
  if (!bytes) return reply({ error: `Audio is larger than ${MAX_AUDIO_BYTES / 1024 / 1024} MiB.` }, 413);
  if (!bytes.byteLength || await digest(bytes) !== declared) return reply({ error: "Audio does not match X-Content-SHA256." }, 422);
  const key = callAudioKey(run.id, declared, contentType);
  try {
    await storeCallAudio(key, bytes, contentType);
  } catch (error) {
    console.error("[call-audio] Upload failed:", (error as Error).message);
    return reply({ error: "Audio storage is unavailable." }, 503);
  }
  if (!await saveAudioRecord(run.id, key, contentType, bytes.byteLength, declared)) {
    return reply({ error: "This call already has its audio." }, 409);
  }
  return reply({ run_id: run.id, has_audio: true });
}
