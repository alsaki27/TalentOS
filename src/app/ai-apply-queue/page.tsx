"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { EasyApplyBadge } from "@/components/EasyApplyBadge";
import { AiApplyDialog, LinkedRunDialog, RunBadge, RunTime } from "./AiApplyActivity";
import { aiApplyReason, aiApplyResetUnavailable, type AiApplyQueueTicket } from "@/lib/aiApplyQueueDisplay";
import styles from "./queue.module.css";

const pageSize = 25;
const views = [["ai_apply", "In progress"], ["ai_apply_attention", "Needs attention"], ["ai_apply_history", "All activity"], ["ai_apply_easy", "Easy Apply"]] as const;
const emptyText: Record<typeof views[number][0], string> = {
  ai_apply: "No tickets are with an AI worker.",
  ai_apply_attention: "No tickets need staff action.",
  ai_apply_history: "No AI worker activity recorded.",
  ai_apply_easy: "No verified Easy Apply tickets have AI activity.",
};

export default function AiApplyQueuePage() {
  const [view, setView] = useState<typeof views[number][0]>("ai_apply");
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [tickets, setTickets] = useState<AiApplyQueueTicket[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [easyApplyTagsEnabled, setEasyApplyTagsEnabled] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [resetting, setResetting] = useState<string | null>(null);
  const [resetMessage, setResetMessage] = useState("");
  const [resetReasons, setResetReasons] = useState<[string, number][]>([]);
  const [resetError, setResetError] = useState<{ message: string; ticketHref?: string } | null>(null);
  const viewLabel = views.find(([key]) => key === view)?.[1];
  const resetAllUnavailable = view === "ai_apply" || enabled !== true || loading || resetting !== null || (!search && total === 0);

  async function resetActivity(ticket: AiApplyQueueTicket) {
    if (resetting || aiApplyResetUnavailable(ticket)) return;
    const label = ticket.app_number ? `A#${ticket.app_number}` : ticket.jobs?.title || "Ticket";
    setResetting(ticket.id);
    setResetMessage("");
    setResetReasons([]);
    setResetError(null);
    try {
      const response = await fetch(`/api/ai-apply-queue/${encodeURIComponent(ticket.id)}/reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runId: ticket.ai_apply.requestId || ticket.ai_apply.routingEventId || null,
          createdAt: ticket.ai_apply.createdAt,
          workerId: null,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        const reason = (result.reason && aiApplyReason(result.reason)) || result.error || "Review the ticket’s current activity.";
        setResetError({ message: `${label} could not be reset. ${reason}`,
          ticketHref: result.reason === "approved_pdf_unavailable" ? `/application-queue?applicationId=${encodeURIComponent(ticket.id)}` : undefined });
        return;
      }
      setResetMessage(result.status === "queued"
        ? `${label} reset. Waiting for the first available eligible worker PC.`
        : `${label} already has this reset request. Its latest activity is shown below.`);
    } catch (cause) {
      const detail = cause instanceof Error ? ` ${cause.message}` : "";
      setResetError({ message: `Could not confirm the reset for ${label}.${detail}` });
    } finally {
      setResetting(null);
      setVersion(n => n + 1);
    }
  }

  async function resetAllActivity() {
    if (resetAllUnavailable || !window.confirm(
      `Reset all eligible tickets in ${viewLabel} across every page, regardless of the current search? ` +
      "The first available eligible worker PC can pick them up as fresh runs. Workers configured to submit may send applications.",
    )) return;
    setResetting("all");
    setResetMessage("");
    setResetReasons([]);
    setResetError(null);
    let cursor: string | null = null;
    let resetCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    let checkedBatch = false;
    const skippedReasons = new Map<string, number>();
    try {
      do {
        const params = new URLSearchParams({ view });
        if (cursor) params.set("cursor", cursor);
        const response = await fetch(`/api/ai-apply-queue/reset-all?${params}`, { method: "POST" });
        const result: { resetCount: number; skippedCount: number; failedCount: number; nextCursor: string | null;
          skippedReasons?: Record<string, number>; error?: string } = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not reset AI activity.");
        resetCount += result.resetCount;
        skippedCount += result.skippedCount;
        failedCount += result.failedCount;
        for (const [reason, count] of Object.entries(result.skippedReasons ?? {})) {
          skippedReasons.set(reason, (skippedReasons.get(reason) ?? 0) + count);
        }
        cursor = result.nextCursor;
        checkedBatch = true;
      } while (cursor);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not reset AI activity.";
      setResetError({ message: checkedBatch ? `Reset All in ${viewLabel} stopped before all tickets were checked. ${message}` : message });
    } finally {
      if (checkedBatch) {
        setResetMessage(`${viewLabel}. ${resetCount} ${resetCount === 1 ? "ticket" : "tickets"} reset. ${skippedCount} skipped.` +
          (failedCount > 0 ? ` ${failedCount} failed.` : "") +
          (resetCount > 0 ? " Waiting for eligible worker PCs." : ""));
        setResetReasons([...skippedReasons].sort((first, second) => second[1] - first[1]));
      }
      setResetting(null);
      setVersion(n => n + 1);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let poll = true;
    const params = new URLSearchParams({ view, page: String(page), pageSize: String(pageSize), search });
    async function refresh() {
      try {
        const response = await fetch(`/api/application-queue?${params}`, { signal: controller.signal, cache: "no-store" });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Could not load the AI queue.");
        if (controller.signal.aborted) return;
        setEnabled(body.aiApplyEnabled === true);
        setEasyApplyTagsEnabled(body.easyApplyTagsEnabled === true);
        if (view === "ai_apply_easy" && body.easyApplyTagsEnabled !== true) {
          setView("ai_apply");
          setPage(1);
          return;
        }
        setError("");
        if (body.aiApplyEnabled !== true) { poll = false; setTickets([]); setTotal(0); return; }
        const lastPage = Math.max(1, Math.ceil(body.total / pageSize));
        if (page > lastPage) { setPage(lastPage); return; }
        setTickets(body.items); setTotal(body.total);
        setUpdatedAt(new Date().toISOString());
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load the AI queue.");
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          if (poll) timer = setTimeout(refresh, 15000);
        }
      }
    }
    setLoading(true); setTickets([]); setTotal(0); setError("");
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [view, search, page, version]);

  const pages = Math.max(1, Math.ceil(total / pageSize));
  return <main className={`app-queue-page ${styles.page}`}>
    <header className={styles.header}>
      <div><h1 id="ai-apply-heading" tabIndex={-1}>AI Auto Apply Queue</h1>
        {updatedAt && <small className={styles.updated}>Last updated <RunTime value={updatedAt} /></small>}</div>
      <button type="button" className="btn-outline btn-sm" disabled={loading} onClick={() => setVersion(n => n + 1)}>Refresh</button>
    </header>
    {error && <p className="alert alert-error" role="alert">{error}</p>}
    {resetError && <p className="alert alert-error" role="alert">{resetError.message}
      {resetError.ticketHref && <> <Link href={resetError.ticketHref}>Check the ticket’s résumé</Link></>}</p>}
    {resetMessage && <div className={styles.resetSummary} role="status">{resetMessage}
      {resetReasons.length > 0 && <ul aria-label="Reasons tickets were skipped">
        {resetReasons.map(([reason, count]) => <li key={reason}>{count} {count === 1 ? "ticket" : "tickets"}. {aiApplyReason(reason)}</li>)}
      </ul>}
    </div>}
    {enabled === false && <p className="card" role="status">AI Auto Apply is disabled in this environment.</p>}
    <Suspense fallback={null}><LinkedRunDialog onReconciled={() => setVersion(n => n + 1)} /></Suspense>
    {enabled !== false && <section aria-label="Application activity" className={styles.panel}>
      <div className={styles.toolbar}>
        <div className={styles.filters} role="group" aria-label="Queue view">
          {views.filter(([key]) => key !== "ai_apply_easy" || easyApplyTagsEnabled).map(([key, label]) =>
            <button type="button" key={key}
              aria-pressed={view === key} onClick={() => { setPage(1); setView(key); }}>{label}</button>)}
        </div>
        <div className={styles.actions}>
          <form className={styles.actions} role="search" onSubmit={e => { e.preventDefault(); setPage(1); setSearch(query.trim()); }}>
            <input className="input" aria-label="Search AI queue" placeholder="Candidate, company, job or A#" type="search"
              value={query} onChange={e => setQuery(e.target.value)} />
            <button type="submit" className="btn-outline btn-sm">Search</button>
          </form>
          <button type="button" className="btn-outline btn-sm" disabled={resetAllUnavailable}
            title={view === "ai_apply" ? "Wait for runs to stop before resetting them" : `Reset eligible tickets across all pages of ${viewLabel}`}
            onClick={() => void resetAllActivity()}>{resetting === "all" ? "Resetting…" : "Reset All"}</button>
        </div>
      </div>
      {loading ? <p className={styles.empty} role="status">Loading tickets…</p> :
        tickets.length === 0 ? !error && <p className={styles.empty} role="status">{search ? "No matching tickets." : emptyText[view]}</p> :
        <div className={styles.scroll}><table className={styles.table}>
          <caption className="sr-only">{viewLabel} tickets</caption>
          <thead><tr><th scope="col">Candidate / ticket</th><th scope="col">Job</th><th scope="col">Run status</th><th scope="col">Worker / last activity</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{tickets.map(ticket => <tr key={ticket.id}>
            <td data-label="Candidate / ticket">{ticket.candidates && <Link className={styles.name} href={`/candidates/${ticket.candidates.id}`}>{ticket.candidates.name}</Link>}
              <small className={styles.line}>{ticket.app_number ? `A#${ticket.app_number}` : ticket.id}</small></td>
            <td data-label="Job"><strong>{ticket.jobs?.title || "Job unavailable"}</strong><small className={styles.line}>{ticket.jobs?.company}</small><EasyApplyBadge check={ticket.jobs?.easy_apply} /></td>
            <td data-label="Run status"><RunBadge status={ticket.ai_apply.status} reason={ticket.ai_apply.reason} />
              {ticket.ai_apply.reason && <small className={styles.line}>{aiApplyReason(ticket.ai_apply.reason)}</small>}</td>
            <td data-label="Worker / last activity">{ticket.ai_apply.workerLabel || ticket.ai_apply.workerId || "Unassigned"}
              <small className={styles.line}><RunTime value={ticket.ai_apply.completedAt || ticket.ai_apply.startedAt || ticket.ai_apply.createdAt} /></small></td>
            <td><div className={styles.rowActions}>{ticket.candidates && <AiApplyDialog candidateId={ticket.candidates.id} jobId={ticket.jobs?.id} applicationId={ticket.id}
              activity={ticket.ai_apply} title={ticket.jobs?.title || "Application activity"}
              contextLabel={[ticket.app_number && `A#${ticket.app_number}`, ticket.candidates.name, ticket.jobs?.company].filter(Boolean).join(" · ")}
              onReconciled={() => setVersion(n => n + 1)} onHandoffChange={() => setVersion(n => n + 1)} />}
              <button type="button" className="btn-outline btn-sm"
                aria-label={`Reset ${ticket.app_number ? `A#${ticket.app_number}` : "activity"}`}
                title={aiApplyResetUnavailable(ticket) || "Request a fresh worker check using the current approved résumé and answers"}
                disabled={resetting !== null || aiApplyResetUnavailable(ticket) !== null}
                onClick={() => void resetActivity(ticket)}>
                {resetting === ticket.id ? "Resetting…" : "Reset"}
              </button>
            </div></td>
          </tr>)}</tbody>
        </table></div>}
      {!loading && total > 0 && <div className={styles.footer}>
        <small>{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total} {total === 1 ? "ticket" : "tickets"}</small>
        {pages > 1 && <div className={styles.actions}>
          <button type="button" className="btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button>
          <span>Page {page} of {pages}</span>
          <button type="button" className="btn-outline btn-sm" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</button>
        </div>}
      </div>}
    </section>}
  </main>;
}
