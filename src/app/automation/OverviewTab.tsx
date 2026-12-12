import styles from "./page.module.css";
import type { AutomationOverview } from "@/lib/automationTypes";
import { readable } from "./shared";

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className={styles.card} aria-label={title}><h3>{title}</h3>{children}</section>;
}
const NA = <p className={styles.help}>Not available</p>;
function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className={styles.stat}><span>{label}</span><strong>{value}</strong></div>;
}

export function OverviewTab({ overview }: { overview: AutomationOverview }) {
  const { queue, handoffs, outbox, recovery, agents } = overview;
  const agentErrors = agents ? agents.reduce((sum, agent) => sum + agent.errors24h, 0) : null;
  return <div>
    {overview.missing.length > 0 && <p className={styles.notice} role="status">
      Not installed yet: {overview.missing.join(", ")}</p>}
    <div className={styles.cards}>
      <Card title="Queue by status">{queue
        ? <div className={styles.stats}>{(Object.keys(queue) as (keyof typeof queue)[]).map(key =>
            <Stat key={key} label={readable(key)} value={queue[key]} />)}</div> : NA}</Card>
      <Card title="Live help tickets">{handoffs
        ? <div className={styles.stats}><Stat label="Open" value={handoffs.open} />
            <Stat label="Parked" value={handoffs.parked} />
            <Stat label="Oldest parked" value={handoffs.oldestParkedMinutes === null ? "None" : `${handoffs.oldestParkedMinutes} min`} /></div> : NA}</Card>
      <Card title="Answers needed">{overview.answersNeeded === null ? NA : <Stat label="Waiting for an AE" value={overview.answersNeeded} />}</Card>
      <Card title="Review ready">{overview.reviewReady === null ? NA : <Stat label="Ready for review" value={overview.reviewReady} />}</Card>
      <Card title="Outbox health">{outbox
        ? <div className={styles.stats}><Stat label="Pending" value={outbox.pending} />
            <Stat label="Running" value={outbox.running} /><Stat label="Failed" value={outbox.failed} />
            <Stat label="Oldest pending" value={outbox.oldestPendingMinutes === null ? "None" : `${outbox.oldestPendingMinutes} min`} /></div> : NA}</Card>
      <Card title="Account recovery">{recovery
        ? <div className={styles.stats}><Stat label="Active" value={recovery.active} />
            <Stat label="Failed (24 h)" value={recovery.failed24h} />
            <Stat label="Completed (24 h)" value={recovery.completed24h} /></div> : NA}</Card>
      <Card title="Agent errors (24 h)">{agentErrors === null ? NA : <Stat label="Errors" value={agentErrors} />}</Card>
      <Card title="Cost (24 h)">{overview.cost24hUsd === null ? NA : <Stat label="AI Apply agents" value={`$${overview.cost24hUsd.toFixed(2)}`} />}</Card>
    </div>
  </div>;
}
