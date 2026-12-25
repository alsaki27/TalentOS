import { publicPostingOrigin } from "@/lib/publicPosting";
import { browserQueueJobUrl } from "@/lib/browserWorkerQueuePosting";
import Link from "next/link";
import styles from "./page.module.css";
import { GapBriefsPanel } from "./GapBriefsPanel";
import { ScorecardPanel } from "./ScorecardPanel";
import { PromptVersionsPanel } from "./PromptVersionsPanel";
import { useState } from "react";
import type { AutomationAgentState, AutomationOverview } from "@/lib/automationTypes";

export type AgentMode = "off" | "shadow" | "suggest" | "auto";
export const AGENT_MODES: AgentMode[] = ["off", "shadow", "suggest", "auto"];
export interface AgentEdit { mode: AgentMode; cap: string; confidence?: string }

export function navigatorConfidence(saved: number | null | undefined, edit: AgentEdit) {
  return edit.confidence === undefined ? Math.max(0.95, saved ?? 0) : Number(edit.confidence) / 100;
}

type Preparation = NonNullable<AutomationOverview["preparation"]>;
export function postingSiteStatus(raw: string, sites: Preparation["sites"], publicHttps = false) {
  if (!raw) return "";
  const invalid = "Enter a complete HTTPS job URL without credentials or a fragment.";
  try {
    const url = new URL(raw);
    if (raw.length > 2048 || url.href !== raw || url.protocol !== "https:" || url.port || url.username ||
        url.password || url.pathname === "/" || /[\s\p{Cc}\p{Cf}#\\]/u.test(raw)) return invalid;
    if (publicHttps && !sites.some(s=>s.host===url.hostname) && publicPostingOrigin(raw))
      return "Public HTTPS preparation enabled. The worker must verify the application form before filling.";
    if (/(^|\.)(linkedin|indeed|glassdoor)\./.test(url.hostname) && !browserQueueJobUrl(raw)) return "Excluded from assisted preparation.";
    const site = sites.find(item=>item.host === url.hostname);
    return site ? `Configured on the server for ${site.portal} preparation. Check the same site on the lab PC.` :
      "This site needs approval on the server and lab PC before preparation.";
  } catch { return invalid; }
}

function PreparationPanel({policy, mode}: {policy:Preparation; mode:AutomationAgentState["mode"]}) {
  const [url,setUrl] = useState("");
  const enabled = policy.serverEnabled && mode==="suggest" && policy.rounds>0 && policy.minutes>0;
  return <div className={styles.cards}>
    <section className={styles.card}>
      <h3>Check a job site</h3>
      <div className={styles.filters}>
        <input type="url" aria-label="Job posting URL" placeholder="Paste a job posting URL" autoComplete="off"
          spellCheck={false} maxLength={2048} value={url} onChange={e=>setUrl(e.target.value.trim())} />
      </div>
      <p role="status" className={styles.help}>{postingSiteStatus(url,policy.sites,policy.publicHttps) ||
        "Checks the site locally. No page is opened and no ticket is started."}</p>
      {policy.publicHttps && <p>Public HTTPS job links are enabled for preparation on compatible workers.</p>}
      <details><summary>Configured sites ({policy.sites.length})</summary>
        <ul>{policy.sites.map(site=><li key={site.host}>{site.host} · {site.portal}</li>)}</ul>
      </details>
    </section>
    <section className={styles.card}>
      <h3>Form Navigator</h3>
      <p>{enabled ? `Server limits per ticket · ${policy.rounds} AI rounds · ${policy.minutes} minutes` :
        "Suggestions are inactive or paused. Check Controls, Suggest mode and server limits."}</p>
      <p className={styles.help}>Matching and retries share this budget. The worker verifies selections against approved facts. Missing answers go to the AE. Final submission stays manual.</p>
    </section>
  </div>;
}

export function AgentsTab({ agents, preparation, canEdit, edits, savingId, onEdit, onSave, confidences = {} }: {
  preparation?: Preparation;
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
    {preparation && <PreparationPanel policy={preparation} mode={agents.find(agent=>agent.automationId==="ai_apply_form_navigator")?.mode ?? null}/>}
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
              {AGENT_MODES.filter(option => option !== "auto" || !["ai_apply_recovery_coordinator", "ai_apply_freefall", "ai_apply_question_normaliser", "ai_apply_answer_auditor", "ai_apply_gap_finder"].includes(agent.automationId))
                .map(option => <option key={option} value={option}>{option}</option>)}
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
    {canEdit && <GapBriefsPanel />}
    {canEdit && <ScorecardPanel />}
    {canEdit && <PromptVersionsPanel />}
    {canEdit && <p><Link href="/automation/improvements">What to improve next</Link></p>}
  </section>;
}
