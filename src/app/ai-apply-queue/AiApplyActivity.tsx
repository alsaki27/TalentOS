"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { aiApplyAnswerHref, aiApplyReason, aiApplyState, canRetryAiApply, type AiApplyActivity } from "@/lib/aiApplyQueueDisplay";
import styles from "./queue.module.css";

export function RunTime({ value }: { value?: string | null }) {
  if (!value) return <>—</>;
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? <>—</> : <time dateTime={value}>{date.toLocaleString(undefined, {
    year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  })}</time>;
}

export function RunBadge({ status }: { status: string }) {
  const [label, color] = aiApplyState(status);
  return <span className={`badge ${color}`}>{label}</span>;
}

interface Props {
  candidateId: string;
  applicationId: string;
  activity: AiApplyActivity | null;
  title: string;
  onReconciled?: () => void;
}

type PreviousRun = Pick<AiApplyActivity, "requestId" | "status" | "reason" | "missingQuestions" | "workerLabel"
  | "requestedByName" | "createdAt" | "startedAt" | "completedAt" | "attempt"> & {
  eventId: string;
  externalReference: string | null;
  confirmedAt: string | null;
};

function PreviousRuns({ applicationId }: { applicationId: string }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<PreviousRun[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true); setError("");
    void (async () => {
      try {
        const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
        const response = await fetch(`/api/ai-apply-queue/${encodeURIComponent(applicationId)}/history${query}`, {
          cache: "no-store", signal: controller.signal,
        });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Could not read attempt history.");
        if (controller.signal.aborted) return;
        setRows(prev => cursor ? [...prev, ...body.attempts] : body.attempts);
        setNextCursor(body.nextCursor);
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Could not read attempt history.");
      } finally { if (!controller.signal.aborted) setLoading(false); }
    })();
    return () => controller.abort();
  }, [open, applicationId, cursor, retry]);

  return <details className={styles.history} onToggle={event => {
    const isOpen = event.currentTarget.open;
    setOpen(isOpen);
    if (!isOpen) { setCursor(null); setRows([]); setNextCursor(null); setError(""); }
  }}>
    <summary>Attempt history</summary>
    {open && <>
      {rows.length > 0 && <ol>{rows.map(row => <li key={row.eventId}>
        <RunBadge status={row.status} />
        <p>{row.workerLabel || "Unassigned PC"} · {row.requestedByName || "Requester unavailable"}</p>
        <p>Requested <RunTime value={row.createdAt} />{row.startedAt && <> · Started <RunTime value={row.startedAt} /></>}
          {row.completedAt && <> · Finished <RunTime value={row.completedAt} /></>}</p>
        {row.reason && <p>{aiApplyReason(row.reason)} <code>{row.reason}</code></p>}
        {!!row.missingQuestions?.length && <ul>{row.missingQuestions.map(q => <li key={q}>{q}</li>)}</ul>}
        {row.externalReference && <p>Receipt <code>{row.externalReference}</code> · Confirmed <RunTime value={row.confirmedAt} /></p>}
      </li>)}</ol>}
      {!loading && !error && !rows.length && <p>No worker attempt has been recorded.</p>}
      {loading && <p role="status">Loading attempts…</p>}
      {error && <p role="alert">{error} <button type="button" className="btn-outline btn-sm" onClick={() => setRetry(n => n + 1)}>Retry history</button></p>}
      {!error && nextCursor && <button type="button" className="btn-outline btn-sm" disabled={loading}
        onClick={() => setCursor(nextCursor)}>Load older attempts</button>}
    </>}
  </details>;
}

export function RunDetails({ activity, candidateId, applicationId, onReconciled }: Omit<Props, "title">) {
  const [syncResult, setSyncResult] = useState("");
  const [syncing, setSyncing] = useState(false);
  const syncBusy = useRef(false);
  async function retryStageUpdate() {
    if (!activity || activity.status !== "receipt_sync_pending" || syncBusy.current) return;
    syncBusy.current = true; setSyncing(true); setSyncResult("");
    try {
      const response = await fetch(`/api/applications/${encodeURIComponent(applicationId)}/ai-apply-reconcile`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not synchronize the confirmed delivery.");
      if (data.status === "submitted") {
        setSyncResult("AE Applied recorded from the verified receipt.");
        onReconciled?.();
      } else setSyncResult("Delivery is confirmed. The AE stage still needs attention. Check the ticket’s current stage.");
    } catch (cause) { setSyncResult(cause instanceof Error ? cause.message : "Stage update failed."); }
    finally { syncBusy.current = false; setSyncing(false); }
  }
  if (!activity) return null;
  return <div className={styles.detail}>
    <div><RunBadge status={activity.status} /></div>
    {activity.reason && <div className={styles.reason}>
      <p>{aiApplyReason(activity.reason)}</p>
      <small>Recorded reason <code>{activity.reason}</code></small>
    </div>}
    {activity.status === "submission_unknown" && <p role="status">Check the employer’s record before another attempt. Automatic retry is on hold.</p>}
    {activity.status === "receipt_sync_pending" && <div>
      <p>Use the recorded receipt to retry the TalentOS stage update.</p>
      <button type="button" className="btn-outline btn-sm" disabled={syncing} onClick={() => void retryStageUpdate()}>
        {syncing ? "Updating stage…" : "Retry TalentOS stage update"}
      </button>
    </div>}
    {syncResult && <p role="status">{syncResult}</p>}
    {!!activity.missingQuestions?.length && <section>
      <h3>Questions reported by the worker</h3>
      <ul>{activity.missingQuestions.map(question => <li key={question}>
        <Link href={aiApplyAnswerHref(candidateId, applicationId, question)}>{question}</Link>
      </li>)}</ul>
    </section>}
    <dl className={styles.metadata}>
      <div><dt>Worker PC</dt><dd>{activity.workerLabel || activity.workerId || "Unassigned"}</dd></div>
      {activity.workerId && <div><dt>PC last seen</dt><dd><RunTime value={activity.workerLastSeenAt} /></dd></div>}
      <div><dt>Requested by</dt><dd>{activity.requestedByName || activity.requestedBy || "Unavailable"}</dd></div>
      <div><dt>Requested</dt><dd><RunTime value={activity.createdAt} /></dd></div>
      {activity.nextPickupAt && <div><dt>Next worker opening</dt><dd><RunTime value={activity.nextPickupAt} /></dd></div>}
      <div><dt>Started</dt><dd><RunTime value={activity.startedAt} /></dd></div>
      <div><dt>Finished</dt><dd><RunTime value={activity.completedAt} /></dd></div>
      {activity.submissionStartedAt && <div><dt>Submission attempt</dt><dd><RunTime value={activity.submissionStartedAt} /></dd></div>}
      {activity.receiptConfirmedAt && <div><dt>Delivery confirmed</dt><dd><RunTime value={activity.receiptConfirmedAt} /></dd></div>}
      {activity.receiptReference && <div><dt>{activity.receiptEvidenceType === "worker_browser" ? "Application reference seen by the worker" : "Signed provider receipt"}</dt><dd><code>{activity.receiptReference}</code></dd></div>}
      <div><dt>Worker attempts</dt><dd>{activity.attempt}</dd></div>
      {activity.requestId && <div><dt>Request ID</dt><dd><code>{activity.requestId}</code></dd></div>}
    </dl>
    <PreviousRuns applicationId={applicationId} />
  </div>;
}

export function AiApplyHandoff({ applicationId, linkedInSubmit = false, paused = false, onQueued }: {
  applicationId: string;
  linkedInSubmit?: boolean;
  paused?: boolean;
  onQueued: () => void;
}) {
  const [workers, setWorkers] = useState<{ id: string; label: string }[]>([]);
  const [workerId, setWorkerId] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);
  const requestKey = useRef<string | null>(null);
  const actionLabel = linkedInSubmit ? "Submit LinkedIn application" : "Send to AI Auto Apply";

  async function send() {
    if (paused || sending.current || sent || (workers.length > 1 && !workerId)) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      requestKey.current ??= crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join("-");
      const res = await fetch("/api/ai-apply-queue", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": requestKey.current },
        body: JSON.stringify({ applicationId, ...(workerId && { workerId }), ...(linkedInSubmit && { intent: "submit_linkedin" }) }),
      });
      const result = await res.json();
      if (!res.ok) {
        if (res.status < 500) requestKey.current = null;
        if (result.reason === "multiple_candidate_workers") {
          const pcs = await fetch(`/api/ai-apply-queue?applicationId=${encodeURIComponent(applicationId)}`, { cache: "no-store" });
          const choices = await pcs.json();
          if (!pcs.ok || !Array.isArray(choices.workers)) throw new Error(choices.error || "Could not load candidate workers.");
          setWorkers(choices.workers);
          setWorkerId(choices.workers.length === 1 ? choices.workers[0].id : "");
          if (!choices.workers.length) throw new Error("No PC is available with this candidate’s registered browser profile.");
          return;
        }
        throw new Error(result.error || (result.reason && aiApplyReason(result.reason)) || "Could not queue this ticket.");
      }
      if (result.reason || typeof result.requestId !== "string" || !result.requestId) {
        throw new Error("TalentOS did not confirm the queue request. Check AI run details.");
      }
      setSent(true);
      onQueued();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not confirm the queue request.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <div className={styles.handoff}>
    {workers.length > 1 && <label>Registered worker PC
      <select className="input" value={workerId} disabled={busy || sent} onChange={e => { setWorkerId(e.target.value); requestKey.current = null; }}>
        <option value="">Select a PC</option>
        {workers.map(worker => <option key={worker.id} value={worker.id}>{worker.label}</option>)}
      </select></label>}
    <button type="button" className="btn-primary btn-sm" disabled={paused || busy || sent || (workers.length > 1 && !workerId)} onClick={() => void send()}>
      {sent ? "Request recorded" : busy ? "Queuing…" : actionLabel}
    </button>
    {paused && <p className="muted">LinkedIn submission is paused.</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function AiApplyDialog({ title, activity, candidateId, applicationId, allowHandoff, onQueued, onReconciled }: Props & {
  allowHandoff?: boolean; onQueued?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const canHandoff = allowHandoff && (!activity || canRetryAiApply(activity.status));
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><button type="button" className="btn-compact btn-sm">
      {activity ? "AI run details" : "Send to AI Auto Apply"}
    </button></DialogTrigger>
    <DialogContent className={styles.dialog}>
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>AI Auto Apply</DialogDescription></DialogHeader>
      <RunDetails {...{ activity, candidateId, applicationId, onReconciled }} />
      {canHandoff && <AiApplyHandoff applicationId={applicationId} onQueued={() => { setOpen(false); onQueued?.(); }} />}
    </DialogContent>
  </Dialog>;
}
