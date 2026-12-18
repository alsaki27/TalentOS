import { backgroundDispatch } from "@/server/lib/waitUntil";
import { deliverAiApplyStaffNotices } from "../aiApplyStaffNotifications";
import { answerChecksEnabled } from "./answerHandoff";

// The worker only waits for the durable result write. The two agent calls
// share one short deadline, leaving room for the notice and outbox writes.
// Cron can recover the same rows if the isolate goes away.
export function scheduleAnswerChecks(applicationId: string, requestId: string) {
  const signal = AbortSignal.timeout(22_000);
  backgroundDispatch((async () => {
    try {
      if (await answerChecksEnabled()) {
        const { dispatchAnswerChecks } = await import("./aiApplyOutboxDispatcher");
        await dispatchAnswerChecks(applicationId, requestId, signal);
      }
    } catch {
      console.error("[AI Apply] Answer checks deferred to the dispatcher.");
    } finally {
      // The same projection protects polling and other sources of staff
      // notices if another claimant still owns one of these two checks.
      await deliverAiApplyStaffNotices({ applications: [applicationId] });
    }
  })());
}
