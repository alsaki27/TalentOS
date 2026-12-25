"use client";
import { useState } from "react";
import styles from "./page.module.css";
import { readable } from "./shared";
import type { AgentScorecard } from "@/server/services/aiApplyAgents/agentScorecard";

const share = (part: number, whole: number) => whole ? `${Math.round(part / whole * 100)}%` : "–";

export function ScorecardTables({ card }: { card: AgentScorecard }) {
  return <>
    <h3>Agents by week and prompt version</h3>
    <div className={styles.tableWrap}><table className={styles.table}>
      <thead><tr><th>Agent</th><th>Prompt</th><th>Week of</th><th>Runs</th><th>Passed guard</th><th>Qwen disagreed</th>
        <th>Accepted</th><th>Edited</th><th>Rejected</th><th>Expired</th><th>Waiting</th><th>Tokens</th><th>Median time</th></tr></thead>
      <tbody>{card.agents.map(row => <tr key={`${row.automationId} ${row.promptVersion} ${row.week}`}>
        <th scope="row">{row.label}</th><td>{row.promptVersion}</td><td>{row.week}</td><td>{row.runs}</td>
        <td>{share(row.passed, row.runs)}</td><td>{share(row.disagreed, row.runs)}</td><td>{row.accepted}</td>
        <td>{row.edited}</td><td>{row.rejected}</td><td>{row.expired}</td><td>{row.waiting}</td><td>{row.tokens}</td>
        <td>{row.medianMs === null ? "–" : `${(row.medianMs / 1000).toFixed(1)} s`}</td>
      </tr>)}</tbody>
    </table></div>
    <h3>Freefall recoveries</h3>
    {!card.recoveries.length && <p>No recovery has been carried out in this period.</p>}
    <ul>{card.recoveries.map(row => <li key={`${row.week} ${row.remedy} ${row.source}`}>
      {row.week}: {readable(row.remedy)}, chosen by {row.source}: cleared {row.cleared} of {row.carriedOut} ({share(row.cleared, row.carriedOut)})
    </li>)}</ul>
    <h3>Claims that reached Review</h3>
    <ul>{card.claims.map(row => <li key={row.week}>{row.week}: {row.reviewed} of {row.claimed} ({share(row.reviewed, row.claimed)})</li>)}</ul>
    <h3>Stops by reason</h3>
    {!card.stops.length && <p>No worker has sent a stop record in this period.</p>}
    <ul>{card.stops.map(row => <li key={`${row.week} ${row.reason}`}>{row.week}: {readable(row.reason)}, {row.stops}</li>)}</ul>
  </>;
}

export function ScorecardPanel() {
  const [card, setCard] = useState<AgentScorecard | null>(null);
  const [error, setError] = useState("");
  const load = async () => {
    setError("");
    try {
      const response = await fetch("/api/admin/ai-apply-agents/scorecard", { cache: "no-store" });
      if (!response.ok) throw new Error();
      setCard(await response.json() as AgentScorecard);
    } catch { setError("The scorecard could not be loaded. Close and open it to retry."); }
  };
  return <details onToggle={event => { if (event.currentTarget.open && !card) void load(); }}>
    <summary>Scorecard, last four weeks</summary>
    {error ? <p role="alert">{error}</p> : card ? <ScorecardTables card={card} /> : <p role="status">Loading...</p>}
  </details>;
}
