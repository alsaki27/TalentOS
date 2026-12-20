import { getCurrentUserContext } from "@/lib/auth";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { aiNoticeRevision } from "@/server/services/aiApplyStaffNotifications";

export const dynamic = "force-dynamic";

// Changes are signalled, never streamed as candidate data. Only the normal
// authenticated feed can return details after rechecking current access.
export async function GET(request: Request) {
  const context = await getCurrentUserContext();
  if (!context) return new Response(null,{status:401});
  if (!isAiApplyQueueEnabled()) return new Response(null,{status:204});
  const userId = context.profile.user_id;
  const encoder = new TextEncoder();
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function stop() {
    closed = true;
    clearTimeout(timer);
    request.signal.removeEventListener("abort",stop);
  }
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      request.signal.addEventListener("abort",stop,{once:true});
      const start = Date.now();
      let last: string | undefined;
      let heartbeat = start;
      async function check() {
        if (closed || request.signal.aborted) return;
        try {
          const revision = await aiNoticeRevision(userId);
          if (closed) return;
          if (!revision || Date.now()-start >= 55_000) {
            if (!revision) controller.enqueue(encoder.encode("data: refresh\n\n"));
            stop();
            controller.close();
            return;
          }
          if (last !== revision || Date.now()-heartbeat >= 15_000) {
            controller.enqueue(encoder.encode(last !== revision ? "retry: 1500\ndata: refresh\n\n" : ": keepalive\n\n"));
            last = revision;
            heartbeat = Date.now();
          }
          timer = setTimeout(check,2_000);
        } catch {
          if (!closed) { stop(); controller.close(); }
        }
      }
      void check();
    },
    cancel: stop,
  });
  return new Response(stream,{headers:{
    "Content-Type":"text/event-stream; charset=utf-8",
    "Cache-Control":"private, no-store, no-transform",
    "X-Accel-Buffering":"no",
  }});
}
