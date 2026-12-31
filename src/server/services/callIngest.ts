// Storage of what the transcription PC uploads. Every step is safe to repeat and a
// finalized call is never overwritten.
import type { z } from "zod";
import { execute, queryOne } from "@/server/db/neon";
import { chunkSchema, ingestSchema, missingChunks } from "@/lib/calls/ingest";

export interface CallRun {
  id: string;
  processing_state: "receiving" | "queued" | "processing" | "ready" | "failed";
  processing_error: string | null;
  expected_chunks: number;
  chunk_sha256: string[];
  received_chunks: number[];
  audio_object_key: string | null;
  audio_sha256: string | null;
}

const RUN_COLUMNS = `id, processing_state, processing_error, expected_chunks, chunk_sha256, received_chunks,
  audio_object_key, audio_sha256`;

export function findRun(id: string) {
  return queryOne<CallRun>(`SELECT ${RUN_COLUMNS} FROM call_records WHERE id = $1::uuid`, [id]);
}

/** Chunks still owed. Nothing is owed once the call is finalized. */
export function owedChunks(run: CallRun) {
  return run.processing_state === "receiving" ? missingChunks(run.expected_chunks, run.received_chunks) : [];
}

export async function ingestCall(body: z.output<typeof ingestSchema>) {
  const values = [body.source_key, body.title, body.started_at, body.duration_ms, JSON.stringify(body.attendees),
    body.sharepoint_url, body.expected_chunks, JSON.stringify(body.chunk_sha256)];
  const created = await queryOne<CallRun>(
    `INSERT INTO call_records (source_key, title, started_at, duration_ms, attendees, sharepoint_url, expected_chunks, chunk_sha256)
     VALUES ($1, $2, $3::timestamptz, $4, $5::jsonb, $6, $7, $8::jsonb)
     ON CONFLICT (source_key) DO NOTHING RETURNING ${RUN_COLUMNS}`, values);
  if (created) return { run: created, duplicate: false };

  // A changed transcript for a call still being received starts its chunks over.
  await execute(
    `WITH changed AS (
       UPDATE call_records SET title = $2, started_at = $3::timestamptz, duration_ms = $4, attendees = $5::jsonb,
              sharepoint_url = $6, expected_chunks = $7, chunk_sha256 = $8::jsonb, received_chunks = '[]'::jsonb, updated_at = now()
        WHERE source_key = $1 AND processing_state = 'receiving' AND chunk_sha256 <> $8::jsonb
       RETURNING id
     )
     DELETE FROM call_segments s USING changed WHERE s.call_id = changed.id`, values);
  const run = await queryOne<CallRun>(`SELECT ${RUN_COLUMNS} FROM call_records WHERE source_key = $1`, [body.source_key]);
  if (!run) throw new Error("Call record disappeared during ingest.");
  return { run, duplicate: true };
}

/** False when the call stopped accepting this chunk between the check and the write. */
export async function saveChunk(id: string, n: number, hash: string, segments: z.output<typeof chunkSchema>["segments"]) {
  const saved = await queryOne(
    `WITH rec AS (
       UPDATE call_records SET updated_at = now(), received_chunks =
              CASE WHEN received_chunks @> to_jsonb($2::int) THEN received_chunks ELSE received_chunks || to_jsonb($2::int) END
        WHERE id = $1::uuid AND processing_state = 'receiving' AND chunk_sha256->>($2::int) = $3
       RETURNING id
     ), ins AS (
       INSERT INTO call_segments (call_id, segment_id, start_ms, end_ms, speaker, language, hypotheses)
       SELECT rec.id, s.segment_id, s.start_ms, s.end_ms, s.speaker, s.language, s.hypotheses
         FROM rec, jsonb_to_recordset($4::jsonb)
              AS s(segment_id text, start_ms bigint, end_ms bigint, speaker text, language text, hypotheses jsonb)
       ON CONFLICT (call_id, segment_id) DO UPDATE SET start_ms = EXCLUDED.start_ms, end_ms = EXCLUDED.end_ms,
              speaker = EXCLUDED.speaker, language = EXCLUDED.language, hypotheses = EXCLUDED.hypotheses
     )
     SELECT id FROM rec`, [id, n, hash, JSON.stringify(segments)]);
  return Boolean(saved);
}

/** Records uploaded audio. A finalized call only accepts audio it does not have yet. */
export async function saveAudioRecord(id: string, key: string, contentType: string, bytes: number, hash: string) {
  return Boolean(await queryOne(
    `UPDATE call_records SET audio_object_key = $2, audio_content_type = $3, audio_bytes = $4, audio_sha256 = $5, updated_at = now()
      WHERE id = $1::uuid AND (processing_state = 'receiving' OR audio_object_key IS NULL) RETURNING id`,
    [id, key, contentType, bytes, hash]));
}

/** Queues a complete call. Finalizing a failed call again retries it. */
export async function queueCall(id: string) {
  await execute(
    `UPDATE call_records SET processing_state = 'queued', processing_error = NULL, attempts = 0, lease_until = NULL, updated_at = now()
      WHERE id = $1::uuid AND (processing_state = 'failed' OR (processing_state = 'receiving'
        AND jsonb_array_length(received_chunks) = expected_chunks))`, [id]);
}
