"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CallMatchControls } from "./CallMatchControls";
import { formatCallDate, formatOffset, type CallSummary } from "./shared";

interface Props { candidateId?: string; allowQueue?: boolean }

export function CallList({ candidateId, allowQueue }: Props) {
  const [queue, setQueue] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ calls: CallSummary[]; isAdmin: boolean; total: number; pageSize: number } | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const params = new URLSearchParams({ page: String(page) });
    if (candidateId) params.set("candidateId", candidateId);
    if (queue) params.set("queue", "unmatched");
    const res = await fetch(`/api/calls?${params}`, { cache: "no-store" });
    if (!res.ok) { setError("Could not load calls."); return; }
    setError("");
    setData(await res.json());
  }, [page, queue, candidateId]);

  useEffect(() => { load(); }, [load]);

  if (error) return <div className="alert alert-error">{error}</div>;
  if (!data) return <div className="empty">Loading calls...</div>;

  const admin = data.isAdmin;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));

  return (
    <>
      {admin && allowQueue && (
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          {([[false, "All calls"], [true, "Needs matching"]] as const).map(([value, label]) => (
            <button key={label} type="button" className={`btn btn-compact${queue === value ? " btn-primary" : ""}`}
              aria-pressed={queue === value} onClick={() => { setQueue(value); setPage(1); }}>{label}</button>
          ))}
        </div>
      )}
      {data.calls.length === 0 ? <div className="empty">No calls to show.</div> : (
        <div className="table-shell">
          <table className="table">
            <thead>
              <tr>
                <th>Call</th><th>When</th><th>Length</th><th>Candidate</th>
                {admin && <><th>Processing</th><th>Email</th></>}
              </tr>
            </thead>
            <tbody>
              {data.calls.map((call) => (
                <Fragment key={call.id}>
                  <tr>
                    <td><Link className="row-link" href={`/calls/${call.id}`}>{call.title}</Link></td>
                    <td>{formatCallDate(call.startedAt)}</td>
                    <td>{formatOffset(call.durationMs)}</td>
                    <td>
                      {call.candidateId
                        ? <Link href={`/candidates/${call.candidateId}?tab=Calls`}>{call.candidateName}</Link>
                        : <span className="muted">{call.kind === "internal" ? "Internal" : "Unmatched"}</span>}
                    </td>
                    {admin && (
                      <>
                        <td title={call.processingError ?? undefined}><span className="badge">{call.processingState}</span></td>
                        <td>{call.emailState ? <span className="badge">{call.emailState}</span> : <span className="muted">None</span>}</td>
                      </>
                    )}
                  </tr>
                  {admin && queue && (
                    <tr>
                      <td colSpan={6}>
                        <CallMatchControls callId={call.id} kind={call.kind} matchState={call.matchState}
                          proposedCandidateId={call.proposedCandidateId} proposedCandidateName={call.proposedCandidateName}
                          onChanged={load} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 12 }}>
          <button type="button" className="btn btn-compact" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span className="muted">Page {page} of {pages}</span>
          <button type="button" className="btn btn-compact" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </>
  );
}
