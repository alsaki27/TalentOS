"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AiApplyDialog, RunBadge, RunTime } from "./AiApplyActivity";
import { ApplicationSites } from "./ApplicationSites";
import { aiApplyReason, type AiApplyActivity } from "@/lib/aiApplyQueueDisplay";
import styles from "./queue.module.css";

interface Ticket {
  id: string;
  app_number: number | null;
  candidates: { id: string; name: string } | null;
  jobs: { title: string; company: string | null } | null;
  ai_apply: AiApplyActivity;
}

const pageSize = 25;

export default function AiApplyQueuePage() {
  const [view, setView] = useState<"ai_apply" | "ai_apply_history">("ai_apply");
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [tickets, setTickets] = useState<Ticket[]>([]);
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
  return <main className="app-queue-page">
    <header className="page-header">
      <div><h1>AI Auto Apply Queue</h1><p className="page-kicker">Reviewed tickets assigned to a worker PC.</p></div>
      <div className="header-actions"><Link className="btn-outline" href="/application-queue">Application Queue</Link>
        <button type="button" className="btn-outline" disabled={loading} onClick={() => setVersion(n => n + 1)}>Refresh</button>
      </div>
    </header>
    {error && <p className="alert alert-error" role="alert">{error}</p>}
    {enabled === false && <p className="card" role="status">AI Auto Apply is disabled in this environment.</p>}
    {enabled === true && <ApplicationSites version={version} />}
    {enabled !== false && <>
      <div className={styles.toolbar}>
        <div className={styles.actions} role="group" aria-label="Queue view">
          {([["ai_apply", "In progress"], ["ai_apply_history", "All activity"]] as const).map(([key, label]) =>
            <button type="button" key={key} className={view === key ? "btn-primary btn-sm" : "btn-outline btn-sm"}
              aria-pressed={view === key} onClick={() => { setPage(1); setView(key); }}>{label}</button>)}
        </div>
        <form className={styles.actions} onSubmit={e => { e.preventDefault(); setPage(1); setSearch(query.trim()); }}>
          <input className="input" aria-label="Search AI queue" placeholder="Candidate, job, company or ticket" type="search"
            value={query} onChange={e => setQuery(e.target.value)} />
          <button type="submit" className="btn-outline btn-sm">Search</button>
        </form>
      </div>
      {loading ? <p role="status">Loading tickets…</p> :
        tickets.length === 0 ? !error && <p className="card">{search ? "No matching tickets." :
          view === "ai_apply" ? "No tickets are with an AI worker." : "No AI worker activity recorded."}</p> :
        <div className={styles.scroll}><table className={styles.table}>
          <caption className="sr-only">{view === "ai_apply" ? "Active tickets" : "Latest AI activity for each ticket"}</caption>
          <thead><tr><th>Ticket / candidate</th><th>Job</th><th>Worker PC</th><th>Status</th><th>Last activity</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{tickets.map(ticket => <tr key={ticket.id}>
            <td><strong>{ticket.app_number ? `A#${ticket.app_number}` : ticket.id}</strong>
              {ticket.candidates && <Link className={styles.line} href={`/candidates/${ticket.candidates.id}`}>{ticket.candidates.name}</Link>}</td>
            <td><strong>{ticket.jobs?.title || "Job unavailable"}</strong><small className={styles.line}>{ticket.jobs?.company}</small></td>
            <td>{ticket.ai_apply.workerLabel || ticket.ai_apply.workerId || "Unassigned"}</td>
            <td><RunBadge status={ticket.ai_apply.status} />
              {ticket.ai_apply.reason && <small className={styles.line}>{aiApplyReason(ticket.ai_apply.reason)}</small>}</td>
            <td><RunTime value={ticket.ai_apply.completedAt || ticket.ai_apply.startedAt || ticket.ai_apply.createdAt} /></td>
            <td>{ticket.candidates && <AiApplyDialog candidateId={ticket.candidates.id} applicationId={ticket.id}
              activity={ticket.ai_apply} title={ticket.jobs?.title || "Application activity"} onReconciled={() => setVersion(n => n + 1)} />}</td>
          </tr>)}</tbody>
        </table></div>}
      {!loading && total > 0 && <div className={styles.toolbar}>
        <small>{total} {total === 1 ? "ticket" : "tickets"} · Updated <RunTime value={updatedAt} /></small>
        {pages > 1 && <div className={styles.actions}>
          <button type="button" className="btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button>
          <span>Page {page} of {pages}</span>
          <button type="button" className="btn-outline btn-sm" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</button>
        </div>}
      </div>}
    </>}
  </main>;
}
