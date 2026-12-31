// Call recordings live in a private R2 bucket and are only ever read through this
// server. No URL to them is created or stored.
import { getPrivateCallAudio, putPrivateCallAudio } from "@/server/storage/storageApi";
import { AUDIO_TYPES } from "@/lib/calls/ingest";

export function callAudioKey(callId: string, sha256: string, contentType: string) {
  return `calls/${callId}/${sha256}.${AUDIO_TYPES[contentType]}`;
}

export async function storeCallAudio(objectKey: string, bytes: ArrayBuffer, contentType: string) {
  await putPrivateCallAudio(objectKey, bytes, contentType);
}

export interface CallAudioResponse {
  body: ReadableStream<Uint8Array> | null;
  status: number;
  headers: Record<string, string>;
}

/**
 * Reads a recording for a caller that has ALREADY checked canViewCall.
 * Status is 200, 206, 404 or 416. A Range header that is not a single byte range is ignored.
 */
export async function readCallAudio(objectKey: string, rangeHeader?: string | null): Promise<CallAudioResponse> {
  const range = rangeHeader && /^bytes=(\d+-\d*|-\d+)$/.test(rangeHeader) ? rangeHeader : null;
  const upstream = await getPrivateCallAudio(objectKey, range);
  const headers: Record<string, string> = {
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (upstream.status === 404 || upstream.status === 416) {
    await upstream.body?.cancel();
    const contentRange = upstream.headers.get("content-range");
    if (contentRange) headers["Content-Range"] = contentRange;
    return { body: null, status: upstream.status, headers };
  }
  if (upstream.status !== 200 && upstream.status !== 206) {
    await upstream.body?.cancel();
    throw new Error(`Call audio read failed (${upstream.status}).`);
  }
  for (const name of ["Content-Type", "Content-Length", "Content-Range"]) {
    const value = upstream.headers.get(name);
    if (value) headers[name] = value;
  }
  return { body: upstream.body, status: upstream.status, headers };
}
