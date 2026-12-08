"use client";

import { ArrowRight, ListChecks, RefreshCw, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type ChangeEvent } from "react";
import { EasyApplyBadge } from "@/components/EasyApplyBadge";
import { canShowStaffActions, isAppliedTicket, JobPostingLinks, LinkedRunDialog, RunBadge, RunTime } from "./AiApplyActivity";
import { aiApplyActivityReason, aiApplyAnswerHref, aiApplyReason, aiApplyResetUnavailable, aiApplyResolutionLink, aiApplyRunHref, type AiApplyQueueTicket } from "@/lib/aiApplyQueueDisplay";
import { aiApplyActionOptions, aiApplySourceOptions, aiApplyTimelineOptions, parseAiApplyQueueFilters } from "@/lib/aiApplyQueueFilters";
import styles from "./queue.module.css";

const pageSize = 25;
const filterFields = ["candidateId", "search", "timeline", "action", "source"] as const;
const views = [
  { tab: "in-progress", view: "ai_apply", label: "In progress", empty: "No tickets are with an AI worker." },
  { tab: "needs-attention", view: "ai_apply_attention", label: "Needs attention", empty: "No tickets need staff action." },
  { tab: "all-activity", view: "ai_apply_history", label: "All activity", empty: "No AI worker activity recorded." },
  { tab: "easy-apply", view: "ai_apply_easy", label: "Easy Apply", empty: "No verified Easy Apply tickets have AI activity." },
] as const;

function queueHref(tab: typeof views[number]["tab"], filters: string, page = 1, runId?: string) {
  const params = new URLSearchParams(filters);
  params.set("tab", tab);
  if (page > 1) params.set("page", String(page));
  if (runId) params.set("run", runId);
  return `/ai-apply-queue?${params}`;
}

function serializeFilters(values: ReturnType<typeof parseAiApplyQueueFilters>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value) query.set(key, value);
  }
  return query.toString();
}

function readFilters(form: HTMLFormElement) {
  const input = new FormData(form);
  return parseAiApplyQueueFilters(new URLSearchParams(filterFields.map(key => [key, String(input.get(key) ?? "")])));
}

export default function AiApplyQueuePage() {
  return <Suspense fallback={<p className={styles.empty} role="status">Loading AI Apply Queue…</p>}><QueueActivity /></Suspense>;
}

function QueueActivity() {
  const router = useRouter();
  const params = useSearchParams();
  const { tab, view, label: viewLabel, empty } = views.find(item => item.tab === params.get("tab")) ?? views[0];
  const pageParam = params.get("page");
  const page = pageParam && /^[1-9]\d{0,5}$/.test(pageParam) ? Number(pageParam) : 1;
  const filters = parseAiApplyQueueFilters(new URLSearchParams(params.toString()));
  const filterQuery = serializeFilters(filters);
  const requestScope = new URLSearchParams(filterQuery);
  requestScope.set("view", view);
  const scopeQuery = requestScope.toString();
  const [loadedScope, setLoadedScope] = useState("");
  const [version, setVersion] = useState(0);
  const [tickets, setTickets] = useState<AiApplyQueueTicket[]>([]);
  const [candidates, setCandidates] = useState<{ id: string; name: string }[]>([]);
  const [candidateError, setCandidateError] = useState(false);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [selectedFilters, setSelectedFilters] = useState(filters);
  const [searchInput, setSearchInput] = useState(filters.search);
  const [easyApplyTagsEnabled, setEasyApplyTagsEnabled] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [resetting, setResetting] = useState<string | null>(null);
  const [resetMessage, setResetMessage] = useState("");
  const [resetReasons, setResetReasons] = useState<[string, number][]>([]);
  const [resetError, setResetError] = useState<{ message: string; ticketHref?: string } | null>(null);
  const resetBusy = useRef(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout>>();
  const pendingFilters = serializeFilters({ ...selectedFilters, search: searchInput.trim() }) !== filterQuery;
  const isLoading = loading || loadedScope !== `${scopeQuery}&page=${page}`;
  const resetAllUnavailable = view === "ai_apply" || enabled !== true || isLoading || pendingFilters || resetting !== null || total === 0;

  useEffect(() => {
    const committed = parseAiApplyQueueFilters(new URLSearchParams(filterQuery));
    setSearchInput(committed.search);
    setSelectedFilters(committed);
    return () => clearTimeout(searchTimer.current);
  }, [tab, filterQuery]);

  function applyFilters(form: HTMLFormElement) {
    clearTimeout(searchTimer.current);
    const input = readFilters(form);
    setSelectedFilters(input);
    const nextQuery = serializeFilters(input);
    if (nextQuery !== filterQuery) router.push(queueHref(tab, nextQuery), { scroll: false });
  }

  function changeSelect(event: ChangeEvent<HTMLSelectElement>) {
    if (event.currentTarget.form) applyFilters(event.currentTarget.form);
  }

  function changeSearch(event: ChangeEvent<HTMLInputElement>) {
    const { form, value } = event.currentTarget;
    setSearchInput(value);
    clearTimeout(searchTimer.current);
    if (form) searchTimer.current = setTimeout(() => applyFilters(form), 300);
  }

  async function resetActivity(ticket: AiApplyQueueTicket) {
    if (resetBusy.current || isLoading || pendingFilters || aiApplyResetUnavailable(ticket)) return;
    resetBusy.current = true;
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
      resetBusy.current = false;
      setResetting(null);
      setVersion(n => n + 1);
    }
  }

  async function resetAllActivity() {
    if (resetBusy.current || resetAllUnavailable || !window.confirm(
      `Send all eligible tickets in ${viewLabel}${filterQuery ? " matching these filters" : ""} back to the worker queue? This includes every page. ` +
      "A worker configured to submit can send these applications.",
    )) return;
    resetBusy.current = true;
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
        const params = new URLSearchParams(scopeQuery);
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
      resetBusy.current = false;
      setResetting(null);
      setVersion(n => n + 1);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/application-queue?options=candidates", { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error();
        const options: { id: string; name: string }[] = await response.json();
        if (!controller.signal.aborted) {
          setCandidates(options);
          setCandidateError(false);
        }
      } catch {
        if (!controller.signal.aborted) setCandidateError(true);
      }
    })();
    return () => controller.abort();
  }, [version]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let poll = true;
    const params = new URLSearchParams(scopeQuery);
    params.set("page", String(page));
    params.set("pageSize", String(pageSize));
    async function refresh() {
      try {
        const response = await fetch(`/api/application-queue?${params}`, { signal: controller.signal, cache: "no-store" });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Could not load the AI queue.");
        if (controller.signal.aborted) return;
        setEnabled(body.aiApplyEnabled === true);
        setEasyApplyTagsEnabled(body.easyApplyTagsEnabled === true);
        if (view === "ai_apply_easy" && body.easyApplyTagsEnabled !== true) {
          poll = false;
          router.replace(queueHref("in-progress", filterQuery), { scroll: false });
          return;
        }
        setError("");
        if (body.aiApplyEnabled !== true) { poll = false; setTickets([]); setTotal(0); return; }
        const lastPage = Math.max(1, Math.ceil(body.total / pageSize));
        if (page > lastPage) {
          poll = false;
          router.replace(queueHref(tab, filterQuery, lastPage), { scroll: false });
          return;
        }
        setTickets(body.items); setTotal(body.total);
        setUpdatedAt(new Date().toISOString());
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load the AI queue.");
      } finally {
        if (!controller.signal.aborted) {
          setLoadedScope(`${scopeQuery}&page=${page}`);
          setLoading(false);
          if (poll) timer = setTimeout(refresh, 15000);
        }
      }
    }
    setLoading(true); setTickets([]); setTotal(0); setError("");
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [view, tab, scopeQuery, filterQuery, page, version, router]);

  const pages = Math.max(1, Math.ceil(total / pageSize));
  return <main className={`app-queue-page ${styles.page}`}>
    <header className={styles.header}>
      <div><h1 id="ai-apply-heading" tabIndex={-1}>AI Apply Queue</h1>
        {updatedAt && <small className={styles.updated}>Last updated <RunTime value={updatedAt} /></small>}</div>
      <button type="button" className={styles.control} disabled={isLoading} onClick={() => setVersion(n => n + 1)}>
        <RefreshCw aria-hidden="true" />Refresh
      </button>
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
    <LinkedRunDialog onReconciled={() => setVersion(n => n + 1)} />
    {enabled !== false && <section aria-label="Application activity" className={styles.panel} aria-busy={isLoading}>
      <div className={styles.toolbar}>
        <div className={styles.viewBar}>
          <nav className={styles.tabs} aria-label="AI Apply Queue views">
            {views.filter(item => item.view !== "ai_apply_easy" || easyApplyTagsEnabled).map(item =>
              <Link key={item.tab} href={queueHref(item.tab, filterQuery)} scroll={false}
                aria-current={tab === item.tab ? "page" : undefined}>{item.label}</Link>)}
          </nav>
          <button type="button" className={styles.control} disabled={resetAllUnavailable}
            title={view === "ai_apply" ? "Wait for runs to stop before resetting them" : `Reset matching eligible tickets across all pages of ${viewLabel}`}
            onClick={() => void resetAllActivity()}><RotateCcw aria-hidden="true" />{resetting === "all" ? "Resetting…" : "Reset all"}</button>
        </div>
        <form className={styles.filterForm} aria-label="Filter application activity"
          onSubmit={event => {
            event.preventDefault();
            applyFilters(event.currentTarget);
          }}>
          <label className={styles.candidateFilter} htmlFor="ai-queue-candidate">Candidate
            <select id="ai-queue-candidate" className="input" name="candidateId" value={selectedFilters.candidateId}
              aria-label="Candidate" aria-describedby={candidateError ? "ai-queue-candidate-error" : undefined} onChange={changeSelect}>
              <option value="">All candidates</option>
              {selectedFilters.candidateId && !candidates.some(candidate => candidate.id === selectedFilters.candidateId) &&
                <option key={selectedFilters.candidateId} value={selectedFilters.candidateId}>Selected candidate</option>}
              {candidates.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
            </select>
            {candidateError && <small id="ai-queue-candidate-error">Names could not load. Use Refresh to try again.</small>}
          </label>
          <label className={styles.searchFilter} htmlFor="ai-queue-search">Search
            <input id="ai-queue-search" className="input" name="search" placeholder="Company, job or ticket number" type="search" maxLength={200}
              value={searchInput} onChange={changeSearch} />
          </label>
          {([
            ["timeline", "Timeline", aiApplyTimelineOptions],
            ["action", "Action status", aiApplyActionOptions],
            ["source", "Job source", aiApplySourceOptions],
          ] as const).map(([key, label, options]) => <label key={key} htmlFor={`ai-queue-${key}`}>{label}
            <select id={`ai-queue-${key}`} className="input" name={key} value={selectedFilters[key]} aria-label={label} onChange={changeSelect}>
              {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </select>
          </label>)}
          {filterQuery && <div className={styles.filterActions}>
            <Link className={styles.control} href={queueHref(tab, "")} scroll={false}
              onClick={() => clearTimeout(searchTimer.current)}>Clear filters</Link>
          </div>}
        </form>
      </div>
      {isLoading ? <p className={styles.empty} role="status">Loading tickets…</p> :
        tickets.length === 0 ? !error && <p className={styles.empty} role="status">{filterQuery ? "No tickets match these filters." : empty}</p> :
        <div className={styles.scroll}><table className={styles.table} role="table">
          <caption className="sr-only">{viewLabel} tickets</caption>
          <thead role="rowgroup"><tr role="row">
            <th scope="col" role="columnheader">Candidate / ticket</th>
            <th scope="col" role="columnheader">Job</th>
            <th scope="col" role="columnheader">Run status</th>
            <th scope="col" role="columnheader">Worker / last activity</th>
            <th scope="col" role="columnheader"><span className="sr-only">Actions</span></th>
          </tr></thead>
          <tbody role="rowgroup">{tickets.map(ticket => {
            const activity = ticket.ai_apply;
            const runId = activity.requestId || activity.routingEventId;
            const candidateId = ticket.candidates?.id;
            const ticketHref = `/application-queue?applicationId=${encodeURIComponent(ticket.id)}`;
            const detailsHref = runId ? queueHref(tab, filterQuery, page, runId) : ticketHref;
            const applied = isAppliedTicket(ticket);
            const staffActionsAllowed = canShowStaffActions(ticket);
            const staffAction = candidateId && staffActionsAllowed ? aiApplyResolutionLink(activity, candidateId, ticket.id, ticket.jobs?.id) : null;
            const [firstQuestion] = activity.missingQuestions ?? [];
            const hasQuestions = staffActionsAllowed && candidateId && firstQuestion && !activity.submissionStartedAt && !activity.receiptConfirmedAt &&
              !activity.receiptReference && ["needs_human", "failed", "routing_blocked"].includes(activity.status);
            const actionHref = hasQuestions
              ? (activity.missingQuestions.length === 1 ? aiApplyAnswerHref(candidateId, ticket.id, firstQuestion) : detailsHref)
              : activity.status === "receipt_sync_pending" || (runId && staffAction?.href === aiApplyRunHref(runId)) ? detailsHref : staffAction?.href;
            const actionLabel = hasQuestions ? (activity.missingQuestions.length === 1 ? "Answer required question" : `Review ${activity.missingQuestions.length} required questions`)
              : activity.status === "receipt_sync_pending" ? "Update AE stage from receipt" : staffAction?.label;
            const resetUnavailable = aiApplyResetUnavailable(ticket);
            const jobSource = ticket.jobs?.source && aiApplySourceOptions.find(([key]) => key === ticket.jobs?.source)?.[1];
            return <tr key={ticket.id} role="row">
              <td role="cell" data-label="Candidate / ticket">{candidateId && <Link className={styles.name} href={`/candidates/${encodeURIComponent(candidateId)}`}>{ticket.candidates?.name}</Link>}
                <small className={styles.line}><Link className={styles.textLink} href={ticketHref}>{ticket.app_number ? `A#${ticket.app_number}` : "Application ticket"}</Link></small>
              </td>
              <td role="cell" data-label="Job">
                <strong>{ticket.jobs?.title || "Job unavailable"}</strong>
                <small className={styles.line}>{[ticket.jobs?.company, jobSource].filter(Boolean).join(" · ")}</small>
                <EasyApplyBadge check={ticket.jobs?.easy_apply} /><JobPostingLinks job={ticket.jobs} compact />
              </td>
              <td role="cell" data-label="Run status"><RunBadge status={activity.status} reason={activity.reason} applied={applied} />
                {activity.reason && <small className={styles.line}>
                  {applied && activity.status !== "submitted" && <>Earlier AI run · </>}{aiApplyActivityReason(activity)}
                </small>}
                {actionHref && actionLabel && <Link className={`${styles.control} ${styles.nextLink}`} href={actionHref}
                  scroll={actionHref !== detailsHref}>{actionLabel}<ArrowRight aria-hidden="true" /></Link>}
              </td>
              <td role="cell" data-label="Worker / last activity">{activity.workerLabel || activity.workerId || "Unassigned"}
                <small className={styles.line}><RunTime value={activity.lastActivityAt || activity.completedAt || activity.submissionStartedAt || activity.startedAt || activity.createdAt} /></small>
              </td>
              <td role="cell"><div className={styles.rowActions}>
                {runId && <Link className={`${styles.control} ${styles.detailsLink}`} href={detailsHref} scroll={false}>
                  <ListChecks aria-hidden="true" />AI run details</Link>}
                <button type="button" className={styles.control}
                  aria-label={`Reset ${ticket.app_number ? `A#${ticket.app_number}` : "activity"}`}
                  title={resetUnavailable || "Request a fresh worker check using the current approved résumé and answers"}
                  disabled={pendingFilters || resetting !== null || resetUnavailable !== null}
                  onClick={() => void resetActivity(ticket)}>
                  <RotateCcw aria-hidden="true" />{resetting === ticket.id ? "Resetting…" : "Reset"}
                </button>
              </div></td>
            </tr>;
          })}</tbody>
        </table></div>}
      {!isLoading && total > 0 && <div className={styles.footer}>
        <small>{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total} {total === 1 ? "ticket" : "tickets"}</small>
        {pages > 1 && <div className={styles.actions}>
          {page > 1 ? <Link className="btn-outline btn-sm" href={queueHref(tab, filterQuery, page - 1)} scroll={false}>Previous</Link>
            : <button type="button" className="btn-outline btn-sm" disabled>Previous</button>}
          <span>Page {page} of {pages}</span>
          {page < pages ? <Link className="btn-outline btn-sm" href={queueHref(tab, filterQuery, page + 1)} scroll={false}>Next</Link>
            : <button type="button" className="btn-outline btn-sm" disabled>Next</button>}
        </div>}
      </div>}
    </section>}
  </main>;
}
