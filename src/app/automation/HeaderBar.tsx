import styles from "./page.module.css";
import type { AutomationOverview } from "@/lib/automationTypes";
import { ReasonPrompt } from "./ReasonPrompt";
import { formatTime, type PromptProps } from "./shared";

export type AutomationStatus = "Running" | "Paused" | "Off";

export function automationStatus(overview: AutomationOverview | null): AutomationStatus | null {
  if (!overview) return null;
  if (overview.paused) return "Paused";
  return overview.controls.some(control => control.key !== "ai_apply_pause_all" && control.effective) ? "Running" : "Off";
}

export function HeaderBar({ overview, refreshedAt, canEdit, prompt }: {
  overview: AutomationOverview | null; refreshedAt: string | null; canEdit: boolean; prompt: PromptProps;
}) {
  const status = automationStatus(overview);
  const paused = overview?.paused ?? false;
  return <header className={styles.header}>
    <div>
      <p className={styles.eyebrow}>AI Apply</p>
      <h1>Automation Control Center</h1>
      <p>
        {status && <span className={`${styles.pill} ${status === "Running" ? styles.pillRunning : status === "Paused" ? styles.pillPaused : styles.pillOff}`}>
          Status: {status}</span>}
        <span className={styles.meta}> Last refreshed: {refreshedAt ? formatTime(refreshedAt) : "not yet"}</span>
      </p>
    </div>
    {canEdit && overview && <div className={styles.pauseBox}>
      <button type="button" className={paused ? styles.resumeButton : styles.pauseButton}
        onClick={() => prompt.onOpen("pause")}>{paused ? "Resume" : "Pause all AI Apply"}</button>
      <ReasonPrompt id="pause" props={prompt}
        label={paused ? "Reason for resuming AI Apply" : "Reason for pausing all AI Apply"}
        confirmLabel={paused ? "Confirm resume" : "Confirm pause"} />
    </div>}
  </header>;
}
