"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  aeQueueReason, GRUNTER_STAGE, MUSE_NUMBERS, MUSE_PROOF_REQUIRED, MUSE_STAGE, museInstructions, museTicketState, queueSummary, fromMuseTotals,
  type MuseQueueData, type MuseTicket,
} from "@/lib/museQueue";
import { HANDOVER_BLOCKERS } from "@/lib/museHandover";
import type { HandoverBatch } from "@/server/services/museHandoverService";
import { QueueSwitcher } from "./QueueSwitcher";
import styles from "./queue.module.css";

const stateLabels = { needs_answer: "Needs answer", answered: "Answered" } as const;
const stateOrder = { answered: 0, waiting: 1, needs_answer: 2 } as const;

async function jsonRequest(url: string, method: string, body: unknown) {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "That did not work. Please try again.");
  return data;
}

const skippedText = (batch: HandoverBatch) => batch.skipped.length
  ? `Skipped ${batch.skipped.reduce((total, item) => total + item.count, 0)}: ${batch.skipped.map(item => `${item.message} (${item.count})`).join(" ")}`
  : "None skipped.";

/** A button that opens one text box, for a question, an answer or a reason. */
function TextAction({ label, prompt, submit, disabled, onSubmit }: {
  label: string; prompt: string; submit: string; disabled: boolean; onSubmit: (text: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  if (!open) return <button type="button" className={styles.control} disabled={disabled} onClick={() => setOpen(true)}>{label}</button>;
  return <form style={{ display: "grid", gap: ".4rem", width: "100%" }} onSubmit={async (event: FormEvent) => {
    event.preventDefault();
    if (await onSubmit(text)) { setText(""); setOpen(false); }
  }}>
    <label>{prompt}<textarea className="input" required rows={3} value={text} autoFocus onChange={event => setText(event.target.value)} /></label>
    <span style={{ display: "flex", gap: ".4rem" }}>
      <button type="submit" className="btn-primary btn-compact" disabled={disabled || !text.trim()}>{submit}</button>
      <button type="button" className={styles.control} onClick={() => setOpen(false)}>Cancel</button>
    </span>
  </form>;
}

export function MuseBoard({ view }: { view: "muse" | "ae" }) {
  const [data, setData] = useState<MuseQueueData | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  // Stays on the row until the next action. The 15 second refresh must not hide why a save was refused.
  const [refused, setRefused] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // "all", "free", "1", "2" or "3".
  const [filter, setFilter] = useState("all");
  const [candidate, setCandidate] = useState("");
  const [copied, setCopied] = useState(false);
  const working = useRef(false);
  const ae = view === "ae";

  const load = useCallback(async () => {
    try {
      const midnight = new Date(new Date().setHours(0, 0, 0, 0)).toISOString();
      const response = await fetch(`/api/muse-queue?view=${view}&since=${encodeURIComponent(midnight)}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load the queue.");
      setData(body);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load the queue.");
    }
  }, [view]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 15000);
    return () => clearInterval(timer);
  }, [load]);

  async function run(action: () => Promise<string>, ticketId = "") {
    if (working.current) return false;
    working.current = true;
    setBusy(true);
    setMessage("");
    setError("");
    setRefused(null);
    try {
      const done = await action();
      await load();
      setMessage(done);
      return true;
    } catch (cause) {
      await load();
      const text = cause instanceof Error ? cause.message : "That did not work.";
      if (ticketId) setRefused({ id: ticketId, text });
      else setError(text);
      return false;
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  const post = (body: Record<string, unknown>, done: string) => run(async () => {
    await jsonRequest("/api/muse-queue", "POST", body);
    return done;
  }, typeof body.applicationId === "string" ? body.applicationId : "");

  function uploadProof(ticket: MuseTicket) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*,.pdf";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      void run(async () => {
        const form = new FormData();
        form.append("file", file);
        const response = await fetch(`/api/applications/${ticket.id}/proof`, { method: "POST", body: form });
        if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "Proof upload failed.");
        return "Proof uploaded.";
      }, ticket.id);
    };
    input.click();
  }

  const markApplied = (ticket: MuseTicket) => {
    if (!window.confirm(`Mark ${ticket.candidateName}'s application to ${ticket.company ?? "this company"} as applied?`)) return;
    void run(async () => {
      await jsonRequest(`/api/applications/${ticket.id}`, "PATCH", { ae_stage: "applied" });
      return "Marked AE Applied.";
    }, ticket.id);
  };

  // Anyone with a ticket here or a number today, so finished candidates can still be picked.
  const candidates = [...new Map([...(data?.tickets ?? []), ...(data?.appliedToday ?? []), ...(data?.sentToGrunterToday ?? [])]
    .map(row => [row.candidateId, row.candidateName] as const))].sort((first, second) => first[1].localeCompare(second[1]));
  const tickets = (data?.tickets ?? [])
    .filter(ticket => !candidate || ticket.candidateId === candidate)
    .filter(ticket => ae || filter === "all" || String(ticket.claimedBy ?? "free") === filter)
    .sort((first, second) => stateOrder[museTicketState(first)] - stateOrder[museTicketState(second)]);
  const summary = data ? queueSummary(data, candidate) : null;
  const numbers: [string, number][] = !summary ? [] : ae
    ? [["Waiting", summary.waiting], ["Muse got stuck", summary.stuck], ["LinkedIn Easy Apply", summary.easyApply],
      ["Other", summary.otherWaiting], ["Applied today", summary.appliedToday]]
    : [["In the queue", summary.waiting], ["Free", summary.free],
      ...MUSE_NUMBERS.map(number => [`Muse ${number} working`, summary.claimed[number]] as [string, number]),
      ["Need an answer", summary.needsAnswer], ["Applied today", summary.appliedToday], ["Sent to AEs today", summary.sentToGrunterToday]];

  const stuckIds = ae ? tickets.filter(ticket => ticket.museStuck).map(ticket => ticket.id) : [];
  const sendEligible = () => void run(async () => {
    const preview: HandoverBatch = await jsonRequest("/api/muse-queue", "POST", { action: "send_eligible", applicationIds: stuckIds });
    if (!preview.eligible.length) return `Nothing to send. ${skippedText(preview)}`;
    const one = preview.eligible.length === 1;
    if (!window.confirm(`Send ${preview.eligible.length} ${one ? "ticket" : "tickets"} to the lab worker? ${skippedText(preview)}`)) return "Nothing was sent.";
    const done: HandoverBatch = await jsonRequest("/api/muse-queue", "POST",
      { action: "send_eligible", applicationIds: stuckIds, confirm: true });
    return `Sent ${done.sent} to the lab worker. ${skippedText(done)}`;
  });

  const sent = ae && data?.fromMuse ? fromMuseTotals(data, candidate) : null;
  // Parts that are usually zero only show when they are not, so the row always adds up.
  const sentNumbers: [string, number][] = !sent ? [] : [["Received today", sent.today], ["Received in all", sent.all],
    ["Still here", sent.open], ["Applied", sent.applied],
    ...(sent.backWithMuse ? [["Back with Muse", sent.backWithMuse] as [string, number]] : []),
    ...(sent.other ? [["Closed or set aside", sent.other] as [string, number]] : [])];

  return <main className={`app-queue-page ${styles.page}`}>
    <header className={styles.header}>
      <div>
        <h1>{ae ? "Application Engineer (AE) Queue" : "Muse Apply Queue"}</h1>
        <small className={styles.updated}>{ae
          ? "Every reviewed ticket that is not with Muse. Open the job, apply, then press Mark applied."
          : "Reviewed tickets arrive here by themselves. Muse claims any free one. You answer its questions."}</small>
      </div>
      <QueueSwitcher current={ae ? "/ai-apply-queue/ae" : "/ai-apply-queue/muse"} />
    </header>
    {error && <p className="alert alert-error" role="alert">{error}</p>}
    {message && <p className={styles.resetSummary} role="status">{message}</p>}

    {!ae && data && <section aria-label="Start Muse" className={styles.panel} style={{ padding: "1rem" }}>
      <details>
        <summary><strong>Start Muse</strong> (paste this into your lead Muse once)</summary>
        <button type="button" className={styles.control} onClick={() => {
          void navigator.clipboard.writeText(museInstructions(window.location.origin))
            .then(() => setCopied(true)).catch(() => setError("Copy failed. Select the text and copy it."));
        }}>{copied ? "Copied" : "Copy instructions"}</button>
        <pre style={{ whiteSpace: "pre-wrap" }}>{museInstructions(window.location.origin)}</pre>
      </details>
    </section>}

    {summary && <section aria-label="Summary">
      <dl className={styles.stats}>{numbers.map(([label, value]) => <div key={label} className={styles.stat}>
        <dt>{label}</dt><dd>{value}</dd>
      </div>)}</dl>
      {sent && <>
        <h2 style={{ fontSize: "1rem", margin: ".5rem 0" }}>Sent by Muse</h2>
        <dl className={styles.stats}>{sentNumbers.map(([label, value]) => <div key={label} className={styles.stat}>
          <dt>{label}</dt><dd>{value}</dd>
        </div>)}</dl>
      </>}
      {ae && summary.reasons.length > 0 && <p className={styles.updated}>
        Why Muse got stuck: {summary.reasons.map(row => `${row.reason} (${row.count})`).join(", ")}
      </p>}
    </section>}

    <section aria-label="Tickets" className={styles.panel} style={{ padding: "1rem" }} aria-busy={!data}>
      <div className={styles.viewBar}>
        <label>Candidate <select className="input" style={{ width: "auto" }} value={candidate} onChange={event => setCandidate(event.target.value)}>
          <option value="">All candidates</option>
          {candidates.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        {!ae && <label>Show <select className="input" style={{ width: "auto" }} value={filter} onChange={event => setFilter(event.target.value)}>
          <option value="all">All tickets</option>
          <option value="free">Free ({summary?.free ?? 0})</option>
          {MUSE_NUMBERS.map(number => <option key={number} value={number}>Claimed by Muse {number}</option>)}
        </select></label>}
        {stuckIds.length > 0 && <button type="button" className={styles.control} disabled={busy} onClick={sendEligible}>Send eligible to lab worker</button>}
        <small className={styles.updated}>{tickets.length} {tickets.length === 1 ? "ticket" : "tickets"} shown</small>
      </div>
      {!data && !error && <p className={styles.empty} role="status">Loading tickets…</p>}
      {data && tickets.length === 0 && <p className={styles.empty} role="status">{candidate || filter !== "all" ? "No tickets match." : ae ? "Nothing waiting for an AE." : "No tickets are with Muse."}</p>}
      {tickets.length > 0 && <div className={styles.scroll}><table className={styles.table}>
        <thead><tr><th scope="col">Candidate / ticket</th><th scope="col">Job</th><th scope="col">{ae ? "Why it is here" : "Status and questions"}</th><th scope="col">Actions</th></tr></thead>
        <tbody>{tickets.map(ticket => {
          const state = museTicketState(ticket);
          const viewer = data?.viewerMuse ?? null;
          // Staff may act on a free ticket. A claimed ticket belongs to its worker until released.
          const mayAct = ae || (ticket.claimedBy ? ticket.claimedBy === viewer : !viewer);
          return <tr key={ticket.id}>
            <td data-label="Candidate / ticket"><Link className={styles.name} href={`/candidates/${ticket.candidateId}`}>{ticket.candidateName}</Link>
              <small className={styles.line}><Link className={styles.textLink} href={`/application-queue?applicationId=${ticket.id}`}>{ticket.appNumber ? `A#${ticket.appNumber}` : "Open ticket"}</Link>
                {!ae && <>{" · "}<strong>{ticket.claimedBy ? `Claimed by Muse ${ticket.claimedBy}` : "Free"}</strong></>}</small>
            </td>
            <td data-label="Job"><strong>{ticket.jobTitle || "Job unavailable"}</strong>
              <small className={styles.line}>{ticket.company}</small>
              {ticket.applyUrl && /^https?:\/\//i.test(ticket.applyUrl) && <small className={styles.line}>
                <a className={styles.textLink} href={ticket.applyUrl} target="_blank" rel="noreferrer">Open job page</a></small>}
              <small className={styles.line}>{ticket.resumeExportId
                ? <a className={styles.textLink} href={`/api/applications/${ticket.id}/resume-exports/${ticket.resumeExportId}/download`}>Download approved résumé</a>
                : "No approved résumé PDF"}</small>
            </td>
            <td data-label={ae ? "Why it is here" : "Status and questions"}>
              {ae && ticket.museStuck && <small className={styles.line}>{ticket.handedOver
                ? "Lab worker: sent. AI Apply Queue shows its progress."
                : ticket.labBlocker ? `Lab worker: ${HANDOVER_BLOCKERS[ticket.labBlocker]}`
                : ticket.labBlocker === null ? "Lab worker: can take this ticket." : ""}</small>}
              {ae ? <p>{aeQueueReason(ticket)}</p> : <strong>{state === "waiting" ? (ticket.claimedBy ? "Muse is working on it" : "Waiting to be claimed") : stateLabels[state]}</strong>}
              {ticket.questions.map(question => <div key={question.id} style={{ marginTop: ".5rem", whiteSpace: "pre-wrap" }}>
                <div>Q: {question.question}</div>
                {question.answer
                  ? <small className={styles.line}>A: {question.answer} ({question.answeredBy})</small>
                  : data?.viewerMuse
                    ? <small className={styles.line}>Waiting for a staff member.</small>
                    : <TextAction label="Answer" prompt="Your answer" submit="Save answer" disabled={busy}
                        onSubmit={answer => post({ action: "answer", questionId: question.id, answer }, "Answer saved. Muse will see it on its next check.")} />}
              </div>)}
            </td>
            <td data-label="Actions"><div className={styles.rowActions}>
              {refused?.id === ticket.id && <p className="alert alert-error" role="alert" style={{ width: "100%" }}>Not saved. {refused.text}</p>}
              <Link className={styles.control} href={`/application-queue?applicationId=${ticket.id}`}>Open in App Queue</Link>
              {ae
                ? ticket.museStuck && <>
                  {ticket.labBlocker === null && <button type="button" className={styles.control} disabled={busy} onClick={() => void post(
                    { action: "send_to_worker", applicationId: ticket.id }, "Sent to the lab worker.")}>Send to lab worker</button>}
                  {!ticket.easyApply && <button type="button" className={styles.control} disabled={busy} onClick={() => void post(
                    { action: "move", applicationId: ticket.id, to: MUSE_STAGE }, "Sent back to Muse.")}>Retry with Muse</button>}
                </>
                : <>
                  {!ticket.claimedBy && <select className="input" style={{ width: "auto" }} aria-label={`Claim A#${ticket.appNumber}`} disabled={busy} value=""
                    onChange={event => void post({ action: "claim", applicationId: ticket.id, muse: Number(event.target.value) },
                      `Claimed for Muse ${event.target.value}.`)}>
                    <option value="">Claim for…</option>
                    {MUSE_NUMBERS.map(number => <option key={number} value={number}>Muse {number}</option>)}
                  </select>}
                  {ticket.claimedBy && <button type="button" className={styles.control} disabled={busy} onClick={() => void post(
                    { action: "release", applicationId: ticket.id }, "Released. Any Muse can claim it now.")}>Release</button>}
                  {mayAct && <><TextAction label="Ask a question" prompt="Exact question from the form" submit="Ask" disabled={busy}
                    onSubmit={question => post({ action: "ask", applicationId: ticket.id, question }, "Question saved for staff.")} />
                  <TextAction label="Send to AE queue" prompt="Why can Muse not finish this?" submit="Send to AEs" disabled={busy}
                    onSubmit={reason => post({ action: "move", applicationId: ticket.id, to: GRUNTER_STAGE, reason }, "Sent to the AE queue.")} /></>}
                </>}
              {mayAct && <>
              <button type="button" className={styles.control} disabled={busy} onClick={() => uploadProof(ticket)}>{ticket.hasProof ? "Replace proof" : "Upload proof"}</button>
              <button type="button" className="btn-primary btn-compact" disabled={busy || (!ae && MUSE_PROOF_REQUIRED && !ticket.hasProof)}
                title={!ae && MUSE_PROOF_REQUIRED && !ticket.hasProof ? "Upload proof first" : "Moves the ticket to AE Applied"} onClick={() => markApplied(ticket)}>Mark applied</button>
              {ticket.stage !== "ready_for_application" && <button type="button" className={styles.control} disabled={busy} onClick={() => void post(
                { action: "move", applicationId: ticket.id, to: "ready_for_application" },
                ticket.museStuck
                  ? "Moved to Ready for AE Application. No worker takes it until you press Send to lab worker."
                  : "Moved to Ready for AE Application. To have a worker try it now, press Reset on it in AI Apply workers.")}>Back to AI Apply</button>}
              </>}
            </div></td>
          </tr>;
        })}</tbody>
      </table></div>}
    </section>
  </main>;
}
