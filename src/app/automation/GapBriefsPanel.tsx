"use client";

import { useCallback, useEffect, useState } from "react";
import styles from "./page.module.css";

interface Brief { id: string; brief: string }

export function GapBriefsPanel() {
  const [briefs, setBriefs] = useState<Brief[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const response = await fetch("/api/admin/ai-apply-agents/gaps", { cache: "no-store" });
    if (!response.ok) return setError("Recurring stops could not be loaded.");
    setBriefs((await response.json()).briefs ?? []);
  }, []);
  useEffect(() => { void load().catch(() => setError("Recurring stops could not be loaded.")); }, [load]);
  const decide = async (id: string, decision: "accepted" | "rejected") => {
    setError("");
    const response = await fetch("/api/admin/ai-apply-agents/gaps", { method: "PATCH",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, decision }) });
    if (!response.ok) setError("The decision could not be saved.");
    await load();
  };
  return <section className={styles.section} aria-label="Stops worth fixing">
    <div className={styles.heading}><h2>Stops worth fixing</h2><span>{briefs.length} open</span></div>
    {error && <p role="alert">{error}</p>}
    {!briefs.length && !error && <p>No recurring stop is waiting for a fix.</p>}
    {briefs.map(item => <article key={item.id}>
      <p>{item.brief}</p>
      <div className={styles.actions}>
        <button type="button" onClick={() => void decide(item.id, "accepted")}>Being fixed</button>
        <button type="button" className={styles.secondary} onClick={() => void decide(item.id, "rejected")}>Dismiss</button>
      </div>
    </article>)}
  </section>;
}
