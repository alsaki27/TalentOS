"use client";

import { useEffect, useRef } from "react";
import type { ExistingAnswerPrompt, SubmissionResolution } from "@/lib/submissionRecords";
import styles from "./CandidateSubmissionRecords.module.css";

export type ExistingAnswer = Omit<ExistingAnswerPrompt, "result">;

const choices: { value: SubmissionResolution; label: string; hint: (identical: boolean) => string }[] = [
  { value: "overlap", label: "Overlap",
    hint: identical => identical ? "Link this entry to the existing answer." : "Replace the existing answer with this one." },
  { value: "keep_both", label: "Keep Both",
    hint: identical => identical ? "Save a second, identical answer." : "Save this as an additional answer. Automation waits until one is removed." },
  { value: "keep_previous", label: "Keep Previous",
    hint: identical => identical ? "Keep the existing answer and mark this entry verified." : "Keep the existing answer and remove this entry from the list." },
];

interface Props {
  answer: ExistingAnswer;
  busy: boolean;
  onChoose: (resolution: SubmissionResolution) => void;
  onCancel: () => void;
}

/** Asks how to resolve a verified entry that the answer library already covers. */
export function ExistingAnswerDialog({ answer, busy, onChoose, onCancel }: Props) {
  const dialog = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    opener.current = document.activeElement;
    dialog.current?.querySelector<HTMLButtonElement>("button[data-default]")?.focus();
    return () => { if (opener.current instanceof HTMLElement) opener.current.focus(); };
  }, []);

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape" && !busy) { event.stopPropagation(); onCancel(); return; }
    if (event.key !== "Tab") return;
    const items = Array.from(dialog.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  return <div className={styles.backdrop} onMouseDown={event => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
    <div ref={dialog} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="existing-answer-title"
      aria-describedby="existing-answer-body" onKeyDown={onKeyDown}>
      <h3 id="existing-answer-title">{answer.identical ? "This value already exists" : "This question already has an answer"}</h3>
      <div id="existing-answer-body" className={styles.dialogBody}>
        <p className={styles.dialogQuestion}>{answer.question}</p>
        <dl>
          <dt>Existing</dt>
          <dd>{answer.existing.map((item, index) => <span key={index}>{item.value}{item.state === "draft" ? " (unreviewed)" : ""}</span>)}</dd>
          <dt>This entry</dt>
          <dd><span>{answer.incoming}</span></dd>
        </dl>
      </div>
      <div className={styles.dialogChoices}>
        {choices.map(choice => <button key={choice.value} type="button" disabled={busy}
          data-default={choice.value === "keep_previous" ? "" : undefined} onClick={() => onChoose(choice.value)}>
          <strong>{choice.label}</strong>
          <span>{choice.hint(answer.identical)}</span>
        </button>)}
      </div>
      <button type="button" className={styles.dialogCancel} disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </div>;
}
