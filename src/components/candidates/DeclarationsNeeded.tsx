"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { DeclarationsForCandidate } from "@/lib/standardDeclarations";

type DeskStyles = Readonly<Record<string, string>>;

export function DeclarationSet({ item, styles, onSaved }: { item: DeclarationsForCandidate; styles: DeskStyles; onSaved: () => void }) {
  // Every answer starts blank. Only the candidate's own answer is entered.
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const chosen = item.needed.filter(entry => values[entry.key]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !chosen.length) return;
    setSaving(true); setError("");
    try {
      for (const entry of chosen) {
        const response = await fetch("/api/ae-assist/declarations", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ candidateId: item.candidateId, key: entry.key,
            value: entry.type === "date" ? values[entry.key] : values[entry.key] === "Yes" }),
        });
        if (!response.ok) throw new Error((await response.json().catch(() => null))?.error);
        setValues(current => ({ ...current, [entry.key]: "" }));
      }
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : "Could not save these answers. Try again.");
    } finally {
      setSaving(false);
      // Whatever did save drops off the card.
      onSaved();
    }
  }

  return <form className={styles.ticket} onSubmit={event => void save(event)}>
    <strong><Link href={`/candidates/${item.candidateId}`}>{item.candidateName}</Link></strong>
    <p className={styles.meta}>{item.openTickets} open {item.openTickets === 1 ? "ticket" : "tickets"}</p>
    <div className={styles.actions}>
      {item.needed.map(entry => <label key={entry.key} style={{ display: "grid", gap: 4, minWidth: 260, flex: "1 1 260px" }}>
        <span>{entry.question}
          {entry.waitingTickets > 0 && <> <strong>({entry.waitingTickets} {entry.waitingTickets === 1 ? "ticket" : "tickets"} waiting)</strong></>}</span>
        {entry.hasDraft ? <span className={styles.meta}>Has an unapproved answer. Review it on the profile.</span>
          : entry.type === "date" ? <input className="input" type="date" value={values[entry.key] ?? ""} disabled={saving}
              onChange={event => setValues(current => ({ ...current, [entry.key]: event.target.value }))} />
          : <select className="input" value={values[entry.key] ?? ""} disabled={saving}
              onChange={event => setValues(current => ({ ...current, [entry.key]: event.target.value }))}>
              <option value="">Not answered yet</option>
              <option value="Yes">Yes</option>
              <option value="No">No</option>
            </select>}
      </label>)}
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    <div className={styles.actions}><button type="submit" disabled={saving || !chosen.length}>
      {saving ? "Saving…" : "Save the candidate's answers"}</button></div>
  </form>;
}

export function DeclarationsNeeded({ styles }: { styles: DeskStyles }) {
  const [candidates, setCandidates] = useState<DeclarationsForCandidate[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/ae-assist/declarations", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error();
      setCandidates(data.candidates ?? []); setError("");
    } catch { setError("Could not load standard declarations."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (!error && !candidates?.length) return null;
  return <section className={styles.section} aria-label="Standard declarations to ask">
    <div className={styles.heading}><h2>Standard declarations to ask</h2><span>{candidates?.length ?? 0} candidates</span></div>
    <p className={styles.help}>Ask each candidate these once and enter their own answer. It is used on every ticket of that candidate. Never guess from a visa status, a résumé or another candidate.</p>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {candidates?.map(item => <details key={item.candidateId}>
      <summary>{item.candidateName}: {item.needed.length} to ask{item.needed.some(entry => entry.waitingTickets) ? ", tickets waiting" : ""}</summary>
      <DeclarationSet item={item} styles={styles} onSaved={() => void load()} />
    </details>)}
  </section>;
}
