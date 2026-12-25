"use client";
import { useState } from "react";
import styles from "./page.module.css";
import { readable } from "./shared";
import type { PromptVersionState } from "@/server/services/aiApplyAgents/promptVersioning";

type Change = (automationId: string, action: "set_challenger" | "promote" | "rollback", version?: string | null) => void;

export function PromptVersionsTable({ agents, onChange, busy }: { agents: PromptVersionState[]; onChange: Change; busy?: boolean }) {
  return <div className={styles.tableWrap}><table className={styles.table}>
    <thead><tr><th>Agent</th><th>Live</th><th>On trial</th><th>Trial results</th><th>Actions</th></tr></thead>
    <tbody>{agents.map(agent => <tr key={agent.automationId}>
      <th scope="row">{readable(agent.automationId.replace(/^ai_apply_/, ""))}</th>
      <td>{agent.live}</td>
      <td><select aria-label={`Challenger for ${agent.automationId}`} disabled={busy || !agent.available}
        value={agent.gate.challenger ?? ""} onChange={e => onChange(agent.automationId, "set_challenger", e.target.value || null)}>
        <option value="">None</option>
        {agent.versions.filter(v => v !== agent.live).map(v => <option key={v} value={v}>{v}</option>)}
      </select></td>
      <td>{!agent.available ? "The database change for prompt versions has not been applied." : agent.gate.challenger
        ? <>{agent.gate.shadowRuns} shadow runs; agreed with people {agent.gate.challengerAgreed} of {agent.gate.decided},
          live {agent.gate.liveAgreed} of {agent.gate.decided}.
          {agent.gate.missing.length > 0 && <ul>{agent.gate.missing.map(m => <li key={m}>{m}</li>)}</ul>}</>
        : "No version is on trial."}</td>
      <td>
        <button type="button" disabled={busy || agent.gate.missing.length > 0} onClick={() => onChange(agent.automationId, "promote")}>Promote</button>
        <button type="button" disabled={busy || !agent.previous} onClick={() => onChange(agent.automationId, "rollback")}>Roll back</button>
      </td>
    </tr>)}</tbody>
  </table></div>;
}

export function PromptVersionsPanel() {
  const [agents, setAgents] = useState<PromptVersionState[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = async () => {
    try {
      const response = await fetch("/api/admin/ai-apply-agents/prompts", { cache: "no-store" });
      if (!response.ok) throw new Error();
      setAgents((await response.json() as { agents: PromptVersionState[] }).agents);
    } catch { setError("Prompt versions could not be loaded. Close and open this to retry."); }
  };
  const change: Change = async (automationId, action, version) => {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/admin/ai-apply-agents/prompts", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ automationId, action, version }),
      });
      if (!response.ok) setError((await response.json().catch(() => ({})) as { error?: string }).error ?? "The change was not saved.");
      await load();
    } catch { setError("The change was not saved."); } finally { setBusy(false); }
  };
  return <details onToggle={event => { if (event.currentTarget.open && !agents) { setError(""); void load(); } }}>
    <summary>Prompt versions</summary>
    {error && <p role="alert">{error}</p>}
    {agents ? <PromptVersionsTable agents={agents} onChange={change} busy={busy} /> : !error && <p role="status">Loading...</p>}
  </details>;
}
