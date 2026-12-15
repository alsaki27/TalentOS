import styles from "./page.module.css";
import type { AutomationAgentState } from "@/lib/automationTypes";

export type AgentMode = "off" | "shadow" | "suggest" | "auto";
export const AGENT_MODES: AgentMode[] = ["off", "shadow", "suggest", "auto"];
export interface AgentEdit { mode: AgentMode; cap: string; confidence?: string }

export function navigatorConfidence(saved: number | null | undefined, edit: AgentEdit) {
  return edit.confidence === undefined ? Math.max(0.95, saved ?? 0) : Number(edit.confidence) / 100;
}

export function AgentsTab({ agents, canEdit, edits, savingId, onEdit, onSave, confidences = {} }: {
  confidences?: Record<string, number | null>;
  agents: AutomationAgentState[] | null;
  canEdit: boolean;
  edits: Record<string, AgentEdit>;
  savingId: string | null;
  onEdit: (automationId: string, edit: AgentEdit) => void;
  onSave: (automationId: string) => void;
}) {
  if (!agents) return <p className={styles.help}>Not available</p>;
  return <section className={styles.section} aria-label="AI Apply agents">
    <div className={styles.heading}><h2>Agents</h2><span>{agents.length} agents</span></div>
    {!canEdit && <p className={styles.help}>Read only. Admins and managers can change agent modes.</p>}
    <div className={styles.tableWrap}><table className={styles.table}>
      <thead><tr><th>Agent</th><th>Mode</th><th>Calls per hour</th><th>Runs (24 h)</th><th>OK</th><th>Errors</th><th>Pending suggestions</th>{canEdit && <th>Save</th>}</tr></thead>
      <tbody>{agents.map(agent => {
        const edit = edits[agent.automationId];
        const mode = edit?.mode ?? agent.mode ?? "off";
        const cap = edit?.cap ?? (agent.maxCallsPerHour === null ? "" : String(agent.maxCallsPerHour));
        const modeId = `mode-${agent.automationId}`;
        const capId = `cap-${agent.automationId}`;
        const saved = confidences[agent.automationId];
        const confidence = edit ? navigatorConfidence(saved, edit) : saved;
        return <tr key={agent.automationId}>
          <th scope="row">{agent.label}</th>
          <td><label className={styles.srOnly} htmlFor={modeId}>Mode for {agent.label}</label>
            <select id={modeId} value={mode} disabled={!canEdit}
              onChange={event => onEdit(agent.automationId, { mode: event.target.value as AgentMode, cap })}>
              {AGENT_MODES.map(option => <option key={option} value={option}>{option}</option>)}
            </select>
            {agent.automationId === "ai_apply_form_navigator" && mode === "suggest" && canEdit &&
              <label>Minimum confidence (%)
                <input type="number" min={95} max={100} step="any"
                  value={edit?.confidence ?? (confidence == null ? "" : Number((confidence * 100).toFixed(6)))}
                  onChange={event => onEdit(agent.automationId, { mode, cap, confidence:event.target.value })} />
              </label>}</td>
          <td><label className={styles.srOnly} htmlFor={capId}>Hourly cap for {agent.label}</label>
            <input id={capId} type="number" min={1} max={1000} value={cap} disabled={!canEdit}
              onChange={event => onEdit(agent.automationId, { ...edit, mode, cap: event.target.value })} /></td>
          <td>{agent.runs24h}</td><td>{agent.ok24h}</td><td>{agent.errors24h}</td><td>{agent.suggestionsPending}</td>
          {canEdit && <td><button type="button" disabled={!edit || savingId === agent.automationId}
            onClick={() => onSave(agent.automationId)}>{savingId === agent.automationId ? "Saving..." : "Save"}</button></td>}
        </tr>;
      })}</tbody>
    </table></div>
  </section>;
}
