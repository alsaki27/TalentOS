"use client";

import { useEffect, useState } from "react";
import type { AiApplySiteSummary } from "@/server/services/aiApplySiteSummary";
import styles from "./queue.module.css";

export function ApplicationSites({ version }: { version: number }) {
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<AiApplySiteSummary | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setReport(null);
    setError("");
    async function load() {
      try {
        const response = await fetch("/api/ai-apply-queue/application-sites",
          { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error(response.status === 403
          ? "Staff queue access is required to view application sites." : "Application sites could not be loaded. Use Refresh to retry.");
        const data = await response.json() as AiApplySiteSummary;
        if (!controller.signal.aborted) setReport(data);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Application sites could not be loaded.");
      }
    }
    void load();
    return () => controller.abort();
  }, [open, version]);

  return <details className={styles.history} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Application sites</summary>
    {open && <div>
      {error && <p role="alert">{error}</p>}
      {!report && !error && <p role="status">Loading website counts…</p>}
      {report && <>
        <p>{report.eligibleTickets} reviewed, ready {report.eligibleTickets === 1 ? "ticket" : "tickets"} with approved PDFs.
          {" "}A posting link is counted when the ticket has no usable application link.</p>
        {report.unknownTickets > 0 && <p>{report.unknownTickets} with no identifiable website.</p>}
        {report.sites.length > 0 && <div className={styles.scroll}><table className={styles.table}>
          <caption>{report.siteCount > report.sites.length ? `Top ${report.sites.length} of ${report.siteCount} websites` : "Websites on eligible tickets"}</caption>
          <thead><tr><th scope="col">Website</th><th scope="col">Tickets</th><th scope="col">Application link</th><th scope="col">Posting link only</th></tr></thead>
          <tbody>{report.sites.map(site => <tr key={site.host}><th scope="row">{site.host}</th>
            <td>{site.tickets}</td><td>{site.fromApply}</td><td>{site.fromPosting}</td></tr>)}</tbody>
        </table></div>}
      </>}
    </div>}
  </details>;
}
