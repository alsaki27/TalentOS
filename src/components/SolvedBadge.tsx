import { Check } from "lucide-react";
import styles from "./AiApplyAlerts.module.css";

export function solvedSubject(title: string) {
  return title.split(" · ").slice(1).join(" · ") || title;
}

export function SolvedBadge() {
  return <span className={styles.solved}>
    <span className={styles.tick}><Check size={13} strokeWidth={3} aria-hidden="true" /></span>
    Solved
  </span>;
}
