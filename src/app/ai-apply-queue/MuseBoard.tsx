"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  GRUNTER_STAGE, MUSE_NUMBERS, MUSE_STAGE, museInstructions, museTicketState,
  type MuseQueueData, type MuseTicket,
} from "@/lib/museQueue";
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
  // "all", "free", "1", "2" or "3".
  const [filter, setFilter] = useState("all");
  const [copied, setCopied] = useState(false);
  const working = useRef(false);
  const grunter = view === "grunter";

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/muse-queue?view=${view}`, { cache: "no-store" });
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
    .filter(ticket => grunter || filter === "all" || String(ticket.claimedBy ?? "free") === filter)
    .sort((first, second) => stateOrder[museTicketState(first)] - stateOrder[museTicketState(second)]);
  const needsAnswer = tickets.filter(ticket => museTicketState(ticket) === "needs_answer").length;
  const free = (data?.tickets ?? []).filter(ticket => !ticket.claimedBy).length;

  return <main className={`app-queue-page ${styles.page}`}>
    <header className={styles.header}>
      <div>
        <h1>{grunter ? "Grunter Apply Queue" : "Muse Apply Queue"}</h1>
        <small className={styles.updated}>{grunter
          ? "LinkedIn Easy Apply jobs and tickets Muse could not finish. Open the job, apply, then press Mark applied."
          : "Reviewed tickets arrive here by themselves. Muse claims any free one. You answer its questions."}</small>
      </div>
      <QueueSwitcher current={grunter ? "/ai-apply-queue/grunter" : "/ai-apply-queue/muse"} />
    </header>
    {error && <p className="alert alert-error" role="alert">{error}</p>}
    {message && <p className={styles.resetSummary} role="status">{message}</p>}

    {!grunter && data && <section aria-label="Start Muse" className={styles.panel} style={{ padding: "1rem" }}>
      <details>
        <summary><strong>Start Muse</strong> (paste this into your lead Muse once)</summary>
        <button type="button" className={styles.control} onClick={() => {
          void navigator.clipboard.writeText(museInstructions(window.location.origin))
            .then(() => setCopied(true)).catch(() => setError("Copy failed. Select the text and copy it."));
        }}>{copied ? "Copied" : "Copy instructions"}</button>
        <pre style={{ whiteSpace: "pre-wrap" }}>{museInstructions(window.location.origin)}</pre>
      </details>
    </section>}

    <section aria-label="Tickets" className={styles.panel} style={{ padding: "1rem" }} aria-busy={!data}>
      <div className={styles.viewBar}>
        {!grunter && <label>Show <select className="input" style={{ width: "auto" }} value={filter} onChange={event => setFilter(event.target.value)}>
          <option value="all">All tickets</option>
          <option value="free">Free ({free})</option>
          {MUSE_NUMBERS.map(number => <option key={number} value={number}>Claimed by Muse {number}</option>)}
        </select></label>}
        <small className={styles.updated}>{tickets.length} {tickets.length === 1 ? "ticket" : "tickets"}{needsAnswer ? `, ${needsAnswer} waiting for your answer` : ""}</small>
      </div>
      {!data && !error && <p className={styles.empty} role="status">Loading tickets…</p>}
      {data && tickets.length === 0 && <p className={styles.empty} role="status">{grunter ? "Nothing to apply by hand." : "No tickets are with Muse."}</p>}
      {tickets.length > 0 && <div className={styles.scroll}><table className={styles.table}>
        <thead><tr><th scope="col">Candidate / ticket</th><th scope="col">Job</th><th scope="col">{grunter ? "Why it is stuck" : "Status and questions"}</th><th scope="col">Actions</th></tr></thead>
        <tbody>{tickets.map(ticket => {
          const state = museTicketState(ticket);
          const viewer = data?.viewerMuse ?? null;
          // Staff may act on a free ticket. A claimed ticket belongs to its worker until released.
          const mayAct = grunter || (ticket.claimedBy ? ticket.claimedBy === viewer : !viewer);
          return <tr key={ticket.id}>
            <td data-label="Candidate / ticket"><Link className={styles.name} href={`/candidates/${ticket.candidateId}`}>{ticket.candidateName}</Link>
              <small className={styles.line}><Link className={styles.textLink} href={`/application-queue?applicationId=${ticket.id}`}>{ticket.appNumber ? `A#${ticket.appNumber}` : "Open ticket"}</Link>
                {!grunter && <>{" · "}<strong>{ticket.claimedBy ? `Claimed by Muse ${ticket.claimedBy}` : "Free"}</strong></>}</small>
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
              {grunter ? <p>{ticket.stage === GRUNTER_STAGE ? ticket.stuckReason || "No reason was saved." : "LinkedIn Easy Apply. A person has to apply."}</p> : <strong>{state === "waiting" ? (ticket.claimedBy ? "Muse is working on it" : "Waiting to be claimed") : stateLabels[state]}</strong>}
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
                  <TextAction label="Send to Grunter queue" prompt="Why can Muse not finish this?" submit="Send to Grunter" disabled={busy}
                    onSubmit={reason => post({ action: "move", applicationId: ticket.id, to: GRUNTER_STAGE, reason }, "Sent to the Grunter Apply Queue.")} /></>}
                </>}
              {mayAct && <>
              <button type="button" className={styles.control} disabled={busy} onClick={() => uploadProof(ticket)}>{ticket.hasProof ? "Replace proof" : "Upload proof"}</button>
              <button type="button" className="btn-primary btn-compact" disabled={busy || (!grunter && !ticket.hasProof)}
                title={!grunter && !ticket.hasProof ? "Upload proof first" : "Moves the ticket to AE Applied"} onClick={() => markApplied(ticket)}>Mark applied</button>
              {ticket.stage !== "ready_for_application" && <button type="button" className={styles.control} disabled={busy} onClick={() => void post(
                { action: "move", applicationId: ticket.id, to: "ready_for_application" },
                "Moved to Ready for AE Application. To have a worker try it now, press Reset on it in AI Apply workers.")}>Back to AI Apply</button>}
              </>}
            </div></td>
          </tr>;
        })}</tbody>
      </table></div>}
    </section>
  </main>;
}
