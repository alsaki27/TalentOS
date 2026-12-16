import Link from "next/link";
import type { JourneyEntry, TicketJourney } from "@/lib/automationJourneyTypes";
import styles from "./journey.module.css";
import { JobPlatformBadge } from "@/components/JobPlatformBadge";
import { JobPostingLinks } from "@/app/ai-apply-queue/AiApplyActivity";

function readable(value: string): string {
  return value.replaceAll("_", " ");
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown time" : date.toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

function Detail({ detail }: { detail: JourneyEntry["detail"] }) {
  const rows = Object.entries(detail).filter(([, value]) => value !== null && value !== "");
  if (!rows.length) return null;
  return <dl className={styles.detail}>
    {rows.map(([key, value]) => <div key={key} style={{ display: "contents" }}>
      <dt>{readable(key)}</dt><dd>{typeof value === "string" ? readable(value) : String(value)}</dd>
    </div>)}
  </dl>;
}

function Item({ entry }: { entry: JourneyEntry }) {
  const cls = [styles.item, entry.kind === "reached_ready" ? styles.ready : "", entry.kind === "final_applied" ? styles.applied : ""]
    .filter(Boolean).join(" ");
  return <li className={cls}>
    <strong>{entry.kind === "reached_ready" ? `${entry.title} at ${formatTime(entry.at)}` : entry.title}</strong>
    <span className={styles.source}>{readable(entry.source)}</span>
    <p className={styles.meta}>{formatTime(entry.at)}</p>
    <Detail detail={entry.detail} />
  </li>;
}

export function TicketJourneyView({ journey, error, loading }: {
  journey: TicketJourney | null; error?: string | null; loading?: boolean;
}) {
  const back = <p><Link href="/automation">Back to Automation Control Center</Link></p>;
  if (error) return <main className={styles.wrap}>{back}<p role="alert" className={styles.error}>{error}</p></main>;
  if (loading || !journey) return <main className={styles.wrap}>{back}<p role="status">Loading ticket journey...</p></main>;
  const { application } = journey;
  const earlier = journey.entries.filter(entry => entry.kind === "earlier_stage");
  const rest = journey.entries.filter(entry => entry.kind !== "earlier_stage");
  return <main className={styles.wrap}>
    {back}
    <h1>Ticket journey{application.appNumber !== null ? ` #${application.appNumber}` : ""}</h1>
    <section className={styles.summary} aria-label="Ticket summary">
      <p>{application.candidateName ?? "Unknown candidate"} · {application.jobTitle ?? "Unknown role"}
        {application.company ? ` at ${application.company}` : ""}</p>
      <JobPlatformBadge job={{ listing_platform_id: application.listingPlatformId, listing_platform_status: application.listingPlatformStatus,
        listing_platform_source: application.listingPlatformSource, application_platform_id: application.applicationPlatformId,
        application_platform_status: application.applicationPlatformStatus, application_route: application.applicationRoute,
        application_routes_enabled: application.applicationRoutesEnabled }} compact />
      <JobPostingLinks compact job={{ source: undefined, source_url: application.sourceUrl ?? null, apply_url: application.applyUrl ?? null,
        is_active: application.isActive, application_route: application.applicationRoute,
        application_routes_enabled: application.applicationRoutesEnabled }} />
      <p className={styles.meta}>Current stage: {application.stage ? readable(application.stage) : "unknown"} · Ticket {application.id}</p>
      <p className={styles.meta}>Read-only. Answers, field values, emails and links are never shown here.</p>
    </section>
    {journey.missing.length > 0 && <p role="status" className={styles.notice}>
      Not installed, so these sources are absent: {journey.missing.join(", ")}</p>}
    {journey.reachedReadyAt === null && <p role="status" className={styles.meta}>
      The stage history does not show when this ticket reached Ready for AE Application.</p>}
    {earlier.length > 0 && <details>
      <summary>Earlier stage history ({earlier.length})</summary>
      <ol className={styles.timeline}>{earlier.map((entry, index) => <Item key={`${entry.at}-${index}`} entry={entry} />)}</ol>
    </details>}
    {rest.length === 0 ? <p>No journey events found.</p>
      : <ol className={styles.timeline} aria-label="Journey timeline">
        {rest.map((entry, index) => <Item key={`${entry.at}-${entry.kind}-${index}`} entry={entry} />)}</ol>}
  </main>;
}
