// Request checks for the worker API (/api/call-intelligence/v1). See docs/call-intelligence/SPEC.md.
import { z } from "zod";

export const MAX_INGEST_BYTES = 256 * 1024;
export const MAX_CHUNK_BYTES = 512 * 1024;
// The Worker has 128 MB of memory and the upload is buffered more than once on its way here.
// About 80 minutes of speech as 32 kbit/s AAC.
export const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
export const AUDIO_TYPES: Record<string, string> = { "audio/mp4": "m4a", "audio/wav": "wav" };
export const HYPOTHESIS_MODELS = ["bn_a", "bn_b", "bn_c", "multi_d"] as const;

const NO_STORE = { "Cache-Control": "no-store" };

export function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

/**
 * The Worker holds only the SHA-256 of the upload key (CALL_INGEST_TOKEN_SHA256), so the key itself never leaves
 * the PC that made it. CALL_INGEST_TOKEN, the key itself, also works. Refuses everything while both are unset.
 */
export async function isIngestAuthorized(request: Request): Promise<boolean> {
  const hash = process.env.CALL_INGEST_TOKEN_SHA256?.trim().toLowerCase();
  const token = process.env.CALL_INGEST_TOKEN;
  const expected = hash && /^[0-9a-f]{64}$/.test(hash) ? hash : token ? await digest(token) : null;
  const presented = /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!expected || !presented) return false;
  // Comparing digests keeps the comparison time independent of the key.
  const actual = await digest(presented);
  let different = 0;
  for (let i = 0; i < expected.length; i++) different |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return different === 0;
}

export async function digest(value: string | ArrayBuffer): Promise<string> {
  const data = typeof value === "string" ? new TextEncoder().encode(value) : value;
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The body, or null when it is larger than `max`. */
export async function readBounded(request: Request, max: number): Promise<ArrayBuffer | null> {
  if (Number(request.headers.get("content-length") ?? 0) > max) return null;
  const bytes = await request.arrayBuffer();
  return bytes.byteLength > max ? null : bytes;
}

export function parseJson(bytes: ArrayBuffer): unknown {
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return undefined; }
}

export const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

// Postgres cannot store a NUL character.
const text = (max: number) => z.string().max(max).transform((value) => value.replace(/\u0000/g, ""));
const sha = z.string().regex(/^[a-f0-9]{64}$/i).transform((value) => value.toLowerCase());
const ms = z.number().int().min(0).max(7 * 24 * 3600 * 1000);

export const ingestSchema = z.object({
  source_key: text(300).pipe(z.string().min(1)),
  title: text(500),
  started_at: z.string().datetime({ offset: true }).nullable(),
  duration_ms: ms,
  attendees: z.array(z.object({ name: text(200), attendance: z.enum(["actual", "invited", "unknown"]) })).max(200),
  sharepoint_url: z.string().url().max(2000).startsWith("https://").nullable(),
  expected_chunks: z.number().int().min(1).max(1000),
  chunk_sha256: z.array(sha).max(1000),
}).refine((body) => body.chunk_sha256.length === body.expected_chunks, "chunk_sha256 must list every chunk");

export const chunkSchema = z.object({
  segments: z.array(z.object({
    segment_id: text(100).pipe(z.string().min(1)),
    start_ms: ms,
    end_ms: ms,
    speaker: text(200).default("Speaker"),
    language: z.enum(["en", "bn", "mixed", "unknown"]),
    hypotheses: z.array(z.object({
      model_id: z.enum(HYPOTHESIS_MODELS),
      text: text(20_000),
      status: text(40),
    })).max(HYPOTHESIS_MODELS.length)
      .refine((list) => new Set(list.map((h) => h.model_id)).size === list.length, "duplicate model_id"),
  }).refine((s) => s.end_ms >= s.start_ms, "end_ms is before start_ms")).max(5000)
    .refine((list) => new Set(list.map((s) => s.segment_id)).size === list.length, "duplicate segment_id"),
});

export function missingChunks(expected: number, received: unknown): number[] {
  const have = new Set(Array.isArray(received) ? received.map(Number) : []);
  return Array.from({ length: expected }, (_, n) => n).filter((n) => !have.has(n));
}
