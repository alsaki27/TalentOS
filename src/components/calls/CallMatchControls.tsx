"use client";

import { useState } from "react";
import { errorText } from "./shared";

interface Props {
  callId: string;
  matchState?: string;
  kind?: string;
  candidateName?: string | null;
  proposedCandidateId?: string | null;
  proposedCandidateName?: string | null;
  matchReason?: string | null;
  /** In the queue the effect of matching is explained once, above the table. */
  inQueue?: boolean;
  onChanged: () => void;
}
interface Option { id: string; name: string; email: string | null }
type Decision = { action: "confirm"; candidateId: string } | { action: "internal" | "unmatch" };

export const MATCH_EFFECT = "Their account managers and AEs, and all managers, can then open it, and the transcript and minutes are emailed to am@skarion.com.";

/** Admin only. The API refuses everyone else; this is just the form. */
export function CallMatchControls(props: Props) {
  const { callId, matchState, kind, candidateName, proposedCandidateId, proposedCandidateName, matchReason, inQueue, onChanged } = props;
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<Option[] | null>(null);
  const [chosen, setChosen] = useState<Option | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const matched = matchState === "confirmed" && Boolean(candidateName);
  const sorted = matched || kind === "internal";
  const suggested = !sorted && proposedCandidateId ? { id: proposedCandidateId, name: proposedCandidateName || "Unknown candidate", email: null } : null;

  async function findCandidates(event: React.FormEvent) {
    event.preventDefault();
    if (!search.trim()) return;
    setBusy(true); setMessage(""); setChosen(null);
    const params = new URLSearchParams({ search, pageSize: "10", showPlaced: "1", showDropped: "1" });
    const res = await fetch(`/api/candidates?${params}`, { cache: "no-store" }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { setMessage("Could not search candidates. Try again."); return; }
    setOptions((await res.json()).items ?? []);
  }

  async function decide(body: Decision) {
    setBusy(true); setMessage("");
    const res = await fetch(`/api/calls/${callId}/match`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { setMessage(res ? await errorText(res, "Could not save that.") : "Could not reach TalentOS. Try again."); return; }
    const data = await res.json().catch(() => ({}));
    setOptions(null); setSearch(""); setChosen(null);
    if (data.emailError) setMessage("Saved, but the email could not be updated.");
    onChanged();
  }

  if (sorted) {
    return (
      <div style={{ display: "grid", gap: 8 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span>{matched ? <>Matched to <strong>{candidateName}</strong>.</> : "Marked as an internal call. Only admins can open it."}</span>
          <button type="button" className="btn btn-compact" disabled={busy} onClick={() => decide({ action: "unmatch" })}>
            {matched ? "Remove match" : "Not internal"}
          </button>
        </div>
        {matched && <div className="muted">Removing the match closes the call to everyone but admins. It cannot take back an email already sent.</div>}
        {message && <div className="alert" role="status">{message}</div>}
      </div>
    );
  }

  const confirming = chosen ?? suggested;
  return (
    <div style={{ display: "grid", gap: 10 }}>
      {confirming && (
        <div style={{ display: "grid", gap: 6 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <span>{chosen ? "Match this call to" : "Looks like"} <strong>{confirming.name}</strong>{chosen?.email ? ` (${chosen.email})` : ""}?</span>
            <button type="button" className="btn btn-primary btn-compact" disabled={busy}
              onClick={() => decide({ action: "confirm", candidateId: confirming.id })}>Yes, match</button>
            {chosen && <button type="button" className="btn btn-compact" disabled={busy} onClick={() => setChosen(null)}>Cancel</button>}
          </div>
          <div className="muted">{!chosen && matchReason ? `${matchReason}. ` : ""}{inQueue ? "" : MATCH_EFFECT}</div>
        </div>
      )}
      <form onSubmit={findCandidates} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <input aria-label="Find a candidate" placeholder={suggested ? "Someone else? Type a name" : "Type the candidate's name"} value={search}
          style={{ width: 260, maxWidth: "100%" }} onChange={(e) => setSearch(e.target.value)} />
        <button type="submit" className="btn btn-compact" disabled={busy || !search.trim()}>Find candidate</button>
        <button type="button" className="btn btn-compact" disabled={busy} onClick={() => decide({ action: "internal" })}>This is an internal call</button>
      </form>
      {options && (options.length === 0 ? <div className="muted">No candidate has that name.</div> : (
        <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexWrap: "wrap", gap: 6 }}>
          {options.map((o) => (
            <li key={o.id}>
              <button type="button" className="btn btn-compact" aria-pressed={chosen?.id === o.id} disabled={busy} onClick={() => setChosen(o)}>
                {o.name}{o.email ? ` (${o.email})` : ""}
              </button>
            </li>
          ))}
        </ul>
      ))}
      {message && <div className="alert" role="status">{message}</div>}
    </div>
  );
}
