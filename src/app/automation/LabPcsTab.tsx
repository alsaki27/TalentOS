import Link from "next/link";
import styles from "./page.module.css";
import type { AutomationWorkerState } from "@/lib/automationTypes";
import { formatTime } from "./shared";

export function LabPcsTab({ workers }: { workers: AutomationWorkerState[] | null }) {
  if (!workers) return <p className={styles.help}>Not available</p>;
  return <section className={styles.section} aria-label="Lab PCs">
    <div className={styles.heading}><h2>Lab PCs</h2><span>{workers.filter(worker => worker.online).length} online of {workers.length}</span></div>
    {!workers.length && <p>No lab PCs have reported in.</p>}
    {workers.length > 0 && <div className={styles.tableWrap}><table className={styles.table}>
      <thead><tr><th>PC</th><th>Status</th><th>Last seen</th><th>Advertised candidates</th><th>Current ticket</th></tr></thead>
      <tbody>{workers.map(worker => <tr key={worker.id}>
        <th scope="row">{worker.label}</th>
        <td><span className={worker.online ? styles.online : styles.offline}>{worker.online ? "Online" : "Offline"}</span></td>
        <td>{formatTime(worker.lastSeenAt)}</td>
        <td>{worker.advertisedCandidates}</td>
        <td>{worker.currentApplicationId
          ? <Link href={`/application-queue?applicationId=${encodeURIComponent(worker.currentApplicationId)}`}>{worker.currentApplicationId}</Link>
          : "Idle"}</td>
      </tr>)}</tbody>
    </table></div>}
  </section>;
}
