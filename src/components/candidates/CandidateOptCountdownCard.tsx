"use client";

import { useEffect, useState } from "react";
import { formatOptCalendarDate, getOptApprovalCountdown, optDurationLabel, type CandidateOptStatusRecord } from "@/lib/candidateOptStatus";
import styles from "./CandidateProfileOverview.module.css";

export function CandidateOptCountdownCard({ candidateId, candidateName }: { candidateId: string; candidateName: string }) {
  const [records, setRecords] = useState<CandidateOptStatusRecord[] | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let request: AbortController | undefined;
    async function refresh() {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const response = await fetch(`/api/candidates/${candidateId}/opt-status`, {
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error("Could not load OPT trackers");
        const data: CandidateOptStatusRecord[] = await response.json();
        if (!Array.isArray(data)) throw new Error("Unexpected OPT tracker response");
        if (!controller.signal.aborted) {
          setRecords(data);
          setLoadError(false);
        }
      } catch {
        if (!controller.signal.aborted) setLoadError(true);
      }
    }
    void refresh();
    const interval = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 15_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("candidate-opt-status-updated", refresh);
    return () => {
      request?.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("candidate-opt-status-updated", refresh);
    };
  }, [candidateId]);

  return (
    <section className={styles.compactCard} aria-label={`${candidateName} OPT approval countdowns`}>
      <header className={styles.compactHeader}><h2>OPT approval trackers</h2></header>
      {loadError ? <p className={styles.compactNote}>Could not load the latest countdowns.</p> :
        records === null ? <p className={styles.compactNote}>Loading trackers…</p> :
        !records.length ? <p className={styles.compactNote}>No OPT trackers recorded.</p> :
        records.map(({ id, tracker, data }) => {
          const countdown = data.approvalDate ? getOptApprovalCountdown(data.approvalDate, undefined, tracker) : null;
          return (
            <dl key={id} className={styles.clockFacts}>
              <div><dt>Tracker</dt><dd>{tracker.country} · {optDurationLabel(tracker)}</dd></div>
              <div><dt>Time remaining</dt><dd className={styles.keyValue}>
                {countdown ? countdown.hasStarted ? `${countdown.daysRemaining} days left` :
                  `Starts ${formatOptCalendarDate(countdown.startDate)}` : "Approval date needed"}
              </dd></div>
              <div><dt>{countdown?.isExpired ? "Ended" : "Ends"}</dt><dd>
                {countdown ? formatOptCalendarDate(countdown.endDate) : "—"}
              </dd></div>
            </dl>
          );
        })}
    </section>
  );
}
