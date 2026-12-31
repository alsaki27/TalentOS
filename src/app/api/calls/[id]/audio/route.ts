// GET /api/calls/{id}/audio (Range supported). Hidden calls are a 404.
import { visibleCallsSql } from "@/lib/calls/access";
import { queryOne } from "@/server/db/neon";
import { readCallAudio } from "@/server/services/callAudio";
import { auditCall, callNotFound, isUuid, requireCallViewer } from "../../_shared";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: { id: string } }) {
  const { response, viewer, context } = await requireCallViewer();
  if (response) return response;
  if (!isUuid(params.id)) return callNotFound();

  const visible = visibleCallsSql(viewer, "r", 2);
  const call = await queryOne<{ audio_object_key: string | null }>(
    `SELECT r.audio_object_key FROM call_records r WHERE r.id = $1::uuid AND ${visible.sql}`,
    [params.id, ...visible.params],
  );
  if (!call?.audio_object_key) return callNotFound();

  const range = request.headers.get("range");
  // Every request is recorded: a later byte range is as much a listen as the first.
  await auditCall(context, "call_audio_viewed", { callId: params.id, range });

  const audio = await readCallAudio(call.audio_object_key, range);
  const headers = new Headers(audio.headers);
  headers.set("Cache-Control", "private, no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(audio.body as BodyInit | null, { status: audio.status, headers });
}
