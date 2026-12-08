"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { safeActivityUrl } from "@/lib/candidateActivity";
import styles from "./queue.module.css";

interface TicketProof {
  id: string;
  file_url: string;
  file_type: string;
  uploaded_at: string;
}

const proofTypes = ["image/png", "image/jpeg", "image/webp", "application/pdf"];

async function ticketProofs(applicationId: string, signal?: AbortSignal): Promise<TicketProof[]> {
  const response = await fetch(`/api/applications/${encodeURIComponent(applicationId)}/proof`, {cache:"no-store", signal});
  if (!response.ok) throw new Error("Could not load this ticket’s proof attachments.");
  return response.json();
}

export function RecordedProof({ applicationId, proofId }: { applicationId: string; proofId: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  async function find() {
    setChecking(true); setError("");
    try {
      const proof = (await ticketProofs(applicationId)).find(p => p.id === proofId);
      const href = safeActivityUrl(proof?.file_url);
      if (!href) throw new Error("This proof attachment is unavailable.");
      setUrl(href);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load the proof."); }
    finally { setChecking(false); }
  }
  return <>{url ? <a href={url} className={styles.textLink} target="_blank" rel="noopener noreferrer">Open verified attachment</a> :
    <button type="button" className={styles.control} disabled={checking} onClick={() => void find()}>View ticket proof</button>}
    {error && <p role="alert">{error}</p>}</>;
}

export function SubmissionProofForm({ applicationId, runId, attemptId, startedAt, onRecorded }: {
  applicationId:string; runId:string; attemptId:string; startedAt:string; onRecorded:(message:string)=>void;
}) {
  const [proofs, setProofs] = useState<TicketProof[]>([]);
  const [proofId, setProofId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [checked, setChecked] = useState(false);
  const [recorded, setRecorded] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const uploadInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    ticketProofs(applicationId, controller.signal).then(rows => {
      if (!controller.signal.aborted) setProofs(rows.filter(p => Date.parse(p.uploaded_at) >= Date.parse(startedAt) &&
        proofTypes.includes(p.file_type) && safeActivityUrl(p.file_url)));
    }).catch(() => { if (!controller.signal.aborted) setError("Could not load existing attachments. You can upload a receipt below."); });
    return () => controller.abort();
  }, [applicationId, startedAt]);
  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || !checked || (!file && !proofId)) return;
    const evidence = new FormData(event.currentTarget);
    const date = String(evidence.get("date") || "");
    const time = String(evidence.get("time") || "");
    if (time && !date) { setError("Enter the submission date shown on the receipt."); return; }
    const submittedAt = date && time ? date + "T" + time + "Z" : date || null;
    lock.current = true; setBusy(true); setError("");
    try {
      let selected = proofId;
      if (file) {
        if (!proofTypes.includes(file.type) || file.size > 10 * 1024 * 1024 || file.size === 0) {
          throw new Error("Choose a PNG, JPEG, WebP or PDF file up to 10 MB.");
        }
        const data = new FormData();
        data.append("file", file);
        const response = await fetch(`/api/applications/${encodeURIComponent(applicationId)}/proof`, {method:"POST", body:data});
        const proof = await response.json();
        if (!response.ok || typeof proof.id !== "string") throw new Error(proof.error || "Could not attach this proof.");
        selected = proof.id;
        setProofs(rows => [proof, ...rows.filter(p => p.id !== selected)]); setProofId(selected); setFile(null);
        if (uploadInput.current) uploadInput.current.value = "";
      }
      const response = await fetch(`/api/ai-apply-queue/runs/${encodeURIComponent(runId)}/confirm-submission`, {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({attemptId, proofId:selected, submittedAt, confirmWorkerSubmission:true}),
      });
      const result = await response.json();
      if (!response.ok || result.status !== "submitted" || result.requestId !== runId || result.attemptId !== attemptId) {
        throw new Error(result.error || "Refresh this run to check the submission status.");
      }
      const message = "Worker submission verified. This application is now AE Applied.";
      setRecorded(message); onRecorded(message);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not confirm the submission. Refresh the run before trying again."); }
    finally { lock.current = false; setBusy(false); }
  }
  const selectedUrl = safeActivityUrl(proofs.find(p => p.id === proofId)?.file_url);
  if (recorded) return <p role="status">{recorded}</p>;
  return <form className={styles.proofForm} onSubmit={confirm}>
    <p>Check the employer’s confirmation for this candidate and posting. Attach evidence that the worker’s attempt was received.</p>
    {!!proofs.length && <label>Existing ticket proof<select className="input" value={proofId} disabled={busy} onChange={event => {
      setProofId(event.target.value); setFile(null); setChecked(false);
      if (uploadInput.current) uploadInput.current.value = "";
    }}><option value="">Select an attachment</option>{proofs.map(p => <option key={p.id} value={p.id}>
      {new Date(p.uploaded_at).toLocaleString()} · {p.file_type}</option>)}</select></label>}
    {selectedUrl && <a className={styles.textLink} href={selectedUrl} target="_blank" rel="noopener noreferrer">View selected attachment</a>}
    <label>Upload confirmation (PNG, JPEG, WebP or PDF, up to 10 MB)<input ref={uploadInput} type="file" accept={proofTypes.join(",")} disabled={busy}
      onChange={event => { setFile(event.target.files?.[0] || null); setProofId(""); setChecked(false); }} /></label>
    <label>Submission date on the receipt (optional, UTC)<input className="input" type="date" name="date" disabled={busy} /></label>
    <label>Submission time on the receipt (optional, UTC)<input className="input" type="time" name="time" step="1" disabled={busy} /></label>
    <label className={styles.proofAttestation}><input type="checkbox" checked={checked} disabled={busy}
      onChange={event => setChecked(event.target.checked)} />I verified that this evidence confirms the worker’s submission for this candidate and job.</label>
    {error && <p role="alert">{error}</p>}
    <button className={styles.control} disabled={busy || !checked || (!proofId && !file)}>
      {busy ? "Recording verification…" : "Confirm worker submission and record AE Applied"}</button>
  </form>;
}
