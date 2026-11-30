"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { AiApplyDialog, LinkedRunDialog, RunBadge, RunTime } from "./AiApplyActivity";
import { aiApplyReason, type AiApplyQueueTicket } from "@/lib/aiApplyQueueDisplay";
import styles from "./queue.module.css";

const pageSize = 25;
const views = [["ai_apply", "In progress"], ["ai_apply_attention", "Needs attention"], ["ai_apply_history", "All activity"]] as const;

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
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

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
    {enabled === false && <p className="card" role="status">AI Auto Apply is disabled in this environment.</p>}
    <Suspense fallback={null}><LinkedRunDialog onReconciled={() => setVersion(n => n + 1)} /></Suspense>
    {enabled !== false && <section aria-label="Application activity" className={styles.panel}>
      <div className={styles.toolbar}>
        <div className={styles.filters} role="group" aria-label="Queue view">
          {views.map(([key, label]) =>
            <button type="button" key={key}
              aria-pressed={view === key} onClick={() => { setPage(1); setView(key); }}>{label}</button>)}
        </div>
        <form className={styles.actions} role="search" onSubmit={e => { e.preventDefault(); setPage(1); setSearch(query.trim()); }}>
          <input className="input" aria-label="Search AI queue" placeholder="Candidate, company, job or A#" type="search"
            value={query} onChange={e => setQuery(e.target.value)} />
          <button type="submit" className="btn-outline btn-sm">Search</button>
        </form>
      </div>
      {loading ? <p className={styles.empty} role="status">Loading tickets…</p> :
        tickets.length === 0 ? !error && <p className={styles.empty} role="status">{search ? "No matching tickets." :
          view === "ai_apply" ? "No tickets are with an AI worker." : view === "ai_apply_attention" ? "No tickets need staff action." : "No AI worker activity recorded."}</p> :
        <div className={styles.scroll}><table className={styles.table}>
          <caption className="sr-only">{views.find(([key]) => key === view)?.[1]} tickets</caption>
          <thead><tr><th scope="col">Candidate / ticket</th><th scope="col">Job</th><th scope="col">Run status</th><th scope="col">Worker / last activity</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{tickets.map(ticket => <tr key={ticket.id}>
            <td data-label="Candidate / ticket">{ticket.candidates && <Link className={styles.name} href={`/candidates/${ticket.candidates.id}`}>{ticket.candidates.name}</Link>}
              <small className={styles.line}>{ticket.app_number ? `A#${ticket.app_number}` : ticket.id}</small></td>
            <td data-label="Job"><strong>{ticket.jobs?.title || "Job unavailable"}</strong><small className={styles.line}>{ticket.jobs?.company}</small></td>
            <td data-label="Run status"><RunBadge status={ticket.ai_apply.status} reason={ticket.ai_apply.reason} />
              {ticket.ai_apply.reason && <small className={styles.line}>{aiApplyReason(ticket.ai_apply.reason)}</small>}</td>
            <td data-label="Worker / last activity">{ticket.ai_apply.workerLabel || ticket.ai_apply.workerId || "Unassigned"}
              <small className={styles.line}><RunTime value={ticket.ai_apply.completedAt || ticket.ai_apply.startedAt || ticket.ai_apply.createdAt} /></small></td>
            <td>{ticket.candidates && <AiApplyDialog candidateId={ticket.candidates.id} jobId={ticket.jobs?.id} applicationId={ticket.id}
              activity={ticket.ai_apply} title={ticket.jobs?.title || "Application activity"}
              contextLabel={[ticket.app_number && `A#${ticket.app_number}`, ticket.candidates.name, ticket.jobs?.company].filter(Boolean).join(" · ")}
              onReconciled={() => setVersion(n => n + 1)} onHandoffChange={() => setVersion(n => n + 1)} />}</td>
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
