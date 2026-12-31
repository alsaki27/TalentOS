"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { formatCallDate, formatOffset } from "./shared";

interface Recording { id: string; startedAt: string | null; durationMs: number; type: string; requestState: string | null }
interface Directory { isAdmin: boolean; calls: Recording[]; total: number; pageSize: number }
interface AccessRequest {
  id: string; callId: string; callTitle: string; callStartedAt: string | null; candidateName: string | null;
  requesterName: string | null; requesterEmail: string | null; note: string | null; emailedAt: string | null;
}

const TYPE_LABELS: Record<string, string> = { candidate: "Candidate", internal: "Internal", unsorted: "Not yet sorted" };
const STATE_LABELS: Record<string, string> = { pending: "Requested", denied: "Denied", revoked: "Access removed" };

/** Admins get the request queue; everyone else gets the recordings they can ask for. */
export function CallAccess() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Directory | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const res = await fetch(`/api/calls/directory?page=${page}`, { cache: "no-store" });
    if (!res.ok) { setError("Could not load other recordings."); return; }
    setError("");
    setData(await res.json());
  }, [page]);

  useEffect(() => { load(); }, [load]);

  async function request(callId: string) {
    const note = window.prompt("Add a note for the admin (optional)", "");
    if (note === null) return;
    const res = await fetch(`/api/calls/${callId}/access-request`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note }),
    });
    if (!res.ok) alert((await res.json().catch(() => ({}))).error || "Could not send the request.");
    load();
  }

  if (error) return <div className="alert alert-error">{error}</div>;
  if (!data) return null;
  if (data.isAdmin) return <AccessQueue />;
  if (data.total === 0) return null;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));

  return (
    <section style={{ marginTop: 24 }}>
      <h2>Other recordings</h2>
      <p className="muted">You can see that these exist. An admin has to approve before you can open one.</p>
      <div className="table-shell">
        <table className="table">
          <thead><tr><th>When</th><th>Length</th><th>Type</th><th>Access</th></tr></thead>
          <tbody>
            {data.calls.map((call) => (
              <tr key={call.id}>
                <td>{formatCallDate(call.startedAt)}</td>
                <td>{formatOffset(call.durationMs)}</td>
                <td>{TYPE_LABELS[call.type] ?? call.type}</td>
                <td>
                  {call.requestState && <span className="badge">{STATE_LABELS[call.requestState] ?? call.requestState}</span>}{" "}
                  {(!call.requestState || call.requestState === "denied") && (
                    <button type="button" className="btn btn-compact" onClick={() => request(call.id)}>Request access</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 12 }}>
          <button type="button" className="btn btn-compact" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span className="muted">Page {page} of {pages}</span>
          <button type="button" className="btn btn-compact" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </section>
  );
}

function AccessQueue() {
  const [state, setState] = useState<"pending" | "approved">("pending");
  const [requests, setRequests] = useState<AccessRequest[] | null>(null);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    const res = await fetch(`/api/calls/access-requests?state=${state}`, { cache: "no-store" });
    if (!res.ok) { setMessage("Could not load access requests."); return; }
    setRequests((await res.json()).requests);
  }, [state]);

  useEffect(() => { setRequests(null); load(); }, [load]);

  async function decide(id: string, action: "approve" | "deny" | "revoke") {
    setMessage("");
    const res = await fetch(`/api/calls/access-requests/${id}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) setMessage(data.error || "Could not save that decision.");
    else if (data.emailError) setMessage("Approved, but the email could not be sent.");
    load();
  }

  return (
    <section style={{ marginTop: 24 }}>
      <h2>Access requests</h2>
      <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
        {([["pending", "Pending"], ["approved", "Approved"]] as const).map(([value, label]) => (
          <button key={value} type="button" className={`btn btn-compact${state === value ? " btn-primary" : ""}`}
            aria-pressed={state === value} onClick={() => setState(value)}>{label}</button>
        ))}
      </div>
      {message && <div className="alert" role="status">{message}</div>}
      {!requests ? <div className="muted">Loading...</div> : requests.length === 0 ? <div className="empty">No {state} requests.</div> : (
        <div className="table-shell">
          <table className="table">
            <thead><tr><th>Who</th><th>Call</th><th>Candidate</th><th>Note</th><th></th></tr></thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id}>
                  <td>{r.requesterName || r.requesterEmail}</td>
                  <td>
                    <Link className="row-link" href={`/calls/${r.callId}`}>{r.callTitle}</Link>
                    <div className="muted">{formatCallDate(r.callStartedAt)}</div>
                  </td>
                  <td>{r.candidateName ?? <span className="muted">None</span>}</td>
                  <td>{r.note}</td>
                  <td>
                    {state === "pending" ? (
                      <>
                        <button type="button" className="btn btn-compact btn-primary" onClick={() => decide(r.id, "approve")}>Approve</button>{" "}
                        <button type="button" className="btn btn-compact" onClick={() => decide(r.id, "deny")}>Deny</button>
                      </>
                    ) : (
                      <>
                        {r.emailedAt && <span className="muted">Emailed </span>}
                        <button type="button" className="btn btn-compact" onClick={() => decide(r.id, "revoke")}>Revoke</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
