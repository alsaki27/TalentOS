"use client";

import { ArrowRight, ListChecks, RefreshCw, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { EasyApplyBadge } from "@/components/EasyApplyBadge";
import { JobPlatformBadge } from "@/components/JobPlatformBadge";
import { HandoffSummary, canShowStaffActions, isAppliedTicket, LinkedRunDialog, RunBadge, RunTime } from "./AiApplyActivity";
import { pushQueueUrl, QueueLink, replaceQueueUrl } from "./QueueLink";
import { watchAiApplyQueue, notifyAiApplyQueue } from "@/lib/aiApplyQueueRefresh";
import { aiApplyBlockerOptions, aiApplyMethodOptions } from "@/lib/aiApplyQueueFilters";
import { SUBMISSION_UUID } from "@/lib/submissionRecords";
import { aiApplyTicketHref } from "@/lib/aiApplyQueueDisplay";
import { aiApplyActivityReason, aiApplyReason, aiApplyResetUnavailable, aiApplyRowAction, type AiApplyActivity, type AiApplyQueueTicket } from "@/lib/aiApplyQueueDisplay";
import type { AeRowDetails } from "@/lib/museQueue";
import { handoffActionOptions, isHandoffAction, aiApplyActionOptions, aiApplyDestinationPlatformOptions, aiApplyPlatformOptions, aiApplyRouteStatusOptions, aiApplySourceOptions, aiApplyTimelineOptions, maximumAiApplySearchLength, validActivityDate, parseAiApplyQueueFilters, parseAiApplyTicketList, invalidAiApplyQueueFilters } from "@/lib/aiApplyQueueFilters";
import styles from "./queue.module.css";
import { Workers } from "./Workers";
import { QueueSwitcher } from "./QueueSwitcher";

// The ticket list shared by the AI Apply Queue and the AE Queue. Each page passes its address,
// its tabs and, for the AE Queue, what it adds to a row.
const pageSize = 25;
const filterFields = ["candidateId", "search", "worker", "blocker", "method", "activityDate", "timeline", "action", "source", "platform", "routeStatus", "destinationPlatform", "stuck"] as const;

export interface TicketQueueView {
  tab: string;
  view: string;
  count: "open" | "inProgress" | "needsAttention" | "applied" | "stuck";
  label: string;
  empty: string;
}

export interface TicketQueueConfig {
  base: "/ai-apply-queue" | "/ai-apply-queue/ae";
  title: string;
  /** Start of the browser storage key that remembers the activity date. */
  storagePrefix: string;
  /** Open first, and one with count "applied". */
  views: readonly TicketQueueView[];
  /** What a link to one ticket searches, so it shows even after it is applied. */
  linkedView: string;
}

/** AE rows carry the AE Queue's details, and may have no worker run at all. */
export type QueueTicket = Omit<AiApplyQueueTicket, "ai_apply"> & {
  ai_apply: AiApplyActivity | null;
  ae?: AeRowDetails;
  approved_resume_export_id?: string | null;
  proof_url?: string | null;
};

export interface TicketQueueExtension {
  summary?: ReactNode;
  filters?: readonly (readonly ["stuck", string, readonly (readonly [string, string])[]])[];
  toolbar?: (state: { view: string; filterQuery: string; disabled: boolean }) => ReactNode;
  reasonColumn?: { heading: string; cell: (ticket: QueueTicket) => ReactNode };
  stageColumn?: { heading: string; cell: (ticket: QueueTicket) => ReactNode };
  statusHeading?: string;
  jobExtra?: (ticket: QueueTicket) => ReactNode;
  rowActions?: (ticket: QueueTicket) => ReactNode;
}

const resetBlockedMessages = {
  permission_denied: "Your role does not have permission to reset tickets.",
  pilot_not_configured: "Reset is unavailable because no AI Apply enrollment is configured for this environment.",
};

interface QueueSnapshot {
  requestKey: string;
  filterQuery: string;
  label: string;
  page: number;
  tickets: QueueTicket[];
  total: number;
  counts: Partial<Record<TicketQueueView["count"], number>> | null;
  enabled: boolean;
  easyApplyTagsEnabled: boolean;
  applicationRoutesEnabled: boolean;
  handoffViewEnabled: boolean;
  resetBlocked: keyof typeof resetBlockedMessages | null;
  updatedAt: string;
}

export function ticketQueueHref(base: string, tab: string, filters: string, page = 1, runId?: string) {
  const params = new URLSearchParams(filters);
  params.set("tab", tab);
  if (page > 1) params.set("page", String(page));
  if (runId) params.set("run", runId);
  return `${base}?${params}`;
}

function serializeFilters(values: ReturnType<typeof parseAiApplyQueueFilters>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value && key !== "activityZone") query.set(key, value);
  }
  return query.toString();
}

function readFilters(form: HTMLFormElement) {
  const input = new FormData(form);
  return parseAiApplyQueueFilters(new URLSearchParams(filterFields.map(key => [key, String(input.get(key) ?? "")])));
}

export function SavedTickets({ config, extension }: { config: TicketQueueConfig; extension?: TicketQueueExtension }) {
  const [storageKey, setStorageKey] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    let active = true;
    async function restore() {
      let key = "";
      try {
        const response = await fetch("/api/session", { cache: "no-store", signal: controller.signal });
        const id = response.ok && (await response.json()).user?.id;
        if (!active || typeof id !== "string" || !id) return;
        key = config.storagePrefix + id;
        const query = new URLSearchParams(window.location.search);
        if (["activityDate", "timeline", "applicationId", "run"].some(name => query.has(name)) ||
            parseAiApplyTicketList((query.get("search") ?? "").trim()).length) return;
        const saved = localStorage.getItem(key);
        if (saved && validActivityDate(saved)) {
          query.set("activityDate", saved);
          query.delete("page");
          replaceQueueUrl(config.base + "?" + query);
        }
      } catch {
        // The URL still preserves a selection across refreshes without storage.
      } finally {
        clearTimeout(timeout);
        if (active) setStorageKey(key);
      }
    }
    void restore();
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [config]);
  return storageKey === null ? <p className={styles.empty} role="status">Loading {config.title}…</p>
    : <Tickets storageKey={storageKey} config={config} extension={extension} />;
}

function Tickets({ storageKey, config, extension }: { storageKey: string; config: TicketQueueConfig; extension?: TicketQueueExtension }) {
  const { base, views, linkedView } = config;
  const queueHref = (tab: string, filters: string, page = 1, runId?: string) => ticketQueueHref(base, tab, filters, page, runId);
  // Shared helpers name the AI Apply Queue. Keep their links on this page.
  const here = (href: string) => href.startsWith("/ai-apply-queue?") ? base + href.slice("/ai-apply-queue".length) : href;
  const params = useSearchParams();
  const pageParam = params.get("page");
  const page = pageParam && /^[1-9]\d{0,5}$/.test(pageParam) ? Number(pageParam) : 1;
  const filters = parseAiApplyQueueFilters(new URLSearchParams(params.toString()));
  const invalidFilters = invalidAiApplyQueueFilters(new URLSearchParams(params.toString()));
  const ticketCount = parseAiApplyTicketList(filters.search).length;
  if (filters.activityDate) filters.timeline = "";
  if (params.get("tab") === "easy-apply") filters.method = "native";
  const requestedView = views.find(item => item.tab === params.get("tab")) ?? views[0];
  // Choosing the Applied by AI status is a request to see applied tickets.
  const activeView = requestedView === views[0] && filters.action === "submitted"
    ? views.find(item => item.count === "applied")! : requestedView;
  const { tab, label: viewLabel, empty } = activeView;
  const requestedApplicationId = params.get("applicationId") ?? "";
  const applicationId = SUBMISSION_UUID.test(requestedApplicationId) ? requestedApplicationId.toLowerCase() : "";
  // A direct link names its ticket, so show it even after it is applied.
  const view = applicationId && activeView === views[0] ? linkedView : activeView.view;
  const queryFilters = new URLSearchParams(serializeFilters(filters));
  if (applicationId) queryFilters.set("applicationId", applicationId);
  const filterQuery = queryFilters.toString();
  const requestScope = new URLSearchParams(filterQuery);
  if (filters.activityDate) requestScope.set("activityZone", Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  requestScope.set("view", view);
  const scopeQuery = requestScope.toString();
  const [version, setVersion] = useState(0);
  const [interactive, setInteractive] = useState(false);
  const requestKey = `${scopeQuery}&page=${page}&invalid=${invalidFilters}#${version}`;
  const [snapshot, setSnapshot] = useState<QueueSnapshot | null>(null);
  const [failure, setFailure] = useState<{ requestKey: string; message: string } | null>(null);
  const [candidateVersion, setCandidateVersion] = useState(0);
  const [candidates, setCandidates] = useState<{ id: string; name: string }[]>([]);
  const [candidateError, setCandidateError] = useState(false);
  const [selectedFilters, setSelectedFilters] = useState(filters);
  const [searchInput, setSearchInput] = useState(filters.search);
  const [workerInput, setWorkerInput] = useState(filters.worker);
  const [showMoreFilters, setShowMoreFilters] = useState<boolean | null>(null);
  const [resetting, setResetting] = useState<string | null>(null);
  const [resetMessage, setResetMessage] = useState("");
  const [resetReasons, setResetReasons] = useState<[string, number][]>([]);
  const [resetError, setResetError] = useState<{ message: string; ticketHref?: string } | null>(null);
  const resetBusy = useRef(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout>>();
  const sameScope = snapshot?.requestKey.split("#")[0] === requestKey.split("#")[0];
  const tickets = sameScope ? snapshot?.tickets ?? [] : [];
  const total = sameScope ? snapshot?.total ?? 0 : 0;
  // Tab totals depend on the filters, not on the open tab, so keep them while switching.
  const counts = snapshot && snapshot.filterQuery === filterQuery ? snapshot.counts : null;
  const displayedPage = snapshot?.page ?? page;
  const enabled = snapshot?.enabled;
  const error = failure?.requestKey === requestKey ? failure.message : "";
  const hasCurrentData = snapshot?.requestKey === requestKey;
  const isLoading = !hasCurrentData && !error;
  const pendingFilters = serializeFilters({ ...selectedFilters, search: searchInput.trim(), worker: workerInput.trim() }) !== serializeFilters(filters);
  const resetBlocked = snapshot?.resetBlocked ? resetBlockedMessages[snapshot.resetBlocked] : null;
  const actionsUnavailable = invalidFilters || !hasCurrentData || !!error || !!resetBlocked || pendingFilters || resetting !== null;
  const handoffSelected = isHandoffAction(filters.action);
  const running = activeView.count === "inProgress";
  const appliedTab = activeView.count === "applied";
  const resetAllUnavailable = handoffSelected || !!requestedApplicationId || running || appliedTab || enabled !== true || actionsUnavailable || total === 0;

  useEffect(() => {
    const committed = parseAiApplyQueueFilters(new URLSearchParams(filterQuery));
    setInteractive(true);
    setSearchInput(committed.search);
    setWorkerInput(committed.worker);
    setSelectedFilters(committed);
    return () => clearTimeout(searchTimer.current);
  }, [tab, filterQuery]);

  function rememberDate(date: string) {
    if (!storageKey) return;
    try {
      if (date) localStorage.setItem(storageKey, date);
      else localStorage.removeItem(storageKey);
    } catch { /* Storage can be disabled in private browsing. */ }
  }

  function applyFilters(form: HTMLFormElement, changed?: string) {
    clearTimeout(searchTimer.current);
    const input = readFilters(form);
    if (changed === "timeline") input.activityDate = "";
    if (changed === "activityDate" && input.activityDate) input.timeline = "";
    if (changed === "activityDate" || changed === "timeline") rememberDate(input.activityDate);
    setSelectedFilters(input);
    const next = new URLSearchParams(serializeFilters(input));
    if (applicationId) next.set("applicationId", applicationId);
    const nextQuery = next.toString();
    if (nextQuery !== filterQuery) pushQueueUrl(queueHref(tab, nextQuery));
  }

  function changeSelect(event: ChangeEvent<HTMLSelectElement | HTMLInputElement>) {
    if (event.currentTarget.form) applyFilters(event.currentTarget.form, event.currentTarget.name);
  }

  function changeSearch(event: ChangeEvent<HTMLInputElement>) {
    const { form, value } = event.currentTarget;
    if (event.currentTarget.name === "worker") setWorkerInput(value);
    else setSearchInput(value);
    clearTimeout(searchTimer.current);
    if (form) searchTimer.current = setTimeout(() => applyFilters(form), 300);
  }

  function discardUncommittedSearch() {
    clearTimeout(searchTimer.current);
    setSearchInput(filters.search);
    setWorkerInput(filters.worker);
  }

  async function resetActivity(ticket: QueueTicket & { ai_apply: AiApplyActivity }) {
    if (resetBusy.current || actionsUnavailable || aiApplyResetUnavailable(ticket)) return;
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
        const reason = result.error || (result.reason && aiApplyReason(result.reason)) || "Review the ticket’s current activity.";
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
      (ticketCount ? `Only the ${ticketCount} listed ticket numbers are in scope. ` : "") +
      (filters.action === "prepared" ? "This will restart eligible drafts at Review. " : "Drafts awaiting manual Review will stay at Review. ") +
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
        // Reset All never touches applied tickets, so Open uses the history scope.
        if (view === "ai_apply_open") params.set("view", "ai_apply_history");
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
    const stop = watchAiApplyQueue(async () => {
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
    }, 60000);
    return () => { stop(); controller.abort(); };
  }, [candidateVersion]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams(scopeQuery);
    if (invalidFilters) {
      setFailure({requestKey, message:"Check the queue filters. Use up to 100 ticket numbers like A#41011, A#41012 or up to 200 characters of text."});
      return;
    }
    params.set("page", String(page));
    params.set("pageSize", String(pageSize));
    if (applicationId) params.set("applicationId", applicationId);
    async function refresh() {
      try {
        const response = await fetch(`/api/application-queue?${params}`, { signal: controller.signal, cache: "no-store" });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Could not load the AI queue.");
        if (controller.signal.aborted) return;
        const aiApplyEnabled = body.aiApplyEnabled === true;
        const easyApplyTagsEnabled = body.easyApplyTagsEnabled === true;
        const lastPage = Math.max(1, Math.ceil(body.total / pageSize));
        if (aiApplyEnabled && page > lastPage) {
          const run = new URLSearchParams(window.location.search).get("run");
          replaceQueueUrl(ticketQueueHref(base, tab, filterQuery, lastPage, run ?? undefined));
          return;
        }
        setFailure(null);
        setSnapshot({ requestKey, filterQuery, label: viewLabel, page, enabled: aiApplyEnabled, easyApplyTagsEnabled,
          handoffViewEnabled: body.handoffViewEnabled === true,
          applicationRoutesEnabled: body.applicationRoutesEnabled === true,
          resetBlocked: body.aiApplyResetBlockedReason ?? null,
          tickets: aiApplyEnabled ? body.items : [], total: aiApplyEnabled ? body.total : 0,
          counts: aiApplyEnabled ? body.aiApplyCounts ?? null : null, updatedAt: new Date().toISOString() });
      } catch (cause) {
        if (!controller.signal.aborted) setFailure({ requestKey, message: cause instanceof Error ? cause.message : "Could not load the AI queue." });
      }
    }
    const stop = watchAiApplyQueue(refresh, running ? 3000 : 5000);
    return () => { controller.abort(); stop(); };
  }, [base, view, running, viewLabel, tab, scopeQuery, filterQuery, page, requestKey, applicationId, invalidFilters]);

  const openQuery = new URLSearchParams(filterQuery);
  if (filters.action === "submitted") openQuery.delete("action");
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const advancedFilters = [
    ["timeline", "Timeline", aiApplyTimelineOptions],
    ["blocker", "Issue", aiApplyBlockerOptions],
    ...(snapshot?.easyApplyTagsEnabled || filters.method ? [["method", "Application method", aiApplyMethodOptions]] as const : []),
    ["source", "Job source", aiApplySourceOptions],
    ...(snapshot?.applicationRoutesEnabled || filters.routeStatus || filters.destinationPlatform ? [["routeStatus", "Application route", aiApplyRouteStatusOptions],
      ["destinationPlatform", "Destination portal", aiApplyDestinationPlatformOptions]] as const : []),
    ...(extension?.filters ?? []),
  ] as const;
  const selectedAdvanced = advancedFilters.filter(([key]) => filters[key]).length + Number(!!filters.worker) + Number(!!filters.activityDate);
  const moreFiltersOpen = showMoreFilters ?? selectedAdvanced > 0;
  const runStatusOptions = snapshot?.handoffViewEnabled || handoffSelected
    ? [...aiApplyActionOptions, ...handoffActionOptions] : aiApplyActionOptions;
  const renderFilter = ([key, label, options]: typeof advancedFilters[number] |
    readonly ["action", string, typeof runStatusOptions] | readonly ["platform", string, typeof aiApplyPlatformOptions]) =>
    <label key={key} htmlFor={`ai-queue-${key}`}>{label}
      <select id={`ai-queue-${key}`} className="input" name={key} disabled={!interactive} value={selectedFilters[key] ?? ""} onChange={changeSelect}>
        {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </label>;
  return <main className={`app-queue-page ${styles.page}`}>
    <header className={styles.header}>
      <div><h1 id="ai-apply-heading" tabIndex={-1}>{config.title}</h1>
        {snapshot && <small className={styles.updated}>{isLoading ? <span role="status">Updating tickets…</span> : <>Last updated <RunTime value={snapshot.updatedAt} /></>}</small>}</div>
      <QueueSwitcher current={base} />
      <button type="button" className={styles.control} disabled={isLoading || resetting !== null} onClick={() => {
        if (candidateError) setCandidateVersion(n => n + 1);
        setVersion(n => n + 1);
      }}>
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
    <LinkedRunDialog onReconciled={() => { notifyAiApplyQueue(); setVersion(n => n + 1); }} />
    {extension?.summary}
    {enabled !== false && <section aria-label="Application activity" className={styles.panel} aria-busy={isLoading}>
      <div className={styles.toolbar}>
        <div className={styles.viewBar}>
          <nav className={styles.tabs} aria-label={`${config.title} views`}>
            {views.map(item =>
              <QueueLink key={item.tab} href={queueHref(item.tab, item === views[0] ? openQuery.toString() : filterQuery)} onClick={discardUncommittedSearch}
                aria-current={tab === item.tab ? "page" : undefined}>{item.label}{counts && <>{" "}<span className={styles.count}>{(counts[item.count] ?? 0).toLocaleString()}</span></>}</QueueLink>)}
            <QueueLink href={`${base}?tab=workers&${filterQuery}`} onClick={discardUncommittedSearch}>Workers</QueueLink>
          </nav>
          <Link className={styles.textLink} href="/ae-assist">AE assist desk</Link>
          <button type="button" className={styles.control} disabled={resetAllUnavailable}
            title={resetBlocked ?? (handoffSelected ? "Handoff filters are for individual review only" : running ? "Wait for runs to stop before resetting them" : appliedTab ? "Applied tickets cannot be reset" : `Reset matching eligible tickets across all pages of ${viewLabel}`)}
            onClick={() => void resetAllActivity()}><RotateCcw aria-hidden="true" />{resetting === "all" ? "Resetting…" : "Reset all"}</button>
          {extension?.toolbar?.({ view, filterQuery: scopeQuery, disabled: actionsUnavailable })}
        </div>
        {resetBlocked && <small className={styles.updated}>{resetBlocked}</small>}
        <form className={styles.filterForm} aria-label="Filter application activity"
          onSubmit={event => {
            event.preventDefault();
            applyFilters(event.currentTarget);
          }}>
          <label className={styles.candidateFilter} htmlFor="ai-queue-candidate">Candidate
            <select id="ai-queue-candidate" className="input" name="candidateId" disabled={!interactive} value={selectedFilters.candidateId}
              aria-label="Candidate" aria-describedby={candidateError ? "ai-queue-candidate-error" : undefined} onChange={changeSelect}>
              <option value="">All candidates</option>
              {selectedFilters.candidateId && !candidates.some(candidate => candidate.id === selectedFilters.candidateId) &&
                <option key={selectedFilters.candidateId} value={selectedFilters.candidateId}>Selected candidate</option>}
              {candidates.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
            </select>
            {candidateError && <small id="ai-queue-candidate-error">Names could not load. Use Refresh to try again.</small>}
          </label>
          <label className={styles.searchFilter} htmlFor="ai-queue-search">Search
            <input id="ai-queue-search" className="input" name="search" placeholder="Company, job or A# ticket" type="search" maxLength={maximumAiApplySearchLength}
              value={searchInput} onChange={changeSearch} disabled={!interactive} />
            {ticketCount > 0 && <small>{ticketCount} distinct ticket numbers</small>}
          </label>
          {renderFilter(["action", "Run status", runStatusOptions])}
          {renderFilter(["platform", "Portal", aiApplyPlatformOptions])}
          <div className={styles.filterActions}>
            <button type="button" className={styles.control} aria-expanded={moreFiltersOpen} aria-controls="ai-queue-more-filters"
              onClick={() => setShowMoreFilters(!moreFiltersOpen)}>More filters{selectedAdvanced > 0 ? ` (${selectedAdvanced})` : ""}</button>
            {(filterQuery || invalidFilters) && <QueueLink className={styles.control} href={queueHref(tab, "")}
              onClick={() => { discardUncommittedSearch(); rememberDate(""); }}>Clear filters</QueueLink>}
          </div>
          <div id="ai-queue-more-filters" className={styles.advancedFilters} hidden={!moreFiltersOpen}>
          <label htmlFor="ai-queue-worker">Worker PC
            <input id="ai-queue-worker" className="input" name="worker" placeholder="PC name" type="search" maxLength={120}
              value={workerInput} onChange={changeSearch} disabled={!interactive} />
          </label>
          <label htmlFor="ai-queue-date">Activity date
            <input id="ai-queue-date" className="input" name="activityDate" type="date" min="1000-01-01" max="9999-12-31"
              title="Last activity in your local time" disabled={!interactive} value={selectedFilters.activityDate} onChange={changeSelect} />
          </label>
          {advancedFilters.map(renderFilter)}
          </div>
          {applicationId && <small>Showing one linked application</small>}
        </form>
      </div>
      {!snapshot && isLoading && <p className={styles.empty} role="status">Loading tickets…</p>}
      {snapshot && tickets.length === 0 && hasCurrentData && !error &&
        <p className={styles.empty} role="status">{handoffSelected && !snapshot.handoffViewEnabled
          ? "This handoff filter is unavailable. Clear filters to see other activity."
          : view === views[0].view && counts?.applied
            ? <>No open tickets. <QueueLink className={styles.textLink} href={queueHref("applied", filterQuery)}>
              Show {counts.applied.toLocaleString()} applied</QueueLink></>
            : filterQuery ? "No tickets match these filters." : empty}</p>}
      {tickets.length > 0 &&
        <div className={styles.scroll}><table className={extension ? `${styles.table} ${styles.extendedTable}` : styles.table} role="table">
          <caption className="sr-only">{snapshot?.label} tickets</caption>
          <thead role="rowgroup"><tr role="row">
            <th scope="col" role="columnheader">Candidate / ticket</th>
            <th scope="col" role="columnheader">Job</th>
            {extension?.reasonColumn && <th scope="col" role="columnheader">{extension.reasonColumn.heading}</th>}
            {extension?.stageColumn && <th scope="col" role="columnheader">{extension.stageColumn.heading}</th>}
            <th scope="col" role="columnheader">{extension?.statusHeading ?? "Run status"}</th>
            <th scope="col" role="columnheader" aria-sort="descending" title="Newest activity first">Worker / last activity <span aria-hidden="true">↓</span></th>
            <th scope="col" role="columnheader"><span className="sr-only">Actions</span></th>
          </tr></thead>
          <tbody role="rowgroup">{tickets.map(ticket => {
            const activity = ticket.ai_apply;
            const runId = activity?.requestId || activity?.routingEventId;
            const candidateId = ticket.candidates?.id;
            const applied = isAppliedTicket(ticket);
            const ticketHref = here(aiApplyTicketHref(ticket.id, activity?.status ?? "", applied));
            const detailsHref = runId ? queueHref(tab, filterQuery, page, runId) : ticketHref;
            const staffActionsAllowed = canShowStaffActions(ticket);
            const action = activity && candidateId && (staffActionsAllowed || activity.status === "receipt_sync_pending")
              ? aiApplyRowAction(activity, candidateId, ticket.id, detailsHref, ticket.jobs?.id) : null;
            const tried = activity ? { ...ticket, ai_apply: activity } : null;
            const resetUnavailable = tried ? aiApplyResetUnavailable(tried) : "No worker has run on this ticket yet.";
            const jobSource = ticket.jobs?.source && aiApplySourceOptions.find(([key]) => key === ticket.jobs?.source)?.[1];
            return <tr key={ticket.id} role="row">
              <td role="cell" data-label="Candidate / ticket">{candidateId && <Link className={styles.name} href={`/candidates/${encodeURIComponent(candidateId)}`}>{ticket.candidates?.name}</Link>}
                <small className={styles.line}><QueueLink className={styles.textLink} href={ticketHref}>{ticket.app_number ? `A#${ticket.app_number}` : "Application ticket"}</QueueLink></small>
              </td>
              <td role="cell" data-label="Job">
                <strong>{ticket.jobs?.title || "Job unavailable"}</strong>
                <small className={styles.line}>{[ticket.jobs?.company, jobSource].filter(Boolean).join(" · ")}</small>
                <small className={styles.line}><JobPlatformBadge job={ticket.jobs} compact /></small>
                <EasyApplyBadge check={ticket.jobs?.easy_apply} />
                {extension?.jobExtra?.(ticket)}
              </td>
              {extension?.reasonColumn && <td role="cell" data-label={extension.reasonColumn.heading}>{extension.reasonColumn.cell(ticket)}</td>}
              {extension?.stageColumn && <td role="cell" data-label={extension.stageColumn.heading}>{extension.stageColumn.cell(ticket)}</td>}
              <td role="cell" data-label={extension?.statusHeading ?? "Run status"}>{!activity ? <span className="badge badge-info">Not tried by worker</span> : <><RunBadge status={activity.status} reason={activity.reason} pending={activity.pendingQuestions} applied={applied} answerPriority={activity.answerPriority} />
                {activity.answerPriority && activity.status === "queued" && !applied &&
                  <small className={styles.line}>The worker will resume this ticket automatically when its profile is free.</small>}
                {!applied && <HandoffSummary activity={activity} compact />}
                {activity.reason && <small className={styles.line}>
                  {applied && activity.status !== "submitted" && <>Earlier AI run · </>}{aiApplyActivityReason(activity)}
                </small>}
                {action && <QueueLink key={action.href} className={`${styles.control} ${styles.nextLink}`} href={here(action.href)}>
                  {action.label}<ArrowRight aria-hidden="true" /></QueueLink>}
              </>}</td>
              <td role="cell" data-label="Worker / last activity">{!activity ? <>Unassigned
                <small className={styles.line}>Here since <RunTime value={ticket.ae?.stageChangedAt} /></small></> : <>{activity.workerLabel || activity.workerId || "Unassigned"}
                <small className={styles.line}><RunTime value={activity.lastActivityAt || activity.completedAt || activity.submissionStartedAt || activity.startedAt || activity.createdAt} /></small>
                {activity.workerLastSeenAt && ["queued", "scheduled", "leased", "submitting", "checking_answers", "prepared"].includes(activity.status) &&
                  <small className={styles.line}>PC last seen <RunTime value={activity.workerLastSeenAt} /></small>}
                {activity.status === "scheduled" && activity.nextPickupAt &&
                  <small className={styles.line}>Next pickup <RunTime value={activity.nextPickupAt} /></small>}
              </>}</td>
              <td role="cell"><div className={styles.rowActions}>
                {runId && <QueueLink key={runId} id={`ai-queue-run-link-${runId}`} className={`${styles.control} ${styles.detailsLink}`} href={detailsHref}>
                  <ListChecks aria-hidden="true" />AI run details</QueueLink>}
                <button type="button" className={styles.control}
                  aria-label={`Reset ${ticket.app_number ? `A#${ticket.app_number}` : "activity"}`}
                  title={resetBlocked ?? resetUnavailable ?? "Request a fresh worker check using the current approved résumé and answers"}
                  disabled={actionsUnavailable || resetUnavailable !== null}
                  onClick={() => { if (tried) void resetActivity(tried); }}>
                  <RotateCcw aria-hidden="true" />{resetting === ticket.id ? "Resetting…" : "Reset"}
                </button>
                {extension?.rowActions?.(ticket)}
              </div></td>
            </tr>;
          })}</tbody>
        </table></div>}
      {total > 0 && <div className={styles.footer}>
        <small>{(displayedPage - 1) * pageSize + 1}–{Math.min(displayedPage * pageSize, total)} of {total} {total === 1 ? "ticket" : "tickets"}</small>
        {pages > 1 && <div className={styles.actions}>
          {hasCurrentData && page > 1 ? <QueueLink className="btn-outline btn-sm" href={queueHref(tab, filterQuery, page - 1)} onClick={discardUncommittedSearch}>Previous</QueueLink>
            : <button type="button" className="btn-outline btn-sm" disabled>Previous</button>}
          <span>Page {displayedPage} of {pages}</span>
          {hasCurrentData && page < pages ? <QueueLink className="btn-outline btn-sm" href={queueHref(tab, filterQuery, page + 1)} onClick={discardUncommittedSearch}>Next</QueueLink>
            : <button type="button" className="btn-outline btn-sm" disabled>Next</button>}
        </div>}
      </div>}
    </section>}
  </main>;
}
