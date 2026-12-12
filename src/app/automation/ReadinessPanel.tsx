import styles from "./page.module.css";
import type { PilotReadiness, ReadinessStatus } from "@/lib/automationReadinessTypes";

const STATUS_TEXT: Record<ReadinessStatus, string> = { pass: "Pass", fail: "Fail", unknown: "Unknown" };
const STATUS_CLASS: Record<ReadinessStatus, string> = {
  pass: styles.readyPass, fail: styles.readyFail, unknown: styles.readyUnknown,
};

export function ReadinessPanel({ readiness, error }: { readiness: PilotReadiness | null; error?: string }) {
  return <section className={styles.section} aria-label="Pilot readiness">
    <div className={styles.heading}><h2>Pilot readiness</h2>
      {readiness && <span>{readiness.summary.pass} pass · {readiness.summary.fail} fail · {readiness.summary.unknown} unknown</span>}
    </div>
    <p className={styles.help}>What is still missing before you turn on the real-candidate pilot. Read only; nothing here changes a setting.</p>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {!readiness && !error && <p role="status">Checking pilot readiness...</p>}
    {readiness && <p role="status" className={readiness.ready ? styles.notice : styles.help}>
      {readiness.ready ? "Ready: every check passes." : "Not ready yet. Work through the items marked Fail or Unknown."}
    </p>}
    {readiness && <ul className={styles.readyList}>
      {readiness.checks.map(item => <li key={item.id} className={styles.readyItem}>
        <div className={styles.ticketHead}>
          <strong>{item.label}</strong>
          <span className={`${styles.readyBadge} ${STATUS_CLASS[item.status]}`}>{STATUS_TEXT[item.status]}</span>
        </div>
        <p className={styles.meta}>{item.detail}</p>
        {item.status !== "pass" && <p><strong>How to fix: </strong>{item.fix}</p>}
      </li>)}
    </ul>}
  </section>;
}
