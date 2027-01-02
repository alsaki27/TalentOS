"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { BankQuestion } from "@/lib/questionBank";
import styles from "../page.module.css";

type Data = {
  candidates: { id: string; name: string }[]; canApprove: boolean; ready: boolean;
  questions: BankQuestion[]; selfIdentify: BankQuestion[]; total: number; page: number; pageSize: number;
};
const kinds = { text: "Text", boolean: "Yes or No", integer: "Whole number", date: "Date" } as const;

export default function QuestionBankPage() {
  const [data, setData] = useState<Data | null>(null);
  const [candidateId, setCandidateId] = useState("");
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    const search = candidateId ? `?candidateId=${encodeURIComponent(candidateId)}&page=${page}` : "";
    try {
      const response = await fetch(`/api/ae-assist/question-bank${search}`, { cache: "no-store", signal });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load questions.");
      setData(body);
      setError("");
    } catch (cause) {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : "Could not load questions.");
    }
  }, [candidateId, page]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return <main className={styles.page}>
    <header className={styles.header}>
      <div><p className={styles.eyebrow}>AI Apply Queue</p><h1>Question bank</h1>
        <p>Questions that application forms ask and this candidate has no saved answer for, most asked first. Answer only what you know from the candidate or their documents.</p></div>
      <div className={styles.links}><Link href="/ae-assist">AE assist desk</Link></div>
    </header>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    <label>Candidate{" "}
      <select value={candidateId} onChange={event => {
        setCandidateId(event.target.value); setPage(1); setNotice("");
        setData(current => current && { ...current, questions: [], selfIdentify: [], total: 0 });
      }}>
        <option value="">Choose a candidate</option>
        {data?.candidates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
    {data && candidateId && <section className={styles.section} aria-label="Unanswered questions">
      <div className={styles.heading}><h2>Unanswered</h2><span>{data.total} questions</span></div>
      {!data.canApprove && <p className={styles.help}>Your answers are saved as drafts. A manager approves them on the candidate profile before they are used.</p>}
      {!data.ready && <p>The question bank is not set up yet.</p>}
      {data.ready && !data.total && <p>No unanswered questions.</p>}
      {data.questions.map(question => <Question key={`${candidateId}:${question.id}`} candidateId={candidateId}
        question={question} canApprove={data.canApprove} onSaved={message => { setNotice(message); void load(); }} />)}
      {pages > 1 && <div className={styles.actions}>
        <button type="button" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>Previous</button>
        <span>Page {data.page} of {pages}</span>
        <button type="button" disabled={data.page >= pages} onClick={() => setPage(data.page + 1)}>Next</button>
      </div>}
    </section>}
    {data && candidateId && data.selfIdentify.length > 0 && <section className={styles.section} aria-label="Self-identification">
      <div className={styles.heading}><h2>Self-identification</h2></div>
      <p className={styles.help}>The candidate must answer these personally. Do not answer for them. Their own answers are recorded on the{" "}
        <Link href={`/candidates/${candidateId}`}>candidate profile</Link>.</p>
      <ul>{data.selfIdentify.map(question => <li key={question.id}>{question.question}</li>)}</ul>
    </section>}
  </main>;
}

function Question({ candidateId, question, canApprove, onSaved }: {
  candidateId: string; question: BankQuestion; canApprove: boolean; onSaved: (message: string) => void;
}) {
  const [kind, setKind] = useState<keyof typeof kinds>(
    /^(?:are|do|does|did|will|would|can|could|have|has|is)\b/i.test(question.question) ? "boolean" : "text");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const options = question.choices.length ? question.choices : kind === "boolean" ? ["Yes", "No"] : null;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || !value.trim()) return;
    setBusy(true);
    setError("");
    try {
      const typed = question.choices.length ? value
        : kind === "boolean" ? value === "Yes" : kind === "integer" ? Number(value) : value;
      const response = await fetch("/api/ae-assist/question-bank", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ candidateId, questionId: question.id, valueKind: kind, value: typed }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not save the answer.");
      onSaved(body.approved ? "Answer approved." : "Draft saved for manager review.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the answer.");
    } finally {
      setBusy(false);
    }
  }

  return <form className={styles.ticket} onSubmit={save}>
    <strong>{question.question}</strong>
    <p className={styles.meta}>Asked on {question.forms} forms</p>
    <div className={styles.actions}>
      {!question.choices.length && <select aria-label="Answer type" value={kind}
        onChange={event => { setKind(event.target.value as keyof typeof kinds); setValue(""); }}>
        {Object.entries(kinds).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>}
      {options
        ? <select aria-label={`Answer to ${question.question}`} value={value} onChange={event => setValue(event.target.value)}>
          <option value="">Choose an answer</option>
          {options.map(option => <option key={option} value={option}>{option}</option>)}
        </select>
        : <input aria-label={`Answer to ${question.question}`} value={value} maxLength={1500}
          type={kind === "date" ? "date" : kind === "integer" ? "number" : "text"}
          onChange={event => setValue(event.target.value)} />}
      <button type="submit" disabled={busy || !value.trim()}>{canApprove ? "Save and approve" : "Save for review"}</button>
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
  </form>;
}
