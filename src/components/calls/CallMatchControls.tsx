"use client";

import { useState } from "react";
import { CALL_CATEGORIES, CATEGORY_LABELS, isCallCategory, isOutreach, type CallCategory } from "@/lib/calls/categories";
import { errorText } from "./shared";

interface Props {
  callId: string;
  matchState?: string;
  kind?: string;
  candidateName?: string | null;
  proposedCandidateId?: string | null;
  proposedCandidateName?: string | null;
  matchReason?: string | null;
  category?: string | null;
  proposedCategory?: string | null;
  /** In the queue the effect of matching is explained once, above the table. */
  inQueue?: boolean;
  onChanged: () => void;
}
interface Option { id: string; name: string; email: string | null }
type Decision = { action: "confirm"; candidateId: string } | { action: "category"; category: CallCategory } | { action: "unmatch" };

const MATCH_EFFECT = "Their account managers and AEs, and all managers, can then open it, and the transcript and minutes are emailed to am@skarion.com.";
export const CATEGORY_EFFECT = "A category keeps the call admin only. Outreach and Consultation calls are also emailed to outreach@skarion.com.";

/** Admin only. The API refuses everyone else; this is just the form. */
export function CallMatchControls(props: Props) {
  const { callId, matchState, kind, candidateName, proposedCandidateId, proposedCandidateName, matchReason, inQueue, onChanged } = props;
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<Option[] | null>(null);
  const [chosen, setChosen] = useState<Option | null>(null);
  // Outreach and consultation calls are emailed, so a stray click asks first.
  const [toEmail, setToEmail] = useState<CallCategory | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const matched = matchState === "confirmed" && Boolean(candidateName);
  const sorted = matched || kind === "internal";
  const category = isCallCategory(props.category) ? props.category : kind === "internal" ? "internal" : null;
  const suggestedCategory = !sorted && isCallCategory(props.proposedCategory) ? props.proposedCategory : null;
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
    setOptions(null); setSearch(""); setChosen(null); setToEmail(null);
    if (data.emailError) setMessage("Saved, but the email could not be updated.");
    onChanged();
  }

  if (sorted) {
    return (
      <div style={{ display: "grid", gap: 8 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span>
            {matched ? <>Matched to <strong>{candidateName}</strong>.</> : category && (
              <><strong>{CATEGORY_LABELS[category]}</strong> call. Only admins can open it.{isOutreach(category) ? " Its minutes go to outreach@skarion.com." : ""}</>
            )}
          </span>
          <button type="button" className="btn btn-compact" disabled={busy} onClick={() => decide({ action: "unmatch" })}>
            {matched ? "Remove match" : "Change category"}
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
      {suggestedCategory && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span>Looks like {/^[EIO]/.test(CATEGORY_LABELS[suggestedCategory]) ? "an" : "a"} <strong>{CATEGORY_LABELS[suggestedCategory]}</strong> call.</span>
          <button type="button" className="btn btn-primary btn-compact" disabled={busy}
            onClick={() => decide({ action: "category", category: suggestedCategory })}>Yes, {CATEGORY_LABELS[suggestedCategory]}</button>
        </div>
      )}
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
      </form>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <span className="muted">Not a candidate call:</span>
        {CALL_CATEGORIES.map((value) => (
          <button key={value} type="button" className="btn btn-compact" disabled={busy}
            onClick={() => isOutreach(value) ? setToEmail(value) : decide({ action: "category", category: value })}>{CATEGORY_LABELS[value]}</button>
        ))}
      </div>
      {toEmail && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span><strong>{CATEGORY_LABELS[toEmail]}</strong>: the transcript and minutes will be emailed to outreach@skarion.com.</span>
          <button type="button" className="btn btn-primary btn-compact" disabled={busy}
            onClick={() => decide({ action: "category", category: toEmail })}>Yes, {CATEGORY_LABELS[toEmail]}</button>
          <button type="button" className="btn btn-compact" disabled={busy} onClick={() => setToEmail(null)}>Cancel</button>
        </div>
      )}
      {!inQueue && <div className="muted">{CATEGORY_EFFECT}</div>}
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
