"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, CircleCheck, RefreshCw, X } from "lucide-react";
import { formatApplicationFactValue } from "@/lib/candidateApplicationFacts";
import { fieldTypeLabel, submissionAnswer } from "@/lib/submissionAnswer";
import type { SubmissionRecord, SubmissionResolution } from "@/lib/submissionRecords";
import { ExistingAnswerDialog, type ExistingAnswer } from "./ExistingAnswerDialog";
import styles from "./CandidateSubmissionRecords.module.css";

const filters = { all: "All", pending: "Pending", verified: "Verified" };
const pageSize = 25;
function date(value: string) { return new Date(value).toLocaleString(); }

interface Props {
  candidateId: string;
  canManageKeys: boolean;
  canReview: boolean;
}

export function CandidateSubmissionRecords({ candidateId, canManageKeys, canReview }: Props) {
  const endpoint = `/api/candidates/${candidateId}/submission-records`;
  const [records, setRecords] = useState<SubmissionRecord[]>([]);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [confirmId, setConfirmId] = useState("");
  const [conflict, setConflict] = useState<{ recordId: string; answer: ExistingAnswer } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setConfirmId("");
    const params = new URLSearchParams({ q: query, status, page: String(page), pageSize: String(pageSize) });
    fetch(`${endpoint}?${params}`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load submission records.");
        if (controller.signal.aborted) return;
        const last = Math.max(1, Math.ceil(data.total / pageSize));
        if (page > last) { setPage(last); return; }
        setRecords(data.records);
        setTotal(data.total);
      })
      .catch(e => {
        if (!controller.signal.aborted) { setRecords([]); setError(e.message); }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [endpoint, query, status, page, version]);

  async function review(recordId: string, action: "approve" | "reject", resolution?: SubmissionResolution) {
    if (busy) return;
    setBusy(recordId);
    setNotice("");
    setError("");
    try {
      const response = await fetch(endpoint, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recordId, action, ...(resolution ? { resolution } : {}) }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Review failed. Refresh and try again.");
      if (body.result === "exists") {
        // Nothing was saved yet: ask how to resolve before anything changes.
        const { result: _result, ...answer } = body;
        setConflict({ recordId, answer });
        return;
      }
      setConflict(null);
      setNotice(action === "reject" ? "Entry removed. Its duplicates are hidden and the raw history is kept."
        : body.result === "kept" ? "Kept the existing answer. This entry was removed from the list."
        : resolution === "overlap" ? "Replaced the existing answer. Saved in Application Readiness and Answers."
        : resolution === "keep_both" ? "Saved as an additional answer in Application Readiness and Answers."
        : "Verified and saved in Application Readiness and Answers.");
      setLoading(true);
      setVersion(v => v + 1);
    } catch (cause) {
      setConflict(null);
      setError(cause instanceof Error ? cause.message : "Could not review this entry.");
    } finally {
      setConfirmId("");
      setBusy("");
    }
  }

  return <section className={`card ${styles.panel}`}>
    <header className={styles.header}>
      <div>
        <h2>Submission Records</h2>
        <p>{canReview ? "Verify answers to save them in Application Readiness and Answers." : "Recorded questions and answers for this candidate."}</p>
      </div>
      <button className="btn-outline btn-sm" onClick={() => { setNotice(""); setVersion(v => v + 1); }} disabled={loading || !!busy}>
        <RefreshCw size={14} aria-hidden /> Refresh
      </button>
    </header>
    <div className={styles.toolbar}>
      <div className={styles.filters} role="group" aria-label="Review status">
        {Object.entries(filters).map(([key, title]) =>
          <button key={key} aria-pressed={key === status} disabled={!!busy}
            onClick={() => { setPage(1); setStatus(key); setNotice(""); }}>{title}</button>)}
      </div>
      <form onSubmit={e => { e.preventDefault(); setPage(1); setQuery(search.trim()); setNotice(""); }} className={styles.search}>
        <input type="search" className="input" aria-label="Search submission records" value={search}
          onChange={e => setSearch(e.target.value)} maxLength={200} placeholder="Question, answer or website" />
        <button className="btn-outline btn-sm" disabled={!!busy} type="submit">Search</button>
      </form>
    </div>
    {error && <p role="alert" className="form-error">{error}</p>}
    {notice && <p role="status" className={styles.notice}>{notice}</p>}
    {loading && !records.length ? <p role="status">Loading submission records…</p> : !records.length ? !error &&
      <div className={styles.empty}>{query ? "No matching records." : status === "verified" ? "No verified answers yet." :
        status === "pending" ? "No entries waiting for review." : "No submission records yet."}</div> : <>
      <div className={styles.note}>{total.toLocaleString()} {total === 1 ? "entry" : "entries"} · A form event does not confirm a successful application.</div>
      <ul className={styles.list} aria-busy={loading}>
        {records.map(record => {
          const { answer, draft } = submissionAnswer(record);
          const question = answer?.question || record.question;
          const label = fieldTypeLabel(record.field_type);
          const value = answer ? formatApplicationFactValue(answer.value) : "";
          return <li key={record.id} className={styles.entry} aria-busy={busy === record.id}>
            <div className={styles.content}>
              <div className={styles.meta}>
                <span className={styles.type}>{label}</span>
                <span>{record.event_type === "submit" ? "Submit event" : "Form edit"}</span>
                <span>{new URL(record.page_url).hostname}</span>
              </div>
              <h3>{question}</h3>
              <div className={styles.answer}>{value || <em>No usable answer</em>}</div>
              {!draft && answer && <p className={styles.note}>Cannot verify this entry. Check the format and the limits of 400 question and 1,500 answer characters.</p>}
              <details className={styles.details}>
                <summary>Source and details</summary>
                <dl>
                  <dt>Page</dt><dd><a href={record.page_url} target="_blank" rel="noreferrer noopener">{record.page_title || record.page_url}</a></dd>
                  <dt>Recorded by</dt><dd>{record.recorded_by_name || "Former team member"} · {record.instance_name}</dd>
                  <dt>Recorded</dt><dd>{date(record.recorded_at)} · {record.event_type}</dd>
                  <dt>Received</dt><dd>{date(record.received_at)}</dd>
                  <dt>Field</dt><dd>{record.field_type} · {record.field_key}</dd>
                  {question !== record.question && <><dt>Original label</dt><dd>{record.question}</dd></>}
                  {value !== record.answer && <><dt>Original value</dt><dd>{record.answer || "Answer cleared"}</dd></>}
                </dl>
              </details>
            </div>
            {record.approved_at ? <div className={styles.verified}>
              <strong><CircleCheck size={16} aria-hidden /> Verified</strong>
              <span>{record.approved_by_name}</span>
              <time dateTime={record.approved_at}>{date(record.approved_at)}</time>
            </div> : !canReview ? <span className={styles.note}>Pending</span> :
              confirmId === record.id ? <div className={styles.confirm}>
                <strong>Remove this entry?</strong>
                <div className={styles.actions}>
                  <button className="btn-outline btn-sm" disabled={!!busy} onClick={() => setConfirmId("")}>Cancel</button>
                  <button className={styles.remove} disabled={!!busy} onClick={() => review(record.id, "reject")}>Remove</button>
                </div>
              </div> : <div className={styles.actions}>
                <button className={styles.approve} disabled={loading || !!busy || !draft} aria-label={`Verify ${question} (${label})`}
                  title={draft ? "Verify and save answer" : "No valid answer to verify"} onClick={() => review(record.id, "approve")}>
                  <Check size={21} strokeWidth={2.6} aria-hidden />
                </button>
                <button className={styles.reject} disabled={loading || !!busy} aria-label={`Reject ${question} (${label})`}
                  title="Reject and remove entry" onClick={() => setConfirmId(record.id)}>
                  <X size={21} strokeWidth={2.6} aria-hidden />
                </button>
              </div>}
          </li>;
        })}
      </ul>
      {total > pageSize && <nav className={styles.pagination} aria-label="Submission record pages">
        <button className="btn-outline btn-sm" disabled={page === 1 || !!busy} onClick={() => setPage(p => p - 1)}>Previous</button>
        <span>Page {page} of {Math.ceil(total / pageSize)}</span>
        <button className="btn-outline btn-sm" disabled={page * pageSize >= total || !!busy} onClick={() => setPage(p => p + 1)}>Next</button>
      </nav>}
    </>}
    {canManageKeys && <Link href="/admin/extension-keys" className={styles.keys}>Manage recorder API keys</Link>}
    {conflict && <ExistingAnswerDialog answer={conflict.answer} busy={!!busy}
      onChoose={resolution => review(conflict.recordId, "approve", resolution)} onCancel={() => setConflict(null)} />}
  </section>;
}
