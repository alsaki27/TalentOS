import styles from "./page.module.css";
import type { AutomationControlState, AutomationPilotCandidate } from "@/lib/automationTypes";
import type { PilotReadiness } from "@/lib/automationReadinessTypes";
import { ReadinessPanel } from "./ReadinessPanel";
import { ReasonPrompt } from "./ReasonPrompt";
import { formatTime, type PromptProps } from "./shared";

export interface PilotFormState { candidateId: string; note: string }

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
