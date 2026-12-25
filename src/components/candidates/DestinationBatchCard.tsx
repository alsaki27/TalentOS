import { useState } from "react";
import type { AgentSuggestion } from "@/app/automation/shared";

export const tickedRows = <T extends { id: string }>(shown: T[], unticked: ReadonlySet<string>) =>
  shown.filter(item => !unticked.has(item.id));

/** Several employer links confirmed with one click. Only the ticked rows are sent. */
export function DestinationBatchCard({ suggestions, busy, onConfirm, onReject, className }: {
  suggestions: AgentSuggestion[];
  busy: boolean;
  onConfirm: (chosen: AgentSuggestion[]) => void;
  onReject: (suggestion: AgentSuggestion) => void;
  className?: string;
}) {
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const chosen = tickedRows(suggestions, left);
  return <article className={className} aria-label="Employer links to confirm">
    <strong>Confirm employer links</strong>
    <p>Each link is on an approved site and carries the job number of its listing. Open any you doubt, then confirm the ticked ones.</p>
    <ul style={{ listStyle: "none", padding: 0 }}>{suggestions.map(item => <li key={item.id} style={{ overflowWrap: "anywhere", marginBottom: 8 }}>
      <label>
        <input type="checkbox" checked={!left.has(item.id)} disabled={busy} onChange={() => setLeft(current => {
          const next = new Set(current);
          if (!next.delete(item.id)) next.add(item.id);
          return next;
        })} />{" "}
        {item.app_number ? `A#${item.app_number} · ` : ""}{item.candidate_name} · {item.job_title} · {item.company_name}
      </label><br />
      <a href={String(item.payload.resolvedUrl)} target="_blank" rel="noreferrer">{String(item.payload.resolvedUrl)}</a>{" "}
      <button type="button" disabled={busy} onClick={() => onReject(item)}>Reject</button>
    </li>)}</ul>
    <button type="button" disabled={busy || !chosen.length} onClick={() => onConfirm(chosen)}>
      {busy ? "Confirming..." : `Confirm ${chosen.length} ${chosen.length === 1 ? "link" : "links"} & route`}
    </button>
  </article>;
}
