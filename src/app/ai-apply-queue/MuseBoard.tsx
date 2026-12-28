"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  GRUNTER_STAGE, MUSE_NUMBERS, MUSE_STAGE, museInstructions, museTicketState,
  type MuseQueueData, type MuseTicket,
} from "@/lib/museQueue";
import { QueueSwitcher } from "./QueueSwitcher";
import styles from "./queue.module.css";

const stateLabels = { needs_answer: "Needs answer", answered: "Answered", waiting: "Waiting for Muse" } as const;
const stateOrder = { answered: 0, waiting: 1, needs_answer: 2 } as const;

async function jsonRequest(url: string, method: string, body: unknown) {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "That did not work. Please try again.");
  return data;
}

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

export function MuseBoard({ view }: { view: "muse" | "grunter" }) {
  const [data, setData] = useState<MuseQueueData | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  // "all", "1", "2", "3" or "none". Null until the first load picks the signed-in Muse.
  const [filter, setFilter] = useState<string | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const working = useRef(false);
  const grunter = view === "grunter";

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/muse-queue?view=${view}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load the queue.");
      setData(body);
      setFilter(current => {
        if (current) return current;
        const asked = new URLSearchParams(window.location.search).get("muse");
        return asked && ["1", "2", "3"].includes(asked) ? asked : body.viewerMuse ? String(body.viewerMuse) : "all";
      });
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

  async function run(action: () => Promise<string>) {
    if (working.current) return false;
    working.current = true;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const done = await action();
      await load();
      setMessage(done);
      return true;
    } catch (cause) {
      await load();
      setError(cause instanceof Error ? cause.message : "That did not work.");
      return false;
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  const post = (body: Record<string, unknown>, done: string) => run(async () => {
    await jsonRequest("/api/muse-queue", "POST", body);
    return done;
  });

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
      });
    };
    input.click();
  }

  const markApplied = (ticket: MuseTicket) => {
    if (!window.confirm(`Mark ${ticket.candidateName}'s application to ${ticket.company ?? "this company"} as applied?`)) return;
    void run(async () => {
      await jsonRequest(`/api/applications/${ticket.id}`, "PATCH", { ae_stage: "applied" });
      return "Marked AE Applied.";
    });
  };

  const tickets = (data?.tickets ?? [])
    .filter(ticket => !filter || filter === "all" || String(ticket.museNumber ?? "none") === filter)
    .sort((first, second) => stateOrder[museTicketState(first)] - stateOrder[museTicketState(second)]);
  const needsAnswer = tickets.filter(ticket => museTicketState(ticket) === "needs_answer").length;

  return <main className={`app-queue-page ${styles.page}`}>
    <header className={styles.header}>
      <div>
        <h1>{grunter ? "Grunter Apply Queue" : "Muse Apply Queue"}</h1>
        <small className={styles.updated}>{grunter
          ? "LinkedIn Easy Apply jobs and tickets Muse could not finish. Open the job, apply, then press Mark applied."
          : "1. Choose a Muse for each candidate. 2. Send their ready tickets. 3. Answer any questions Muse asks."}</small>
      </div>
      <QueueSwitcher current={grunter ? "/ai-apply-queue/grunter" : "/ai-apply-queue/muse"} />
    </header>
    {error && <p className="alert alert-error" role="alert">{error}</p>}
    {message && <p className={styles.resetSummary} role="status">{message}</p>}

    {!grunter && data && <section aria-label="Choose a Muse for each candidate" className={styles.panel} style={{ padding: "1rem" }}>
      <details open={!data.viewerMuse}>
        <summary><strong>Which Muse applies for each candidate</strong></summary>
        {data.candidates.length === 0 && <p className={styles.empty}>No candidate has a ticket in Ready for AE Application.</p>}
        {data.candidates.length > 0 && <div className={styles.scroll}><table className={styles.table}>
          <thead><tr><th scope="col">Candidate</th><th scope="col">Muse</th><th scope="col">Ready tickets</th><th scope="col">With Muse</th><th scope="col"><span className="sr-only">Send</span></th></tr></thead>
          <tbody>{data.candidates.map(candidate => <tr key={candidate.id}>
            <td data-label="Candidate"><Link className={styles.name} href={`/candidates/${candidate.id}`}>{candidate.name}</Link></td>
            <td data-label="Muse"><select className="input" style={{ width: "auto" }} aria-label={`Muse for ${candidate.name}`} disabled={busy}
              value={candidate.museNumber ?? ""} onChange={event => void post(
                { action: "assign", candidateId: candidate.id, muse: event.target.value ? Number(event.target.value) : null },
                event.target.value ? `${candidate.name} now goes to Muse ${event.target.value}.` : `${candidate.name} has no Muse now.`)}>
              <option value="">Not chosen</option>
              {MUSE_NUMBERS.map(number => <option key={number} value={number}>Muse {number}</option>)}
            </select></td>
            <td data-label="Ready tickets">{candidate.readyCount}</td>
            <td data-label="With Muse">{candidate.museCount}</td>
            <td><button type="button" className={styles.control} disabled={busy || !candidate.museNumber || !candidate.readyCount}
              title={candidate.museNumber ? "Moves up to 25 of the newest ready tickets" : "Choose a Muse first"}
              onClick={() => {
                if (!window.confirm(`Send up to 25 ready tickets for ${candidate.name} to Muse ${candidate.museNumber}?`)) return;
                void run(async () => {
                  const result = await jsonRequest("/api/muse-queue", "POST", { action: "send_candidate", candidateId: candidate.id });
                  return `${result.sent} sent to Muse ${candidate.museNumber}.` +
                    (result.skipped.length ? ` ${result.skipped.length} not sent. ${result.skipped.join(" ")}` : "");
                });
              }}>Send to Muse</button></td>
          </tr>)}</tbody>
        </table></div>}
      </details>
      <details style={{ marginTop: ".75rem" }}>
        <summary><strong>Start each Muse</strong> (paste its task once)</summary>
        {MUSE_NUMBERS.map(number => <div key={number} style={{ marginTop: ".6rem" }}>
          <button type="button" className={styles.control} onClick={() => {
            void navigator.clipboard.writeText(museInstructions(number, window.location.origin))
              .then(() => setCopied(number)).catch(() => setError("Copy failed. Select the text and copy it."));
          }}>{copied === number ? "Copied" : `Copy task for Muse ${number}`}</button>
          <details><summary>Show the text</summary><pre style={{ whiteSpace: "pre-wrap" }}>{museInstructions(number, window.location.origin)}</pre></details>
        </div>)}
      </details>
    </section>}

    <section aria-label="Tickets" className={styles.panel} style={{ padding: "1rem" }} aria-busy={!data}>
      <div className={styles.viewBar}>
        <label>Show <select className="input" style={{ width: "auto" }} value={filter ?? "all"} onChange={event => setFilter(event.target.value)}>
          <option value="all">All Muses</option>
          {MUSE_NUMBERS.map(number => <option key={number} value={number}>Muse {number}</option>)}
          <option value="none">No Muse chosen</option>
        </select></label>
        <small className={styles.updated}>{tickets.length} {tickets.length === 1 ? "ticket" : "tickets"}{needsAnswer ? `, ${needsAnswer} waiting for your answer` : ""}</small>
      </div>
      {!data && !error && <p className={styles.empty} role="status">Loading tickets…</p>}
      {data && tickets.length === 0 && <p className={styles.empty} role="status">{grunter ? "Nothing to apply by hand." : "No tickets are with Muse."}</p>}
      {tickets.length > 0 && <div className={styles.scroll}><table className={styles.table}>
        <thead><tr><th scope="col">Candidate / ticket</th><th scope="col">Job</th><th scope="col">{grunter ? "Why it is stuck" : "Status and questions"}</th><th scope="col">Actions</th></tr></thead>
        <tbody>{tickets.map(ticket => {
          const state = museTicketState(ticket);
          return <tr key={ticket.id}>
            <td data-label="Candidate / ticket"><Link className={styles.name} href={`/candidates/${ticket.candidateId}`}>{ticket.candidateName}</Link>
              <small className={styles.line}><Link className={styles.textLink} href={`/application-queue?applicationId=${ticket.id}`}>{ticket.appNumber ? `A#${ticket.appNumber}` : "Open ticket"}</Link>
                {" · "}{ticket.museNumber ? `Muse ${ticket.museNumber}` : "No Muse chosen"}</small>
            </td>
            <td data-label="Job"><strong>{ticket.jobTitle || "Job unavailable"}</strong>
              <small className={styles.line}>{ticket.company}</small>
              {ticket.applyUrl && /^https?:\/\//i.test(ticket.applyUrl) && <small className={styles.line}>
                <a className={styles.textLink} href={ticket.applyUrl} target="_blank" rel="noreferrer">Open job page</a></small>}
              <small className={styles.line}>{ticket.resumeExportId
                ? <a className={styles.textLink} href={`/api/applications/${ticket.id}/resume-exports/${ticket.resumeExportId}/download`}>Download approved résumé</a>
                : "No approved résumé PDF"}</small>
            </td>
            <td data-label={grunter ? "Why it is stuck" : "Status and questions"}>
              {grunter ? <p>{ticket.stage === GRUNTER_STAGE ? ticket.stuckReason || "No reason was saved." : "LinkedIn Easy Apply. A person has to apply."}</p> : <strong>{stateLabels[state]}</strong>}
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
              <Link className={styles.control} href={`/application-queue?applicationId=${ticket.id}`}>Open in App Queue</Link>
              {grunter
                ? !ticket.easyApply && <button type="button" className={styles.control} disabled={busy} onClick={() => void post(
                    { action: "move", applicationId: ticket.id, to: MUSE_STAGE }, "Sent back to Muse.")}>Retry with Muse</button>
                : <>
                  <TextAction label="Ask a question" prompt="Exact question from the form" submit="Ask" disabled={busy}
                    onSubmit={question => post({ action: "ask", applicationId: ticket.id, question }, "Question saved for staff.")} />
                  <TextAction label="Send to Grunter queue" prompt="Why can Muse not finish this?" submit="Send to Grunter" disabled={busy}
                    onSubmit={reason => post({ action: "move", applicationId: ticket.id, to: GRUNTER_STAGE, reason }, "Sent to the Grunter Apply Queue.")} />
                </>}
              <button type="button" className={styles.control} disabled={busy} onClick={() => uploadProof(ticket)}>{ticket.hasProof ? "Replace proof" : "Upload proof"}</button>
              <button type="button" className="btn-primary btn-compact" disabled={busy || (!grunter && !ticket.hasProof)}
                title={!grunter && !ticket.hasProof ? "Upload proof first" : "Moves the ticket to AE Applied"} onClick={() => markApplied(ticket)}>Mark applied</button>
              {ticket.stage !== "ready_for_application" && <button type="button" className={styles.control} disabled={busy} onClick={() => void post(
                { action: "move", applicationId: ticket.id, to: "ready_for_application" },
                "Moved to Ready for AE Application. To have a worker try it now, press Reset on it in AI Apply workers.")}>Back to AI Apply</button>}
            </div></td>
          </tr>;
        })}</tbody>
      </table></div>}
    </section>
  </main>;
}
