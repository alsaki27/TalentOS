"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { SchemaPresence, SchemaStatus } from "@/lib/aiApplySchemaTypes";
import {
  groupStalledTickets, isMovingStop, stalledStopText,
  type StalledGroup, type StalledPage, type StalledSummary, type StalledTicket,
} from "@/lib/stalledTickets";
import styles from "./page.module.css";
import { formatTime } from "./shared";

const schemaLabels: Record<SchemaStatus, [string, string]> = {
  present: ["Present", styles.readyPass],
  partial: ["Partly missing", styles.readyFail],
  missing: ["Missing", styles.readyFail],
  not_checkable: ["Data only", styles.readyUnknown],
};

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className={styles.card} aria-label={title}><h3>{title}</h3>{children}</section>;
}
function Stat({ label, value }: { label: string; value: number | null | undefined }) {
  return <div className={styles.stat}><span>{label}</span><strong>{value ?? "Not available"}</strong></div>;
}

function Group({ group }: { group: StalledGroup }) {
  const text = stalledStopText(group.code);
  return <article className={styles.ticket}>
    <div className={styles.ticketHead}>
      <div><strong>{text.label}</strong>{text.detail && <span>{text.detail}</span>}</div>
      <strong aria-label={`${group.tickets.length} tickets`}>{group.tickets.length}</strong>
    </div>
    <p><strong>What to do:</strong> {text.next}</p>
    {group.owner && <p className={styles.meta}>Who: {group.owner}</p>}
    {group.alsoFailing.length > 0 && <p className={styles.meta}>
      Also blocked by: {group.alsoFailing.map(([label, count]) => `${label} (${count})`).join(", ")}</p>}
    {group.hosts.length > 0 && <p className={styles.meta}>
      Job sites: {group.hosts.slice(0, 5).map(([host, count]) => `${host} (${count})`).join(", ")}
      {group.hosts.length > 5 ? ` and ${group.hosts.length - 5} more` : ""}</p>}
    <details>
      <summary>Show tickets</summary>
      <ul>{group.tickets.map(ticket => <li key={ticket.id}>
        <Link href={`/application-queue?applicationId=${encodeURIComponent(ticket.id)}`}>
          {ticket.appNumber === null ? "Ticket" : `#${ticket.appNumber}`}: {ticket.candidate ?? "Unnamed candidate"},{" "}
          {ticket.title ?? "Untitled job"}{ticket.company ? ` at ${ticket.company}` : ""}
        </Link>
      </li>)}</ul>
    </details>
  </article>;
}

export function StoppedTicketsView({ summary, tickets, complete, error, schema, schemaError, onReload }: {
  summary: StalledSummary | null;
  tickets: StalledTicket[];
  complete: boolean;
  error: string;
  schema: SchemaPresence | null;
  schemaError: string;
  onReload: () => void;
}) {
  const groups = groupStalledTickets(tickets);
  const stopped = groups.filter(group => !isMovingStop(group.code));
  const moving = groups.filter(group => isMovingStop(group.code));
  const absent = schema?.migrations.filter(m => m.status === "missing" || m.status === "partial") ?? [];
  return <div>
    <div className={styles.cards}>
      <Card title="Ready for AE Application, not applied">
        <div className={styles.stats}><Stat label="Tickets" value={summary?.readyUnapplied} /></div></Card>
      <Card title="Reached Review by AI Apply">
        <div className={styles.stats}><Stat label="Last 7 days" value={summary?.review?.last7} />
          <Stat label="Last 30 days" value={summary?.review?.last30} /></div></Card>
      <Card title="Marked applied">
        <div className={styles.stats}><Stat label="Last 7 days" value={summary?.applied?.last7} />
          <Stat label="Last 30 days" value={summary?.applied?.last30} />
          <Stat label="With an AI Apply run, 7 days" value={summary?.applied?.aiLast7} />
          <Stat label="With an AI Apply run, 30 days" value={summary?.applied?.aiLast30} /></div></Card>
    </div>
    {summary && !summary.aiApplyEnabled && <p className={styles.notice} role="status">AI Apply is turned off in this environment.</p>}
    {summary?.paused && <p className={styles.notice} role="status">
      AI Apply is paused, so most tickets read as paused. &quot;Also blocked by&quot; shows what will still stop them.</p>}
    <section className={styles.section} aria-label="Where tickets stop">
      <div className={styles.heading}><h2>Where tickets stop</h2>
        <span role="status">{complete ? `${tickets.length} checked` : error ? `${tickets.length} checked before the error`
          : `Checking: ${tickets.length}${summary?.readyUnapplied != null ? ` of ${summary.readyUnapplied}` : ""}`}</span></div>
      <p className={styles.help}>Each ticket is checked the same way as its &quot;Why isn’t this in AI Apply?&quot; panel. This page changes nothing.</p>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {complete && !tickets.length && <p>No Ready tickets are waiting.</p>}
      {stopped.map(group => <Group key={group.code} group={group} />)}
      {moving.length > 0 && <><h3>Not stopped</h3>{moving.map(group => <Group key={group.code} group={group} />)}</>}
      <div className={styles.actions}>
        <button type="button" disabled={!complete && !error} onClick={onReload}>Check again</button>
      </div>
    </section>
    <section className={styles.section} aria-label="Database objects">
      <div className={styles.heading}><h2>Database objects</h2>
        {schema && <span>{absent.length ? `${absent.length} migrations have missing objects` : "No missing objects found"}
          {" · "}{formatTime(schema.generatedAt)}</span>}</div>
      <p className={styles.help}>Looks only for the tables, columns and functions each AI Apply migration creates.
        Present does not prove the whole file or its data was applied.</p>
      {schemaError && <p className={styles.error} role="alert">{schemaError}</p>}
      {!schema && !schemaError && <p role="status">Reading the database catalog...</p>}
      {schema && <details open={absent.length > 0}>
        <summary>All migrations</summary>
        <div className={styles.tableWrap}><table className={styles.table}>
          <thead><tr><th>Migration</th><th>Objects</th><th>Missing</th></tr></thead>
          <tbody>{schema.migrations.map(migration => <tr key={migration.file}>
            <td>{migration.file}</td>
            <td><span className={`${styles.readyBadge} ${schemaLabels[migration.status][1]}`}>{schemaLabels[migration.status][0]}</span></td>
            <td>{migration.missing.join(", ")}</td>
          </tr>)}</tbody>
        </table></div>
      </details>}
    </section>
  </div>;
}

async function getJson<T>(url: string, signal: AbortSignal, fallback: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store", signal });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || fallback);
  return data as T;
}

export function StoppedTicketsTab() {
  const [run, setRun] = useState(0);
  const [summary, setSummary] = useState<StalledSummary | null>(null);
  const [tickets, setTickets] = useState<StalledTicket[]>([]);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState("");
  const [schema, setSchema] = useState<SchemaPresence | null>(null);
  const [schemaError, setSchemaError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const report = (set: (message: string) => void) => (cause: unknown) => {
      if (!signal.aborted) set(cause instanceof Error ? cause.message : "Could not load this report.");
    };
    setSummary(null); setTickets([]); setComplete(false); setError(""); setSchema(null); setSchemaError("");
    void getJson<SchemaPresence>("/api/automation/schema-presence", signal, "The database catalog could not be read.")
      .then(data => { if (!signal.aborted) setSchema(data); }).catch(report(setSchemaError));
    void getJson<StalledSummary>("/api/automation/stalled", signal, "Stopped ticket totals are unavailable.")
      .then(data => { if (!signal.aborted) setSummary(data); }).catch(report(setError));
    void (async () => {
      let after: string | null = null;
      do {
        const page: StalledPage = await getJson<StalledPage>(
          `/api/automation/stalled/tickets${after ? `?after=${encodeURIComponent(after)}` : ""}`,
          signal, "Stopped tickets are unavailable.");
        if (signal.aborted) return;
        setTickets(current => [...current, ...page.tickets]);
        after = page.nextCursor;
      } while (after);
      setComplete(true);
    })().catch(report(setError));
    return () => controller.abort();
  }, [run]);

  return <StoppedTicketsView summary={summary} tickets={tickets} complete={complete} error={error}
    schema={schema} schemaError={schemaError} onReload={() => setRun(value => value + 1)} />;
}
