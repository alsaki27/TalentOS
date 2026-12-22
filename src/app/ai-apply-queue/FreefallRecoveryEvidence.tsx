"use client";
import { useEffect, useState } from "react";
import { SUBMISSION_UUID } from "@/lib/submissionRecords";
import styles from "./queue.module.css";

const labels: Record<string, string> = {
  freefall_recovery_granted: "Recovery eligible",
  freefall_recovery_reserve: "Form inspection reserved",
  freefall_recovery_record: "Freefall decision recorded",
  freefall_recovery_authorize: "Form reinspection authorized",
  freefall_recovery_outcome: "Recovery checked",
};
type Event = {
  event: string;
  at: string;
  decision: string | null;
  outcome: string | null;
  elapsedMs: number | null;
};
export function FreefallRecoveryEvidence({
  requestId,
  completedAt,
}: {
  requestId: string;
  completedAt?: string | null;
}) {
  const [result, setResult] = useState<{ id: string; events: Event[] }>();
  useEffect(() => {
    if (!SUBMISSION_UUID.test(requestId)) return;
    const controller = new AbortController();
    void fetch(`/api/ai-apply-queue/runs/${requestId}/freefall-recovery`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!controller.signal.aborted && Array.isArray(body?.events))
          setResult({
            id: requestId,
            events: body.events
              .filter((e: Event) => e && Object.hasOwn(labels, e.event))
              .slice(0, 10),
          });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [requestId, completedAt]);
  if (result?.id !== requestId || !result.events.length) return null;
  return (
    <section
      className={styles.runInformation}
      aria-label="Freefall recovery evidence"
    >
      <h3>Freefall recovery</h3>
      {result.events.map((e, i) => (
        <dl className={styles.metadata} key={i}>
          <div>
            <dt>Status</dt>
            <dd>{labels[e.event]}</dd>
          </div>
          {e.decision && (
            <div>
              <dt>Decision</dt>
              <dd>{e.decision}</dd>
            </div>
          )}
          {e.outcome && (
            <div>
              <dt>Result</dt>
              <dd>{e.outcome}</dd>
            </div>
          )}
        </dl>
      ))}
    </section>
  );
}
