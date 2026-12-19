"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ApplicationFactValueKind } from "@/lib/candidateApplicationFacts";
import type { ReusableTicketAnswer } from "@/lib/globalApplicationAnswers";
import { sharedPrefill, TicketAnswerFields } from "./AiApplyTicketAnswer";
import { isSelectablePortalChoice } from "./PortalAnswerChoices";

const endpoint = "/api/ae-assist/portal-questions";
type DeskStyles = Readonly<Record<string, string>>;
type PreviousQuestion = {
  id: string; candidateId: string; candidateName: string; question: string;
  jobTitle: string | null; detectedAt: string; isAnswered?: boolean;
  choices?: string[]; ambiguousChoices?: string[];
  reusableAnswer?: Omit<ReusableTicketAnswer, "question">;
};

export function PreviousPortalQuestion({ item, styles, onSaved }: {
  item: PreviousQuestion; styles: DeskStyles; onSaved: () => void;
}) {
  const { id, candidateId, candidateName, question, choices, ambiguousChoices, reusableAnswer } = item;
  const observed = choices ? { question, choices, ambiguousChoices } : undefined;
  const [edit, setEdit] = useState<{ value: string; valueType: ApplicationFactValueKind } | null>(null);
  const shared = !edit && reusableAnswer ? sharedPrefill([{ ...reusableAnswer, question }], question, observed) : undefined;
  const value = edit?.value ?? shared?.value ?? "";
  const valueType = observed ? "option" : edit?.valueType ?? shared?.valueType ?? "text";
  const [saving, setSaving] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState("");
  const canSave = !!value.trim() && (!observed || isSelectablePortalChoice(observed, value));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || !canSave) return;
    const answer = observed ? value : valueType === "boolean" ? value === "true" :
      valueType === "decimal" || valueType === "integer" ? Number(value) : value.trim();
    if (typeof answer === "number" && (!Number.isFinite(answer) || (valueType === "integer" && !Number.isSafeInteger(answer)))) {
      setError("Enter a valid number for this answer type."); return;
    }
    sending.current = true; setSaving(true); setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, candidateId, question, valueType, answer }) });
      const body = await response.json();
      if (!response.ok || body.approved !== true) {
        setError(typeof body.error === "string" ? body.error : "Could not save this answer. Check it and try again.");
        return;
      }
      onSaved();
    } catch {
      setError("Could not confirm this save. Refresh previous questions before trying again.");
    } finally { sending.current = false; setSaving(false); }
  }

  const detected = new Date(item.detectedAt);
  return <details className={styles.ticket}>
    <summary style={{ cursor: "pointer", overflowWrap: "anywhere" }}>
      <strong>{candidateName}</strong>{item.jobTitle && <> · {item.jobTitle}</>}
      {Number.isFinite(detected.getTime()) && <time className={styles.meta} dateTime={item.detectedAt}> · {detected.toLocaleDateString()}</time>}
      <span style={{ display: "block", marginTop: 6 }}>{question}</span>
    </summary>
    <form onSubmit={save} style={{ display: "grid", gap: 10, marginTop: 12, maxWidth: 650 }}>
      {item.isAnswered && <span className={styles.meta}>Previously filled · Verify for future use</span>}
      <TicketAnswerFields observed={observed} value={value} valueType={valueType} saving={saving} shared={!!shared}
        setValue={next => setEdit({ valueType, value: next })} onTypeChange={next => setEdit({ valueType: next, value: "" })} />
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.actions}><button type="submit" disabled={saving || !canSave}>
        {saving ? "Saving…" : "Save and approve for " + candidateName}
      </button></div>
    </form>
  </details>;
}

export function PreviousPortalQuestions({ styles, activeTickets }: {
  styles: DeskStyles;
  activeTickets: readonly { application_id: string; runId?: string | null }[];
}) {
  const [questions, setQuestions] = useState<PreviousQuestion[]>([]);
  const [onFile, setOnFile] = useState<Array<Pick<PreviousQuestion,"id"|"candidateName"|"question"|"jobTitle"> & {approved:boolean}>>([]);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  // A desk poll should fetch history again only when its active ticket set changes.
  const activeKey = activeTickets.map(t => t.application_id + "/" + t.runId).sort().join(",");
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (!response.ok || !Array.isArray(body.questions)) throw new Error();
        if (!controller.signal.aborted) {
          setQuestions(body.questions); setOnFile(Array.isArray(body.onFile) ? body.onFile : []); setError(false);
        }
      } catch {
        if (!controller.signal.aborted) { setQuestions([]); setOnFile([]); setError(true); }
      }
    }
    void load();
    return () => controller.abort();
  }, [activeKey, refresh]);

  if (!questions.length && !onFile.length && !error) return null;
  return <section className={styles.section} aria-label="Previous portal questions">
    <div className={styles.heading}><h2>Previous portal questions</h2>
      {!error && <span>{questions.length} to review</span>}
    </div>
    {error ? <p role="alert">Could not load previous portal questions.</p> :
      <p className={styles.help}>Save answers for this candidate’s future applications. Earlier tickets stay unchanged.</p>}
    {questions.map(item => <PreviousPortalQuestion key={[item.candidateId, item.id, item.question].join("/")} item={item} styles={styles}
      onSaved={() => {
        setQuestions(previous => previous.filter(q => q.id !== item.id || q.candidateId !== item.candidateId));
        setRefresh(v => v + 1);
      }} />)}
    {!!onFile.length && <details className={styles.ticket}>
      <summary style={{cursor:"pointer"}}>Questions with a candidate record ({onFile.length})</summary>
      <ul>{onFile.map(row=><li key={row.id} style={{overflowWrap:"anywhere",marginTop:8}}>
        <strong>{row.candidateName}</strong>{row.jobTitle && <> · {row.jobTitle}</>} · {row.question}
        <div className={styles.meta}>{row.approved ? "Approved answer on file" : "Ask a manager to review the existing record"}</div>
      </li>)}</ul>
    </details>}
    <div className={styles.actions}><button type="button" className={styles.secondary} onClick={() => setRefresh(v => v + 1)}>
      {error ? "Try again" : "Refresh previous questions"}
    </button></div>
  </section>;
}
