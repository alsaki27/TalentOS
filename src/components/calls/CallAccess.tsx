"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Pager } from "./Pager";
import { errorText, formatCallDate, formatLength } from "./shared";

interface Recording { id: string; startedAt: string | null; durationMs: number; type: string; requestState: string | null }
interface Directory { isAdmin: boolean; calls: Recording[]; total: number; pageSize: number }
interface AccessRequest {
  id: string; callId: string; callTitle: string; callStartedAt: string | null; candidateName: string | null;
  requesterName: string | null; requesterEmail: string | null; note: string | null; emailedAt: string | null;
}

const HEADING = { fontSize: 16, fontWeight: 700, margin: "0 0 4px" } as const;
const TYPE_LABELS: Record<string, string> = {
  candidate: "Candidate call", internal: "Internal call", outreach: "Outreach call", consultation: "Consultation call", unsorted: "Not sorted yet",
};
const STATE_LABELS: Record<string, string> = {
  pending: "Waiting for an admin", denied: "Not approved", revoked: "Access removed. Ask an admin if you need it.",
};

const postJson = (url: string, body: unknown) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);

/** Admins get the request queue; everyone else gets the recordings they can ask for. */
export function CallAccess({ onPending }: { onPending?: (count: number) => void }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Directory | null>(null);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    const res = await fetch(`/api/calls/directory?page=${page}`, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) { setError("Could not load other recordings."); return; }
    setError("");
    setData(await res.json());
  }, [page]);

  useEffect(() => { load(); }, [load]);

  async function request(event: React.FormEvent, callId: string) {
    event.preventDefault();
    setBusy(true); setMessage("");
    const res = await postJson(`/api/calls/${callId}/access-request`, { note });
    setBusy(false);
    if (!res?.ok) { setMessage(res ? await errorText(res, "Could not send the request.") : "Could not reach TalentOS. Try again."); return; }
    setAsking(null); setNote("");
    setMessage("Request sent. If an admin approves it, you get an email with the link and the call appears in your list above.");
    load();
  }

  if (error) return <div className="alert alert-error">{error}</div>;
  if (!data) return null;
  if (data.isAdmin) return <AccessQueue onPending={onPending} />;
  if (data.total === 0) return null;

  return (
    <section style={{ marginTop: 28 }}>
      <h2 style={HEADING}>Other recordings</h2>
      <p className="muted" style={{ margin: "0 0 12px" }}>You can ask an admin to open one of these for you.</p>
      {message && <div className="alert" role="status" style={{ marginBottom: 12 }}>{message}</div>}
      <div className="table-shell">
        <table className="table">
          <thead><tr><th>When</th><th>Length</th><th>Type</th><th>Access</th></tr></thead>
          <tbody>
            {data.calls.map((call) => (
              <tr key={call.id}>
                <td>{formatCallDate(call.startedAt)}</td>
                <td>{formatLength(call.durationMs)}</td>
                <td>{TYPE_LABELS[call.type] ?? call.type}</td>
                <td>
                  {asking === call.id ? (
                    <form onSubmit={(event) => request(event, call.id)} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <input autoFocus aria-label="Why you need it (optional)" placeholder="Why you need it (optional)" maxLength={500}
                        value={note} style={{ width: 220 }} onChange={(e) => setNote(e.target.value)} />
                      <button type="submit" className="btn btn-primary btn-compact" disabled={busy}>Send request</button>
                      <button type="button" className="btn btn-compact" disabled={busy} onClick={() => setAsking(null)}>Cancel</button>
                    </form>
                  ) : (
                    <>
                      {call.requestState && <span className="muted">{STATE_LABELS[call.requestState] ?? call.requestState} </span>}
                      {(!call.requestState || call.requestState === "denied") && (
                        <button type="button" className="btn btn-compact" onClick={() => { setAsking(call.id); setNote(""); setMessage(""); }}>
                          {call.requestState ? "Ask again" : "Request access"}
                        </button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager page={page} pages={Math.ceil(data.total / data.pageSize)} onPage={setPage} />
    </section>
  );
}

function AccessQueue({ onPending }: { onPending?: (count: number) => void }) {
  const [state, setState] = useState<"pending" | "approved">("pending");
  const [requests, setRequests] = useState<AccessRequest[] | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/calls/access-requests?state=${state}`, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) { setMessage("Could not load access requests."); return; }
    const next: AccessRequest[] = (await res.json()).requests;
    setRequests(next);
    if (state === "pending") onPending?.(next.length);
  }, [state, onPending]);

  useEffect(() => { setRequests(null); load(); }, [load]);

  async function decide(request: AccessRequest, action: "approve" | "deny" | "revoke") {
    setBusy(true); setMessage("");
    const who = request.requesterName || request.requesterEmail || "This person";
    const res = await postJson(`/api/calls/access-requests/${request.id}`, { action });
    setBusy(false);
    if (!res?.ok) { setMessage(res ? await errorText(res, "Could not save that decision.") : "Could not reach TalentOS. Try again."); load(); return; }
    const data = await res.json().catch(() => ({}));
    setMessage(action === "revoke" ? `${who} can no longer open this call.`
      : action === "deny" ? `${who}'s request was turned down. They can ask again.`
        : data.emailSent ? `${who} can open this call now and was emailed the link.`
          : `${who} can open this call now, but no email was sent. Let them know yourself.`);
    load();
  }

  return (
    <section id="access-requests" style={{ marginTop: 28 }}>
      <h2 style={HEADING}>Access requests</h2>
      <p className="muted" style={{ margin: "0 0 12px" }}>Approving opens that one call to that one person.</p>
      <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
        {([["pending", "Waiting"], ["approved", "Approved"]] as const).map(([value, label]) => (
          <button key={value} type="button" className={`btn btn-compact${state === value ? " btn-primary" : ""}`}
            aria-pressed={state === value} onClick={() => { setState(value); setMessage(""); }}>{label}</button>
        ))}
      </div>
      {message && <div className="alert" role="status" style={{ marginBottom: 12 }}>{message}</div>}
      {!requests ? <div className="muted">Loading...</div>
        : requests.length === 0 ? <div className="muted">{state === "pending" ? "Nobody is waiting." : "No one has been given access this way."}</div> : (
          <div className="table-shell">
            <table className="table">
              <thead><tr><th>Who</th><th>Call</th><th>Candidate</th><th>Why</th><th>Decision</th></tr></thead>
              <tbody>
                {requests.map((r) => (
                  <tr key={r.id}>
                    <td>{r.requesterName || r.requesterEmail}</td>
                    <td>
                      <Link className="row-link" href={`/calls/${r.callId}`}>{r.callTitle}</Link>
                      <div className="muted">{formatCallDate(r.callStartedAt)}</div>
                    </td>
                    <td>{r.candidateName ?? <span className="muted">Not matched</span>}</td>
                    <td>{r.note ?? <span className="muted">No reason given</span>}</td>
                    <td>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        {state === "pending" ? (
                          <>
                            <button type="button" className="btn btn-compact btn-primary" disabled={busy} onClick={() => decide(r, "approve")}>Approve</button>
                            <button type="button" className="btn btn-compact" disabled={busy} onClick={() => decide(r, "deny")}>Deny</button>
                          </>
                        ) : (
                          <button type="button" className="btn btn-compact" disabled={busy} onClick={() => decide(r, "revoke")}>Remove access</button>
                        )}
                      </div>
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
