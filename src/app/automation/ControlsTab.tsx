import { useState } from "react";
import styles from "./page.module.css";
import type { AutomationControlState, AutomationPilotCandidate } from "@/lib/automationTypes";
import type { PilotReadiness } from "@/lib/automationReadinessTypes";
import { ReadinessPanel } from "./ReadinessPanel";
import { ReasonPrompt } from "./ReasonPrompt";
import { formatTime, type PromptProps } from "./shared";

export interface PilotFormState { candidateId: string; note: string }

interface FoundCandidate { id: string; name: string | null; status?: string | null; pipeline_stage?: string | null }

// Looks candidates up by name with the existing candidates API, so an admin can
// pick a pilot candidate instead of pasting an ID. Picking only fills the form.
function CandidateFinder({ onPick }: { onPick: (candidate: FoundCandidate) => void }) {
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<FoundCandidate[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function search() {
    const query = term.trim();
    if (!query) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/candidates?search=${encodeURIComponent(query)}&pageSize=8`, { cache: "no-store" });
      if (!response.ok) throw new Error("Candidate search failed.");
      const body = await response.json() as { items?: FoundCandidate[] };
      setResults(body.items ?? []);
    } catch (caught) {
      setResults(null); setError(caught instanceof Error ? caught.message : "Candidate search failed.");
    } finally { setBusy(false); }
  }
  return <div>
    <label htmlFor="pilot-candidate-search">Find candidate by name</label>
    <input id="pilot-candidate-search" value={term} onChange={event => setTerm(event.target.value)}
      onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void search(); } }} />
    <div className={styles.actions}>
      <button type="button" className={styles.secondary} disabled={busy || !term.trim()} onClick={() => void search()}>{busy ? "Searching…" : "Search"}</button>
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {results && !results.length && <p>No candidates match.</p>}
    {results?.map(candidate => <div className={styles.actions} key={candidate.id}>
      <button type="button" className={styles.secondary} onClick={() => { onPick(candidate); setResults(null); }}>
        {candidate.name ?? candidate.id}{candidate.pipeline_stage ? ` · ${candidate.pipeline_stage}` : ""}{candidate.status ? ` · ${candidate.status}` : ""}
      </button>
    </div>)}
  </div>;
}

export function ControlsTab({ controls, canEdit, prompt, pilot, pilotError, pilotForm, onPilotForm, readiness = null, readinessError }: {
  controls: AutomationControlState[];
  canEdit: boolean;
  prompt: PromptProps;
  pilot: AutomationPilotCandidate[] | null;
  pilotError?: string;
  pilotForm: PilotFormState;
  onPilotForm: (next: PilotFormState) => void;
  readiness?: PilotReadiness | null;
  readinessError?: string;
}) {
  if (!canEdit) return <p className={styles.notice} role="status">Only admins and managers can change controls.</p>;
  return <div>
    <ReadinessPanel readiness={readiness} error={readinessError} />
    <section className={styles.section} aria-label="Automation controls">
      <div className={styles.heading}><h2>Controls</h2></div>
      <p className={styles.help}>The environment is the ceiling; this page is the dial. A control is on only when both allow it and AI Apply is not paused.</p>
      {controls.map(control => {
        const locked = !control.envAllows;
        const id = `control:${control.key}`;
        const nextEnabled = !control.dbEnabled;
        return <article className={styles.ticket} key={control.key}>
          <div className={styles.ticketHead}>
            <div><strong>{control.label}</strong><span>{control.description}</span></div>
            <span className={styles.status}>{control.effective ? "Effective: on" : "Effective: off"} · Setting: {control.dbEnabled ? "on" : "off"}</span>
          </div>
          <p className={styles.meta}>
            Environment ceiling: {control.envVar ?? "none"}
            {control.envVar ? (control.envAllows ? " (allowed)" : " (not allowed)") : ""}
            {" · "}Last change: {formatTime(control.updatedAt)}{control.reason ? ` · ${control.reason}` : ""}
          </p>
          {locked && <p className={styles.lock}><span aria-hidden="true">{"\u{1F512}"} </span>Locked. Turn on {control.envVar} in Cloudflare first.</p>}
          <div className={styles.actions}>
            <button type="button" aria-pressed={control.dbEnabled} disabled={locked && nextEnabled}
              onClick={() => prompt.onOpen(id)}>
              {control.dbEnabled ? "Turn off" : "Turn on"}
            </button>
          </div>
          {!(locked && nextEnabled) && <ReasonPrompt id={id} props={prompt}
            label={`Reason for turning ${control.label} ${nextEnabled ? "on" : "off"}`} confirmLabel="Save change" />}
        </article>;
      })}
    </section>
    <section className={styles.section} aria-label="Pilot candidates">
      <div className={styles.heading}><h2>Pilot candidates</h2><span>{pilot?.length ?? 0} listed</span></div>
      <p className={styles.help}>Used only when "Pilot candidates managed in TalentOS" is effective.</p>
      {pilotError && <p className={styles.error} role="alert">{pilotError}</p>}
      {pilot === null && !pilotError && <p className={styles.help}>Not available</p>}
      {pilot && !pilot.length && <p>No pilot candidates yet.</p>}
      {pilot?.map(candidate => {
        const id = `pilot-remove:${candidate.candidateId}`;
        return <article className={styles.ticket} key={candidate.candidateId}>
          <div className={styles.ticketHead}>
            <div><strong>{candidate.name ?? candidate.candidateId}</strong><span>{candidate.candidateId}{candidate.note ? ` · ${candidate.note}` : ""}</span></div>
            <span className={styles.status}>{candidate.active ? "Active" : "Inactive"} · Added {formatTime(candidate.addedAt)}</span>
          </div>
          <div className={styles.actions}><button type="button" className={styles.secondary} onClick={() => prompt.onOpen(id)}>Remove</button></div>
          <ReasonPrompt id={id} props={prompt} label="Reason for removing this candidate" confirmLabel="Remove candidate" />
        </article>;
      })}
      <div className={styles.addForm}>
        <CandidateFinder onPick={candidate => onPilotForm({ ...pilotForm, candidateId: candidate.id,
          note: pilotForm.note || (candidate.name ?? "") })} />
        <label htmlFor="pilot-candidate-id">Candidate ID</label>
        <input id="pilot-candidate-id" value={pilotForm.candidateId}
          onChange={event => onPilotForm({ ...pilotForm, candidateId: event.target.value })} />
        <label htmlFor="pilot-note">Note (optional)</label>
        <input id="pilot-note" value={pilotForm.note}
          onChange={event => onPilotForm({ ...pilotForm, note: event.target.value })} />
        <div className={styles.actions}>
          <button type="button" disabled={!pilotForm.candidateId.trim()} onClick={() => prompt.onOpen("pilot-add")}>Add candidate</button>
        </div>
        <ReasonPrompt id="pilot-add" props={prompt} label="Reason for adding this candidate" confirmLabel="Add candidate" />
      </div>
    </section>
  </div>;
}
