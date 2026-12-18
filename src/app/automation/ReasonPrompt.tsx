import styles from "./page.module.css";
import { REASON_MAX, REASON_MIN, type PromptProps } from "./shared";

export function ReasonPrompt({ id, label, confirmLabel, props }: {
  id: string; label: string; confirmLabel: string; props: PromptProps;
}) {
  const prompt = props.prompt;
  if (!prompt || prompt.id !== id) return null;
  const inputId = `reason-${id.replace(/[^a-z0-9]/gi, "-")}`;
  return <form className={styles.reasonForm} onSubmit={event => { event.preventDefault(); props.onConfirm(); }}>
    <label htmlFor={inputId}>{label} ({REASON_MIN} to {REASON_MAX} characters)</label>
    <textarea id={inputId} value={prompt.reason} rows={2} maxLength={REASON_MAX + 50}
      onChange={event => props.onReason(event.target.value)} />
    {prompt.error && <p className={styles.error} role="alert">{prompt.error}</p>}
    <div className={styles.actions}>
      <button type="submit" disabled={prompt.busy}>{prompt.busy ? "Saving..." : confirmLabel}</button>
      <button type="button" className={styles.secondary} disabled={prompt.busy} onClick={props.onCancel}>Cancel</button>
    </div>
  </form>;
}
