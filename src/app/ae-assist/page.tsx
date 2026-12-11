"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./page.module.css";

type Handoff = {
  id: string; phase: "gate" | "review"; reason: string; origin: string;
  status: string; ae_user_id: string | null; ae_name: string | null;
  ae_lease_expires_at: string | null; deadline_at: string; created_at: string;
  verification_note: string | null; application_id: string; candidate_id: string;
  candidate_name: string; job_title: string; company_name: string;
  worker_label: string; app_number: number | null;
};
type ReviewTicket = {
  application_id: string; app_number: number | null; ae_stage: string;
  candidate_id: string; candidate_name: string; job_title: string; company_name: string;
};
type Desk = { enabled: boolean; viewerId: string; handoffs: Handoff[]; reviewTickets: ReviewTicket[] };
const active = new Set(["claimed", "focus_requested", "focused"]);

function readable(reason: string) {
  return reason.replaceAll("_", " ");
}
function time(value: string) {
  return new Date(value).toLocaleString();
}

export default function AeAssistPage() {
  const [desk, setDesk] = useState<Desk | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const busy = useRef(false);
  const deskRef = useRef<Desk | null>(null);
  const load = useCallback(async () => {
    const response = await fetch("/api/ae-assist", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load AE tickets.");
    deskRef.current = data as Desk;
    setDesk(data as Desk);
    setError("");
  }, []);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      if (cancelled || busy.current) return;
      try { await load(); } catch (cause) { if (!cancelled) setError(cause instanceof Error ? cause.message : "Could not load tickets."); }
    };
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [load]);

  // A claimed ticket stays owned only while its AE is present. Losing the browser
  // window stops this heartbeat; the worker still does not resume automatically.
  useEffect(() => {
    const heartbeat = () => {
      const current = deskRef.current;
      if (!current) return;
      const mine = current.handoffs.filter(ticket => ticket.ae_user_id === current.viewerId && active.has(ticket.status));
      for (const ticket of mine) {
        void fetch(`/api/ae-assist/${ticket.id}`, { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "heartbeat" }) }).catch(() => undefined);
      }
    };
    const timer = setInterval(heartbeat, 30000);
    return () => clearInterval(timer);
  }, []);

  async function action(ticket: Handoff, next: "claim" | "focus" | "resume" | "submit" | "release" | "unresolved") {
    if (busy.current) return;
    if (next === "submit" && !window.confirm(
      `Submit ${ticket.candidate_name}'s application for ${ticket.job_title} through the worker? Review the live form and approved résumé first.`)) return;
    busy.current = true;
    setPending(ticket.id); setError(""); setNotice("");
    try {
      const send = async (step: string) => {
        const response = await fetch(`/api/ae-assist/${ticket.id}`, { method: "POST",
          headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: step }) });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Ticket changed. Refresh the desk.");
      };
      if (next === "claim") { await send("claim"); await send("focus"); }
      else await send(next);
      setNotice(next === "claim" || next === "focus"
        ? `Focus requested on ${ticket.worker_label}. Open that PC in your approved remote desktop session.`
        : next === "resume" || next === "submit" ? "The worker is verifying the live tab before continuing." : "Ticket updated.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update ticket.");
      await load().catch(() => undefined);
    } finally { busy.current = false; setPending(null); }
  }

  return <main className={styles.page}>
    <header className={styles.header}>
      <div><p className={styles.eyebrow}>AI Apply Queue</p><h1>AE assist desk</h1>
        <p>Handle a live browser gate, then review and submit through the verified worker flow.</p></div>
      <div className={styles.links}><Link href="/ai-apply-queue">AI activity</Link><Link href="/application-queue">Application Queue</Link></div>
    </header>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    {desk && !desk.enabled && <p className={styles.notice} role="status">Live browser assistance is disabled here. Assigned AE review and application tickets remain available below.</p>}
    <section className={styles.section} aria-label="Live help tickets">
      <div className={styles.heading}><h2>Live help</h2><span>{desk?.handoffs.length ?? 0} open</span></div>
      <p className={styles.help}>Claim a ticket to focus its exact tab on the mapped PC. Connect to that PC through Chrome Remote Desktop and select the computer named below. Leave the browser’s final Apply button to the worker.</p>
      {!desk && !error && <p role="status">Loading live tickets…</p>}
      {desk && !desk.handoffs.length && <p>No live browser help is waiting.</p>}
      {desk?.handoffs.map(ticket => {
        const mine = ticket.ae_user_id === desk.viewerId;
        const held = ticket.ae_user_id && !mine;
        const busyRow = pending === ticket.id;
        return <article className={styles.ticket} key={ticket.id}>
          <div className={styles.ticketHead}><div><strong>{ticket.candidate_name}</strong><span>{ticket.app_number ? `A#${ticket.app_number}` : "Application ticket"}</span></div>
            <span className={styles.status}>{ticket.phase === "review" ? "Final review" : readable(ticket.reason)} · {readable(ticket.status)}</span></div>
          <p>{ticket.job_title} · {ticket.company_name}</p>
          <p className={styles.meta}>PC: {ticket.worker_label} · {ticket.origin} · Waiting since {time(ticket.created_at)} · Expires {time(ticket.deadline_at)}</p>
          {ticket.verification_note && <p className={styles.error}>{ticket.verification_note}</p>}
          {held && <p className={styles.meta}>Claimed by {ticket.ae_name || "another AE"}.</p>}
          <div className={styles.actions}>
            <Link href={`/application-queue?applicationId=${encodeURIComponent(ticket.application_id)}`}>Review application</Link>
            <a href="https://remotedesktop.google.com/access" target="_blank" rel="noopener noreferrer">Connect to PC</a>
            {!ticket.ae_user_id && ticket.status === "queued" && <button disabled={busyRow} onClick={() => void action(ticket,"claim")}>Claim & open live tab</button>}
            {mine && ticket.status === "claimed" && <button disabled={busyRow} onClick={() => void action(ticket,"focus")}>Open live tab</button>}
            {mine && ticket.status === "focused" && ticket.phase === "gate" && <button disabled={busyRow} onClick={() => void action(ticket,"resume")}>Done, verify & resume</button>}
            {mine && ticket.status === "focused" && ticket.phase === "review" && <button disabled={busyRow} onClick={() => void action(ticket,"submit")}>Submit via worker</button>}
            {mine && ticket.status === "claimed" && <button className={styles.secondary} disabled={busyRow} onClick={() => void action(ticket,"release")}>Release</button>}
            {mine && active.has(ticket.status) && <button className={styles.secondary} disabled={busyRow} onClick={() => void action(ticket,"unresolved")}>Cannot resolve</button>}
          </div>
        </article>;
      })}
    </section>
    <section className={styles.section} aria-label="Application review tickets">
      <div className={styles.heading}><h2>Review & application tickets</h2><span>{desk?.reviewTickets.length ?? 0} open</span></div>
      <p className={styles.help}>These are your assigned AE tickets ready for review or application. The Application Queue holds the approved résumé, answer evidence, and submission proof controls.</p>
      {desk && !desk.reviewTickets.length && <p>No assigned tickets are waiting for review or application.</p>}
      <div className={styles.reviewList}>{desk?.reviewTickets.map(ticket => <article className={styles.review} key={ticket.application_id}>
        <div><strong>{ticket.candidate_name}</strong><span>{ticket.app_number ? `A#${ticket.app_number}` : "Application"} · {ticket.job_title} · {ticket.company_name}</span></div>
        <Link href={`/application-queue?applicationId=${encodeURIComponent(ticket.application_id)}`}>
          {ticket.ae_stage === "ready_for_review" ? "Review application" : "Open to apply"}</Link>
      </article>)}</div>
    </section>
  </main>;
}
