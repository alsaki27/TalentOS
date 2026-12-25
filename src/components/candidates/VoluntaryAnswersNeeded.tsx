"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { VOLUNTARY_ANSWERS, type VoluntaryAnswersNeeded as Needed } from "@/lib/voluntaryAnswers";

type DeskStyles = Readonly<Record<string, string>>;

export function VoluntaryAnswerSet({ item, styles, onSaved }: { item: Needed; styles: DeskStyles; onSaved: () => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const chosen = Object.fromEntries(Object.entries(values).filter(([, value]) => value));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !Object.keys(chosen).length) return;
    setSaving(true); setError("");
    try {
      const response = await fetch(`/api/candidates/${encodeURIComponent(item.candidateId)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(chosen),
      });
      if (!response.ok) throw new Error();
      onSaved();
    } catch {
      setError("Could not save these answers. Try again.");
    } finally { setSaving(false); }
  }

  return <form className={styles.ticket} onSubmit={event => void save(event)}>
    <strong><Link href={`/candidates/${item.candidateId}`}>{item.candidateName}</Link></strong>
    <p className={styles.meta}>{item.openTickets} open {item.openTickets === 1 ? "ticket" : "tickets"}</p>
    <div className={styles.actions}>
      {VOLUNTARY_ANSWERS.filter(({ field }) => item.missing.includes(field)).map(({ field, label, options }) =>
        <label key={field} style={{ display: "grid", gap: 4, minWidth: 220, flex: "1 1 220px" }}>{label}
          <select className="input" value={values[field] ?? ""} disabled={saving}
            onChange={event => setValues(current => ({ ...current, [field]: event.target.value }))}>
            <option value="">Not answered yet</option>
            {options.map(option => <option key={option} value={option}>{option}</option>)}
          </select></label>)}
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    <div className={styles.actions}><button type="submit" disabled={saving || !Object.keys(chosen).length}>
      {saving ? "Saving…" : "Save to profile"}</button></div>
  </form>;
}

export function VoluntaryAnswersNeeded({ styles }: { styles: DeskStyles }) {
  const [candidates, setCandidates] = useState<Needed[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/ae-assist/voluntary-answers", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error();
      setCandidates(data.candidates ?? []); setError("");
    } catch { setError("Could not load voluntary answers."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (!error && !candidates?.length) return null;
  return <section className={styles.section} aria-label="Voluntary answers to confirm">
    <div className={styles.heading}><h2>Voluntary answers to confirm</h2><span>{candidates?.length ?? 0} candidates</span></div>
    <p className={styles.help}>Ask each candidate once, then save their own answer. It is used on every form from then on. Until then the worker chooses “decline to answer”. Never guess or copy another candidate’s answers.</p>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {candidates?.map(item => <VoluntaryAnswerSet key={`${item.candidateId}:${item.missing.join()}`} item={item} styles={styles} onSaved={() => void load()} />)}
  </section>;
}
