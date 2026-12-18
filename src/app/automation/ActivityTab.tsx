import Link from "next/link";
import styles from "./page.module.css";
import type { AutomationActivityEvent } from "@/lib/automationTypes";
import { formatTime, readable } from "./shared";

export interface ActivityFilters { applicationId: string; candidateId: string }

export function ActivityTab({ events, filters, onFilters, onApply }: {
  events: AutomationActivityEvent[] | null;
  filters: ActivityFilters;
  onFilters: (next: ActivityFilters) => void;
  onApply: () => void;
}) {
  const sorted = events ? [...events].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : null;
  return <section className={styles.section} aria-label="Activity">
    <div className={styles.heading}><h2>Activity</h2><span>{sorted?.length ?? 0} events</span></div>
    <form className={styles.filters} onSubmit={event => { event.preventDefault(); onApply(); }}>
      <label htmlFor="activity-application">Ticket (application ID)</label>
      <input id="activity-application" value={filters.applicationId}
        onChange={event => onFilters({ ...filters, applicationId: event.target.value })} />
      <label htmlFor="activity-candidate">Candidate ID</label>
      <input id="activity-candidate" value={filters.candidateId}
        onChange={event => onFilters({ ...filters, candidateId: event.target.value })} />
      <button type="submit">Filter</button>
    </form>
    {sorted === null && <p className={styles.help}>Loading activity...</p>}
    {sorted && !sorted.length && <p>No activity found.</p>}
    {sorted?.map(event => <article className={styles.event} key={event.id}>
      <strong>{readable(event.eventType)}</strong>
      <span> · {readable(event.stage)} · {event.actorType}{event.automationId ? ` · ${event.automationId}` : ""}</span>
      <p className={styles.meta}>{formatTime(event.createdAt)} · Ticket <Link href={`/automation/tickets/${encodeURIComponent(event.applicationId)}`}>{event.applicationId}</Link> · Candidate {event.candidateId}</p>
    </article>)}
  </section>;
}
