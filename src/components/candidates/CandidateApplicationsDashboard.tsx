"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import ApplicationStatusChart from "./shared/ApplicationStatusChart";
import ApplicationSourceChart from "./shared/ApplicationSourceChart";
import { CandidateActivity } from "./CandidateActivity";
import ApplicationRecordsTable, { type CandidateApplicationRow } from "./shared/ApplicationRecordsTable";
import styles from "./CandidateApplicationWorkspace.module.css";

export type { CandidateApplicationRow } from "./shared/ApplicationRecordsTable";

interface DashboardData {
  applications: CandidateApplicationRow[];
  total: number;
  page: number;
  pageSize: number;
  statusCounts: Record<string, number>;
  currentStatusCounts?: Record<string, number>;
  sourceCounts: Record<string, number>;
}

const statusGroups = ["All", "Applied", "In Progress", "Interview", "Offer", "Rejected", "Withdrawn"];
const statusIcons: Record<string, string> = {
  Applied: "✅", "In Progress": "⌛", Screening: "📞", Interview: "🎯", Offer: "🏆", Rejected: "❌", Withdrawn: "↩",
};

export default function CandidateApplicationsDashboard({ candidateId, customInterviewOnly = false, refreshToken = 0, onCustomInterviewEdit, onCustomInterviewRemove }: {
  candidateId: string;
  customInterviewOnly?: boolean;
  refreshToken?: number;
  onCustomInterviewEdit?: (application: CandidateApplicationRow) => void;
  onCustomInterviewRemove?: (application: CandidateApplicationRow) => void;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedStatus = searchParams.get("statusGroup");
  const status = requestedStatus === "Screening" ? "Interview" : requestedStatus || "Interview";
  const source = searchParams.get("source") || "";
  const search = searchParams.get("search") || "";
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const sort = searchParams.get("sort") || "applied_at";
  const order = searchParams.get("order") || "desc";
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const candidatePath = "/candidates/" + candidateId;

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ page: String(page), pageSize: "25", search, source, sort, order });
    if (customInterviewOnly) params.set("sourceType", "custom_interview");
    if (status !== "All") params.set("statusGroup", status);
    fetch("/api" + candidatePath + "/applications/dashboard?" + params, { signal: abort.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load application records.");
        return response.json();
      })
      .then((result: DashboardData) => { if (!abort.signal.aborted) setData(result); })
      .catch((cause: Error) => { if (!abort.signal.aborted) setError(cause.message); })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [attempt, candidatePath, customInterviewOnly, order, page, refreshToken, search, sort, source, status]);

  function updateFilters(values: Record<string, string>) {
    const next = new URLSearchParams(searchParams.toString());
    if (!("page" in values)) next.delete("page");
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    router.push(candidatePath + (next.size ? "?" + next.toString() : ""), { scroll: false });
  }

  const sources = Object.entries(data?.sourceCounts ?? {}).sort(([left], [right]) => left.localeCompare(right));
  const statusChart = statusGroups.filter((value) => value !== "All").map((label) => ({ label, count: (data?.currentStatusCounts ?? data?.statusCounts)?.[label] ?? 0 }));
  const returnParams = new URLSearchParams(searchParams.toString());
  if (customInterviewOnly) returnParams.set("tab", "Custom Interview");
  else returnParams.delete("tab");
  const returnFilters = returnParams.toString();
  const totalApplications = sources.reduce((sum, [, count]) => sum + count, 0);

  return (
    <div className={styles.stack}>
        <div className={styles.summaryGrid} role="group" aria-label="Quick application status filters">
          {statusGroups.map((group) => (
            <button key={group} type="button" aria-pressed={status === group}
              title={group === "Interview" ? "Includes Screening Round, Interview Round, Offer, Rejected, and Withdrawn. Correcting a job back to Applied removes it from this count." : undefined}
              className={styles.summaryCard}
              onClick={() => updateFilters({ statusGroup: group === "Interview" ? "" : group })}>
              {statusIcons[group] && <span className={styles.summaryIcon} aria-hidden="true">{statusIcons[group]}</span>}
              <span><span className="stat-label">{group === "All" ? "Total" : group}</span>
                <strong className="stat-value">{data ? (group === "All" ? totalApplications : data.statusCounts[group] ?? 0).toLocaleString() : "—"}</strong></span>
            </button>
          ))}
        </div>
        {data && <div className={styles.chartGrid} aria-label="Application analytics">
          <section className={styles.card}>
            <h2>Status distribution</h2>
            <ApplicationStatusChart data={statusChart} onSliceClick={(label) => updateFilters({ statusGroup: label, source: "" })} activeLabel={status} />
          </section>
          <section className={styles.card}>
            <h2>Source breakdown</h2>
            <ApplicationSourceChart data={sources.map(([label, count]) => ({ label, count }))}
              onBarClick={(label) => updateFilters({ source: label, statusGroup: "All" })} activeSource={source} />
          </section>
        </div>}
        {!customInterviewOnly && <CandidateActivity candidateId={candidateId} />}
        <form className={styles.filterGrid} onSubmit={(event) => {
          event.preventDefault();
          updateFilters({ search: String(new FormData(event.currentTarget).get("search") ?? "").trim() });
        }}>
          <label className={styles.filterField}><span>Search applications</span><span className={styles.searchControl}>
            <input key={search} name="search" defaultValue={search} aria-label="Search applications" placeholder="Company, role or location" />
            <button type="submit">Search</button>
          </span></label>
          <label className={styles.filterField}><span>Status</span><select aria-label="Filter by status" value={status} onChange={(event) => updateFilters({ statusGroup: event.target.value === "Interview" ? "" : event.target.value })}>
            {statusGroups.map((group) => <option key={group} value={group}>{group === "Interview" ? "Interviews" : group === "All" ? "All applications" : group}</option>)}
          </select></label>
          <label className={styles.filterField}><span>Source</span><select aria-label="Filter by source" value={source} onChange={(event) => updateFilters({ source: event.target.value })}>
            <option value="">All sources</option>
            {sources.map(([label]) => <option key={label} value={label}>{label.replace(/_/g, " ")}</option>)}
          </select></label>
          <label className={styles.filterField}><span>Sort by</span><select aria-label="Sort applications" value={sort + ":" + order} onChange={(event) => {
            const [nextSort, nextOrder] = event.target.value.split(":");
            updateFilters({ sort: nextSort, order: nextOrder });
          }}>
            <option value="applied_at:desc">Newest applied</option><option value="applied_at:asc">Oldest applied</option>
            <option value="company_name:asc">Company A–Z</option><option value="job_title:asc">Role A–Z</option>
            <option value="status:asc">By status</option><option value="fit_score:desc">Highest fit</option>
          </select></label>
          {search && <button className={styles.clearFilter} type="button" onClick={() => updateFilters({ search: "" })}>Clear search</button>}
        </form>
      <section className={styles.card + " " + styles.stack} aria-busy={loading}>
        <div className={styles.recordsHeading}>
          <h2>{customInterviewOnly ? "Custom Interview Records" : "Application Records"}</h2>
          <span className={styles.statusBadge}>{loading ? "Loading…" : error ? "Unavailable" : (data?.total ?? 0).toLocaleString()}</span>
        </div>
        {error && <div role="alert" className={styles.toolbar}><p className={styles.error}>{error}</p><button onClick={() => setAttempt((count) => count + 1)}>Retry</button></div>}
        {!error && !loading && data && (
          <>
            {!data.applications.length && <p className={styles.muted}>{status === "Interview" ? "No interview applications match these filters." : "No applications match these filters."}</p>}
            <ApplicationRecordsTable applications={data.applications} candidateId={candidateId}
              customInterviewOnly={customInterviewOnly} returnFilters={returnFilters}
              onCustomInterviewEdit={onCustomInterviewEdit} onCustomInterviewRemove={onCustomInterviewRemove}
              total={data.total} page={page} pageSize={data.pageSize} sort={sort} order={order}
              onSort={(column) => updateFilters({ sort: column, order: sort === column && order === "asc" ? "desc" : "asc" })}
              onPageChange={(nextPage) => updateFilters({ page: String(nextPage) })} />
          </>
        )}
      </section>
    </div>
  );
}
