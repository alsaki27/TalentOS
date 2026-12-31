"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CATEGORY_LABELS, isCallCategory, isOutreach } from "@/lib/calls/categories";
import { CallMatchControls, CATEGORY_EFFECT } from "./CallMatchControls";
import { Pager } from "./Pager";
import { emailStatus, formatCallDate, formatLength, processingStatus, type CallSummary } from "./shared";

interface Props { candidateId?: string; allowQueue?: boolean }
interface Data { calls: CallSummary[]; isAdmin: boolean; total: number; pageSize: number; unmatchedTotal?: number }

export function CallList({ candidateId, allowQueue }: Props) {
  // Null until the first answer: an admin with calls waiting starts on those.
  const [queue, setQueue] = useState<boolean | null>(allowQueue ? null : false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const params = new URLSearchParams({ page: String(page) });
    if (candidateId) params.set("candidateId", candidateId);
    if (queue) params.set("queue", "unmatched");
    const res = await fetch(`/api/calls?${params}`, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) { setError("Could not load calls."); return; }
    const next: Data = await res.json();
    setError("");
    if (queue === null) {
      setQueue(Boolean(next.isAdmin && next.unmatchedTotal));
      if (next.isAdmin && next.unmatchedTotal) return;
    }
    // Sorting the last call on a page leaves it empty.
    if (next.calls.length === 0 && page > 1) { setPage(page - 1); return; }
    setData(next);
  }, [page, queue, candidateId]);

  useEffect(() => { load(); }, [load]);

  if (error) {
    return <div className="alert alert-error"><span>{error}</span><button type="button" className="btn btn-compact" onClick={load}>Try again</button></div>;
  }
  if (!data) return <div className="empty">Loading calls...</div>;

  const admin = data.isAdmin;
  const empty = candidateId ? "No calls with this candidate that you can open."
    : admin ? (queue ? "Every call is sorted." : "No calls have been uploaded yet.")
      : "No calls to open yet. Calls with your candidates appear here once an admin has matched them.";

  return (
    <>
      {admin && allowQueue && (
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          {([[true, `Needs matching (${data.unmatchedTotal ?? 0})`], [false, "All calls"]] as const).map(([value, label]) => (
            <button key={String(value)} type="button" className={`btn btn-compact${queue === value ? " btn-primary" : ""}`}
              aria-pressed={queue === value} onClick={() => { setQueue(value); setPage(1); }}>{label}</button>
          ))}
        </div>
      )}
      {admin && queue && data.calls.length > 0 && (
        <p className="muted" style={{ margin: "0 0 12px" }}>Match each call to a candidate, or choose a category. Matching opens the call to that candidate&apos;s account managers and AEs and to all managers, and emails the transcript and minutes to am@skarion.com. {CATEGORY_EFFECT}</p>
      )}
      {data.calls.length === 0 ? <div className="empty">{empty}</div> : (
        <div className="table-shell">
          <table className="table">
            <thead>
              <tr><th>Call</th><th>When</th><th>Length</th><th>Candidate</th>{admin && !queue && <th>Email</th>}</tr>
            </thead>
            <tbody>
              {data.calls.map((call) => {
                const status = processingStatus(call.processingState, call.processingError);
                const email = emailStatus(call.emailState);
                return (
                  <Fragment key={call.id}>
                    <tr>
                      <td>
                        <Link className="row-link" href={`/calls/${call.id}`}>{call.title}</Link>
                        {status && <span className={`badge ${status.tone}`} style={{ marginLeft: 8 }}>{status.label}</span>}
                      </td>
                      <td>{formatCallDate(call.startedAt)}</td>
                      <td>{formatLength(call.durationMs)}</td>
                      <td>
                        {call.candidateId
                          ? <Link href={`/candidates/${call.candidateId}?tab=Calls`}>{call.candidateName}</Link>
                          : <span className="muted">
                            {isCallCategory(call.category) ? CATEGORY_LABELS[call.category] : call.kind === "internal" ? "Internal" : "Not matched"}
                          </span>}
                      </td>
                      {admin && !queue && (
                        <td>{call.candidateId || isOutreach(call.category) ? <span className={`badge ${email.tone}`}>{email.label}</span> : <span className="muted">None</span>}</td>
                      )}
                    </tr>
                    {admin && queue && (
                      <tr>
                        <td colSpan={4}>
                          <CallMatchControls callId={call.id} kind={call.kind} matchState={call.matchState} candidateName={call.candidateName}
                            proposedCandidateId={call.proposedCandidateId} proposedCandidateName={call.proposedCandidateName}
                            matchReason={call.matchReason} category={call.category} proposedCategory={call.proposedCategory} inQueue onChanged={load} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={page} pages={Math.ceil(data.total / data.pageSize)} onPage={setPage} />
    </>
  );
}
