"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { notifyAiApplyQueue, watchAiApplyQueue } from "@/lib/aiApplyQueueRefresh";
import { aeStuckOptions, parseAiApplyQueueFilters } from "@/lib/aiApplyQueueFilters";
import { HANDOVER_BLOCKERS } from "@/lib/museHandover";
import { aiApplyResetUnavailable } from "@/lib/aiApplyQueueDisplay";
import {
  aeQueueReason, fromMuseTotals, GRUNTER_STAGE, MUSE_STAGE, queueSummary, stuckCategory, type MuseQueueData,
} from "@/lib/museQueue";
import type { HandoverBatch } from "@/server/services/museHandoverService";
import { isAppliedTicket } from "../AiApplyActivity";
import { TextAction } from "../MuseBoard";
import { QueueLink } from "../QueueLink";
import { SavedTickets, ticketQueueHref, type QueueTicket, type TicketQueueConfig, type TicketQueueExtension } from "../TicketQueue";
import styles from "../queue.module.css";
import { Workers } from "../Workers";

const config: TicketQueueConfig = {
  base: "/ai-apply-queue/ae",
  title: "Application Engineer (AE) Queue",
  storagePrefix: "talentos:ae-queue:activity-date:",
  linkedView: "ae_history",
  views: [
    { tab: "all-activity", view: "ae_open", count: "open", label: "Open", empty: "Nothing waiting for an AE." },
    { tab: "in-progress", view: "ae_in_progress", count: "inProgress", label: "In progress", empty: "No lab worker is waiting or running on an AE ticket." },
    { tab: "needs-attention", view: "ae_attention", count: "needsAttention", label: "Needs attention", empty: "No worker run needs staff action." },
    { tab: "muse-stuck", view: "ae_stuck", count: "stuck", label: "Muse stuck", empty: "No Muse stuck tickets." },
    { tab: "applied", view: "ae_applied", count: "applied", label: "Applied", empty: "No applied tickets yet." },
  ],
};

async function jsonRequest(url: string, method: string, body: unknown) {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || "That did not work. Please try again."),
    { code: data.code as string | undefined, revision: data.resume_approval_revision as string | undefined });
  return data;
}

const skippedText = (batch: HandoverBatch) => batch.skipped.length
  ? `Skipped ${batch.skipped.reduce((total, item) => total + item.count, 0)}: ${batch.skipped.map(item => `${item.message} (${item.count})`).join(" ")}`
  : "None skipped.";

export function AeQueue() {
  return <Suspense fallback={<p className={styles.empty} role="status">Loading Application Engineer (AE) Queue…</p>}><AeQueueActivity /></Suspense>;
}

function AeQueueActivity() {
  const params = useSearchParams();
  if (params.get("tab") === "workers") {
    const filters = parseAiApplyQueueFilters(new URLSearchParams(params.toString()));
    const query = new URLSearchParams(Object.entries(filters).filter(([key, value]) => value && key !== "activityZone") as [string, string][]).toString();
    return <Workers title={config.title} navigation={<nav className={styles.tabs} aria-label={`${config.title} views`}>
      {config.views.map(item => <QueueLink key={item.tab} href={ticketQueueHref(config.base, item.tab, query)}>{item.label}</QueueLink>)}
      <QueueLink href={`${config.base}?tab=workers`} aria-current="page">Workers</QueueLink>
    </nav>} />;
  }
  return <AeTickets />;
}

function AeTickets() {
  const candidate = parseAiApplyQueueFilters(new URLSearchParams(useSearchParams().toString())).candidateId;
  const [data, setData] = useState<MuseQueueData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  // Stays on the row until the next action. A refresh must not hide why a save was refused.
  const [refused, setRefused] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [labChoice, setLabChoice] = useState<{ ticketId: string; mode: "send" | "retry";
    workers: { id: string; label: string }[]; workerId: string } | null>(null);
  const working = useRef(false);

  const load = useCallback(async () => {
    try {
      const midnight = new Date(new Date().setHours(0, 0, 0, 0)).toISOString();
      const response = await fetch(`/api/muse-queue?view=ae&summary=1&since=${encodeURIComponent(midnight)}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load the queue numbers.");
      setData(body);
      setLoadError("");
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "Could not load the queue numbers.");
    }
  }, []);

  useEffect(() => watchAiApplyQueue(load, 15000), [load]);

  async function run(action: () => Promise<string>, ticketId = "") {
    if (working.current) return false;
    working.current = true;
    setBusy(true);
    setMessage("");
    setError("");
    setRefused(null);
    try {
      setMessage(await action());
      return true;
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : "That did not work.";
      if (ticketId) setRefused({ id: ticketId, text });
      else setError(text);
      return false;
    } finally {
      working.current = false;
      setBusy(false);
      // Refreshes the rows and the numbers.
      notifyAiApplyQueue();
      void load();
    }
  }

  const post = (body: Record<string, unknown>, done: string, ticketId: string) => run(async () => {
    await jsonRequest("/api/muse-queue", "POST", body);
    return done;
  }, ticketId);

  async function chooseLabPc(ticket: QueueTicket, mode: "send" | "retry") {
    if (busy) return;
    setRefused(null);
    try {
      const response = await fetch(`/api/ai-apply-queue?applicationId=${encodeURIComponent(ticket.id)}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not list this candidate's lab PCs.");
      const workers = data.workers as { id: string; label: string }[];
      if (!workers.length) throw new Error("No eligible lab PC is registered for this candidate and job route.");
      setLabChoice({ ticketId: ticket.id, mode, workers, workerId: workers.length === 1 ? workers[0].id : "" });
    } catch (cause) {
      setRefused({ id: ticket.id, text: cause instanceof Error ? cause.message : "Could not list lab PCs." });
    }
  }

  function sendToChosenPc(ticket: QueueTicket) {
    const choice = labChoice;
    if (!choice || choice.ticketId !== ticket.id || !choice.workerId) return;
    void run(async () => {
      if (choice.mode === "send") {
        await jsonRequest("/api/muse-queue", "POST", { action: "send_to_worker", applicationId: ticket.id, workerId: choice.workerId });
      } else {
        const activity = ticket.ai_apply;
        if (!activity || aiApplyResetUnavailable({ ...ticket, ai_apply: activity })) {
          throw new Error("This worker run changed. Refresh the ticket before retrying.");
        }
        const result = await jsonRequest(`/api/ai-apply-queue/${encodeURIComponent(ticket.id)}/reset`, "POST", {
          runId: activity.requestId || activity.routingEventId || null, createdAt: activity.createdAt, workerId: choice.workerId,
        });
        if (result.reason) throw new Error(result.error || result.reason);
      }
      setLabChoice(null);
      return `${choice.mode === "send" ? "Sent" : "Retry requested"} on ${choice.workers.find(worker => worker.id === choice.workerId)?.label || "selected lab PC"}.`;
    }, ticket.id);
  }

  function uploadProof(ticket: QueueTicket) {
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

  const markApplied = (ticket: QueueTicket) => {
    if (!window.confirm(`Mark ${ticket.candidates?.name}'s application to ${ticket.jobs?.company ?? "this company"} as applied?`)) return;
    void run(async () => {
      try {
        await jsonRequest(`/api/applications/${ticket.id}`, "PATCH", { ae_stage: "applied" });
      } catch (error) {
        const { code, revision } = error as { code?: string; revision?: string };
        if (code !== "resume_release_required" || !revision) throw error;
        if (!window.confirm("The saved résumé changed since it was approved. Confirm that you reviewed the current saved résumé in Studio and submitted this application. TalentOS will approve that PDF and record AE Applied.")) throw error;
        await jsonRequest(`/api/applications/${ticket.id}`, "PATCH",
          { ae_stage: "applied", approve_resume: true, resume_approval_revision: revision });
      }
      return "Marked AE Applied.";
    }, ticket.id);
  };

  const sendEligible = (view: string, filters: string) => void run(async () => {
    const request = { action: "send_eligible", view, filters };
    const preview: HandoverBatch = await jsonRequest("/api/muse-queue", "POST", request);
    if (!preview.eligible.length) return `Nothing to send. ${preview.skipped.length ? skippedText(preview) : "No Muse stuck ticket matches."}`;
    const count = preview.eligible.length;
    if (!window.confirm(`Send ${count} ${count === 1 ? "ticket" : "tickets"} to the lab worker, from every page of these filters? ${skippedText(preview)}`)) return "Nothing was sent.";
    const done: HandoverBatch = await jsonRequest("/api/muse-queue", "POST", { ...request, confirm: true });
    return `Sent ${done.sent} to the lab worker. ${skippedText(done)}`;
  });

  const summary = data ? queueSummary(data, candidate) : null;
  const sent = data?.fromMuse ? fromMuseTotals(data, candidate) : null;
  const numbers: [string, number][] = !summary ? [] : [["Waiting", summary.waiting], ["Muse got stuck", summary.stuck],
    ["LinkedIn Easy Apply", summary.easyApply], ["Other", summary.otherWaiting], ["Applied today", summary.appliedToday]];
  // Parts that are usually zero only show when they are not, so the row always adds up.
  const sentNumbers: [string, number][] = !sent ? [] : [["Received today", sent.today], ["Received in all", sent.all],
    ["Still here", sent.open], ["Applied", sent.applied],
    ...(sent.backWithMuse ? [["Back with Muse", sent.backWithMuse] as [string, number]] : []),
    ...(sent.other ? [["Closed or set aside", sent.other] as [string, number]] : [])];
  const tiles = (rows: [string, number][]) => <dl className={styles.stats}>{rows.map(([label, value]) =>
    <div key={label} className={styles.stat}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;

  const extension: TicketQueueExtension = {
    summary: <>
      {loadError && <p className="alert alert-error" role="alert">{loadError}</p>}
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {message && <p className={styles.resetSummary} role="status">{message}</p>}
      {summary && <section aria-label="Summary">
        {tiles(numbers)}
        {sent && <><h2 style={{ fontSize: "1rem", margin: ".5rem 0" }}>Sent by Muse</h2>{tiles(sentNumbers)}</>}
        {summary.reasons.length > 0 && <p className={styles.updated}>
          Why Muse got stuck: {summary.reasons.map(row => `${row.reason} (${row.count})`).join(", ")}
        </p>}
      </section>}
    </>,
    filters: [["stuck", "Muse stuck category", aeStuckOptions]],
    toolbar: ({ view, filterQuery, disabled }) => ["ae_open", "ae_attention", "ae_stuck"].includes(view) &&
      <button type="button" className={styles.control} disabled={busy || disabled} onClick={() => sendEligible(view, filterQuery)}>
        Send eligible to lab worker</button>,
    statusHeading: "AI worker run status",
    stageColumn: {
      heading: "Application stage",
      cell: ticket => {
        const stage = ticket.effective_application_stage;
        const ae = ticket.ae;
        const label = stage === GRUNTER_STAGE ? "AE Queue · Muse stuck"
          : stage === "ready_for_application" ? "AE Queue · Ready for application"
          : stage === "applied" ? "Applied"
          : stage ? stage.replaceAll("_", " ") : "Stage unavailable";
        return <><strong>{label}</strong>
          {ae?.waitingForWorker && <small className={styles.line}>Waiting for the dedicated candidate worker</small>}
          {stage === GRUNTER_STAGE && !ae?.waitingForWorker && <small className={styles.line}>Worker handoff needs attention</small>}
        </>;
      },
    },
    jobExtra: ticket => {
      const url = ticket.jobs?.apply_url || ticket.jobs?.source_url;
      return <>
        {url && /^https?:\/\//i.test(url) && <small className={styles.line}>
          <a className={styles.textLink} href={url} target="_blank" rel="noreferrer">Open job page</a></small>}
        <small className={styles.line}>{ticket.approved_resume_export_id
          ? <a className={styles.textLink} href={`/api/applications/${ticket.id}/resume-exports/${ticket.approved_resume_export_id}/download`}>Download approved résumé</a>
          : "No approved résumé PDF"}</small>
      </>;
    },
    reasonColumn: {
      heading: "Muse stuck reason",
      cell: ticket => {
        const ae = ticket.ae;
        if (!ae) return "—";
        return <>
          {ae.museStuck ? <>
            <strong>{stuckCategory(ae.stuckReason)}</strong>
            <small className={styles.line}>{ae.stuckReason || "No reason was saved."}</small>
            {!isAppliedTicket(ticket) && <small className={styles.line}>{ae.waitingForWorker ? "Waiting for lab worker."
              : ae.handedOver ? "Lab worker: sent."
              : ae.labBlocker ? `Lab worker: ${HANDOVER_BLOCKERS[ae.labBlocker]}`
              : ae.labBlocker === null ? "Lab worker: can take this ticket." : "Lab worker: could not be checked."}</small>}
          </> : <>
            <strong>Not stuck</strong>
            {!isAppliedTicket(ticket) && <small className={styles.line}>{aeQueueReason({ ...ae, resumeExportId: ticket.approved_resume_export_id ?? null })}</small>}
          </>}
          {ae.questions.map(question => <div key={question.id} style={{ marginTop: ".5rem", whiteSpace: "pre-wrap" }}>
            <div>Q: {question.question}</div>
            {question.answer
              ? <small className={styles.line}>A: {question.answer} ({question.answeredBy})</small>
              : data?.viewerMuse
                ? <small className={styles.line}>Waiting for a staff member.</small>
                : <TextAction label="Answer" prompt="Your answer" submit="Save answer" disabled={busy}
                    onSubmit={answer => post({ action: "answer", questionId: question.id, answer }, "Answer saved.", ticket.id)} />}
          </div>)}
        </>;
      },
    },
    rowActions: ticket => {
      const ae = ticket.ae;
      const applied = isAppliedTicket(ticket);
      const stage = ticket.effective_application_stage;
      return <>
        {refused?.id === ticket.id && <p className="alert alert-error" role="alert" style={{ width: "100%" }}>Not saved. {refused.text}</p>}
        {!applied && ae?.museStuck && <>
          {ae.labBlocker === null && <button type="button" className={styles.control} disabled={busy} onClick={() => void chooseLabPc(ticket, "send")}>Send to lab PC…</button>}
          {!ae.easyApply && <button type="button" className={styles.control} disabled={busy || ae.museHeld}
            title={ae.museHeld ? "A worker has this ticket" : undefined} onClick={() => void post(
              { action: "move", applicationId: ticket.id, to: MUSE_STAGE }, "Sent back to Muse.", ticket.id)}>Retry with Muse</button>}
        </>}
        {!applied && ticket.ai_apply && aiApplyResetUnavailable({ ...ticket, ai_apply: ticket.ai_apply }) === null &&
          <button type="button" className={styles.control} disabled={busy} onClick={() => void chooseLabPc(ticket, "retry")}>Retry on lab PC…</button>}
        {labChoice?.ticketId === ticket.id && <>
          <label className={styles.line}>Lab PC
            <select value={labChoice.workerId} onChange={event => setLabChoice({ ...labChoice, workerId: event.target.value })}>
              {labChoice.workers.length > 1 && <option value="">Choose PC</option>}
              {labChoice.workers.map(worker => <option key={worker.id} value={worker.id}>{worker.label}</option>)}
            </select>
          </label>
          <button type="button" className={styles.control} disabled={busy || !labChoice.workerId} onClick={() => sendToChosenPc(ticket)}>
            {labChoice.mode === "send" ? "Send to selected PC" : "Retry on selected PC"}</button>
          <button type="button" className={styles.control} disabled={busy} onClick={() => setLabChoice(null)}>Cancel</button>
        </>}
        <button type="button" className={styles.control} disabled={busy} onClick={() => uploadProof(ticket)}>
          {ticket.proof_url ? "Replace proof" : "Upload proof"}</button>
        {!applied && <button type="button" className="btn-primary btn-compact" disabled={busy || !ae || ae.applyHeld}
          title={ae?.applyHeld ? "A worker has this ticket, or its submission is not confirmed" : "Moves the ticket to AE Applied"}
          onClick={() => markApplied(ticket)}>Mark applied</button>}
        {!applied && stage === GRUNTER_STAGE && <button type="button" className={styles.control} disabled={busy} onClick={() => void post(
          { action: "move", applicationId: ticket.id, to: "ready_for_application" }, ae?.museStuck
            ? "Back with AI Apply, still on the AE Queue. No worker takes it until you press Send to lab worker."
            : "Back with AI Apply, still on the AE Queue. To have a worker try it now, press Reset.", ticket.id)}>Back to AI Apply</button>}
        <Link className={styles.control} href={`/application-queue?applicationId=${ticket.id}`}>Open in App Queue</Link>
      </>;
    },
  };

  return <SavedTickets config={config} extension={extension} />;
}
