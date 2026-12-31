"use client";

import { useState } from "react";

interface Props {
  callId: string;
  matchState?: string;
  kind?: string;
  proposedCandidateId?: string | null;
  proposedCandidateName?: string | null;
  canRetry?: boolean;
  onChanged: () => void;
}

/** Admin only. The API refuses everyone else; this is just the form. */
export function CallMatchControls({ callId, matchState, kind, proposedCandidateId, proposedCandidateName, canRetry, onChanged }: Props) {
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<{ id: string; name: string; email: string | null }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function findCandidates(event: React.FormEvent) {
    event.preventDefault();
    if (!search.trim()) return;
    setMessage("");
    const params = new URLSearchParams({ search, pageSize: "10", showPlaced: "1", showDropped: "1" });
    const res = await fetch(`/api/candidates?${params}`, { cache: "no-store" });
    if (!res.ok) { setMessage("Could not search candidates."); return; }
    setOptions((await res.json()).items ?? []);
  }

  async function decide(body: { action: "confirm"; candidateId: string } | { action: "internal" | "unmatch" | "retry" }) {
    setBusy(true); setMessage("");
    const res = await fetch(`/api/calls/${callId}/match`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMessage(data.error || "Could not save the match."); return; }
    setOptions(null); setSearch("");
    if (data.emailError) setMessage("Saved, but the email queue could not be updated.");
    onChanged();
  }

  return (
    <div style={{ display: "grid", gap: 8 }}>
      {proposedCandidateId && matchState !== "confirmed" && (
        <div>
          Suggested: <strong>{proposedCandidateName || "Unknown candidate"}</strong>{" "}
          <button type="button" className="btn btn-primary btn-compact" disabled={busy}
            onClick={() => decide({ action: "confirm", candidateId: proposedCandidateId })}>Confirm</button>
        </div>
      )}
      <form onSubmit={findCandidates} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input aria-label="Search candidates" placeholder="Search candidates" value={search}
          onChange={(e) => setSearch(e.target.value)} />
        <button type="submit" className="btn btn-compact" disabled={busy}>Search</button>
        {kind !== "internal" && (
          <button type="button" className="btn btn-compact" disabled={busy} onClick={() => decide({ action: "internal" })}>Mark internal</button>
        )}
        {(matchState === "confirmed" || matchState === "proposed" || kind === "internal") && (
          <button type="button" className="btn btn-compact" disabled={busy} onClick={() => decide({ action: "unmatch" })}>Unmatch</button>
        )}
      </form>
      {canRetry && (
        <div><button type="button" className="btn btn-compact" disabled={busy} onClick={() => decide({ action: "retry" })}>Process again</button></div>
      )}
      {options && (options.length === 0 ? <div className="muted">No candidates found.</div> : (
        <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 4 }}>
          {options.map((o) => (
            <li key={o.id}>
              <button type="button" className="btn btn-compact" disabled={busy}
                onClick={() => decide({ action: "confirm", candidateId: o.id })}>
                Match {o.name}{o.email ? ` (${o.email})` : ""}
              </button>
            </li>
          ))}
        </ul>
      ))}
      {message && <div className="alert" role="status">{message}</div>}
    </div>
  );
}
