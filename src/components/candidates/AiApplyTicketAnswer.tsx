"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { aiApplyTicketAnswerNotice } from "@/lib/aiApplyTicketAnswerNotice";
import { aiApplyRunHref } from "@/lib/aiApplyQueueDisplay";
import { aiApplyTicketAnswerRequest } from "@/lib/aiApplyTicketAnswerRequest";
import { rawWorkerQuestionIndex } from "@/lib/aiApplyQuestionIndex";
import { APPLICATION_FACT_KINDS, type ApplicationFactValueKind } from "@/lib/candidateApplicationFacts";
import { isGlobalApplicationAnswerQuestion } from "@/lib/globalApplicationAnswers";
import { selectPendingTicketQuestion } from "@/lib/candidateAnswerNavigation";
import type { ReportedQuestionChoices } from "@/lib/applicationQuestionChoices";
import { aiApplyAnswerMatcherRequest, type AiApplyAnswerMatchSuggestion } from "@/lib/aiApplyAnswerMatcher";
import { canSaveAiApplyAnswerDraft, type AiApplyAnswerDraftPrefill } from "@/lib/aiApplyAnswerDraft";
import { isSelectablePortalChoice, PortalAnswerChoices } from "./PortalAnswerChoices";
import { clearanceGuidance, clearancePair } from "@/lib/clearancePair";

const kindLabels: Record<ApplicationFactValueKind, string> = {
  text: "Text", boolean: "Yes or No", integer: "Whole number", decimal: "Decimal number", date: "Date", option: "Exact option label",
};

type InitialAnswerData = {
  candidateId: string;
  questions: string[];
  questionIndices: number[];
  runId: string | null;
  missingQuestionChoices: ReportedQuestionChoices[];
  canApplyGlobally: boolean;
  answerMatches: AiApplyAnswerMatchSuggestion[];
};

type AiApplyTicketAnswerProps = {
  candidateId: string;
  applicationId: string;
  appNumber: number | null;
  requestedQuestion: string | null;
  initialCandidateId?: string;
  initialQuestions?: string[];
  initialQuestionIndices?: number[];
  initialRunId?: string | null;
  initialMissingQuestionChoices?: ReportedQuestionChoices[];
  initialCanApplyGlobally?: boolean;
  initialAnswerMatches?: AiApplyAnswerMatchSuggestion[];
  draftPrefill?: AiApplyAnswerDraftPrefill | null;
};

export function AiApplyTicketAnswer({ candidateId, applicationId, appNumber, requestedQuestion,
  initialCandidateId, initialQuestions, initialQuestionIndices, initialRunId, initialMissingQuestionChoices, initialCanApplyGlobally,
  initialAnswerMatches, draftPrefill,
}: AiApplyTicketAnswerProps) {
  const headingId = useId();
  const initialAnswerData = useRef<InitialAnswerData | null>(initialCandidateId !== undefined && initialQuestions !== undefined
    ? {
      candidateId: initialCandidateId, questions: initialQuestions,
      questionIndices: initialQuestionIndices?.length === initialQuestions.length
        ? initialQuestionIndices : initialQuestions.map((_, index) => index), runId: initialRunId ?? null,
      missingQuestionChoices: initialMissingQuestionChoices ?? [], canApplyGlobally: initialCanApplyGlobally === true,
      answerMatches: initialAnswerMatches ?? [],
    }
    : null);
  const hasInitialAnswerData = initialAnswerData.current !== null;
  const [questions, setQuestions] = useState<string[]>(() => initialAnswerData.current?.questions ?? []);
  const [questionIndices, setQuestionIndices] = useState<number[]>(() => initialAnswerData.current?.questionIndices ?? []);
  const [portalOptions, setPortalOptions] = useState<ReportedQuestionChoices[]>(() => initialAnswerData.current?.missingQuestionChoices ?? []);
  const [runId, setRunId] = useState<string | null>(() => initialAnswerData.current?.runId ?? null);
  const [question, setQuestion] = useState(() => selectPendingTicketQuestion(initialAnswerData.current?.questions ?? [], requestedQuestion));
  const [valueType, setValueType] = useState<ApplicationFactValueKind>("text");
  const [value, setValue] = useState("");
  const [reuseGlobally, setReuseGlobally] = useState(false);
  const [requiresCandidateConfirmation, setRequiresCandidateConfirmation] = useState(false);
  const [candidateConfirmed, setCandidateConfirmed] = useState(false);
  const [canApplyGlobally, setCanApplyGlobally] = useState(() => initialAnswerData.current?.canApplyGlobally === true);
  const [answerMatches, setAnswerMatches] = useState<AiApplyAnswerMatchSuggestion[]>(() => initialAnswerData.current?.answerMatches ?? []);
  const [loading, setLoading] = useState(() => !hasInitialAnswerData);
  const [saving, setSaving] = useState(false);
  const [askingCandidate, setAskingCandidate] = useState(false);
  const [askedRequests, setAskedRequests] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [version, setVersion] = useState(0);
  const panel = useRef<HTMLElement>(null);
  const answerField = useRef<HTMLDivElement>(null);
  const sending = useRef(false);
  const appliedDraftId = useRef<string | null>(null);
  const [editingDraft, setEditingDraft] = useState<AiApplyAnswerDraftPrefill | null>(null);
  const endpoint = `/api/applications/${encodeURIComponent(applicationId)}/ai-apply-answer`;
  const observed = portalOptions.find((item) => item.question === question);
  const globalReuseBlock = question && !isGlobalApplicationAnswerQuestion(question)
    ? "This looks like a candidate-specific question, so TalentOS will only save it for this candidate."
    : null;
  const candidateQuestionRequestKey = `${runId ?? ""}:${question}`;

  useEffect(() => {
    const controller = new AbortController();
    const initial = initialAnswerData.current;
    if (initial && version === 0) {
      setError("");
      setCanApplyGlobally(initial.canApplyGlobally);
      if (initial.candidateId !== candidateId) {
        setQuestions([]); setQuestionIndices([]); setQuestion(""); setPortalOptions([]); setRunId(null);
        setAnswerMatches([]);
        setError("The linked ticket belongs to a different candidate.");
        setLoading(false);
        return () => controller.abort();
      }
      const pending = [...initial.questions];
      setQuestions(pending);
      setQuestionIndices([...initial.questionIndices]);
      setPortalOptions([...initial.missingQuestionChoices]);
      setRunId(initial.runId);
      setAnswerMatches([...initial.answerMatches]);
      setQuestion(selectPendingTicketQuestion(pending, requestedQuestion));
      setValue(""); setValueType("text"); setReuseGlobally(false);
      setNotice(requestedQuestion && !pending.includes(requestedQuestion)
        ? "The linked question is no longer awaiting an answer." : "");
      setLoading(false);
      return () => controller.abort();
    }
    setLoading(true); setError("");
    setCanApplyGlobally(false);
    setQuestions([]); setQuestionIndices([]); setQuestion("");
    setPortalOptions([]); setRunId(null); setAnswerMatches([]);
    async function load() {
      try {
        const res = await fetch(endpoint, { signal: controller.signal, cache: "no-store" });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || "Could not read this ticket’s questions.");
        if (controller.signal.aborted) return;
        if (body.candidateId && body.candidateId !== candidateId) throw new Error("The linked ticket belongs to a different candidate.");
        const pending: string[] = body.questions;
        setQuestions(pending);
        setQuestionIndices(Array.isArray(body.questionIndices) && body.questionIndices.length === pending.length
          ? body.questionIndices : pending.map((_, index) => index));
        setPortalOptions(Array.isArray(body.missingQuestionChoices) ? body.missingQuestionChoices : []);
        setRunId(typeof body.runId === "string" ? body.runId : null);
        setAnswerMatches(Array.isArray(body.answerMatches) ? body.answerMatches : []);
        setCanApplyGlobally(body.canApplyGlobally === true);
        const selected = selectPendingTicketQuestion(pending,requestedQuestion);
        setQuestion(selected);
        setValue(""); setValueType("text"); setReuseGlobally(false);
        setNotice(requestedQuestion && !selected ? "The linked question is no longer awaiting an answer." : "");
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not read this ticket’s questions.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [candidateId, endpoint, version, requestedQuestion]);

  useEffect(() => {
    if (!draftPrefill || appliedDraftId.current === draftPrefill.id) return;
    if (!questions.includes(draftPrefill.question)) {
      setNotice("This draft's question is no longer waiting for an answer. Refresh the ticket.");
      return;
    }
    appliedDraftId.current = draftPrefill.id;
    setEditingDraft(draftPrefill);
    setQuestion(draftPrefill.question);
    setValue(draftPrefill.proposedValue);
    setValueType(draftPrefill.valueKind);
    setReuseGlobally(false);
    setRequiresCandidateConfirmation(draftPrefill.needsCandidate);
    setCandidateConfirmed(false);
    setError("");
    setNotice(draftPrefill.needsCandidate
      ? "Draft opened from approved evidence. Confirm the candidate provided this answer before saving."
      : "Draft opened from approved evidence. Review the sources and answer before saving.");
    panel.current?.scrollIntoView?.({ block: "start" });
    panel.current?.focus({ preventScroll: true });
  }, [draftPrefill, questions]);

  useEffect(() => {
    panel.current?.scrollIntoView?.({ block: "start" });
    panel.current?.focus({ preventScroll: true });
  }, [applicationId, requestedQuestion]);

  useEffect(() => {
    if (!loading && requestedQuestion && question === requestedQuestion) {
      answerField.current?.querySelector<HTMLElement>("input,select,textarea")?.focus({preventScroll:true});
    }
  },[loading,question,requestedQuestion]);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sending.current || !questions.includes(question) || !value.trim() ||
      !canSaveAiApplyAnswerDraft(requiresCandidateConfirmation, candidateConfirmed) ||
      (observed && (!runId || !isSelectablePortalChoice(observed, value)))) return;
    const answer = observed ? value : valueType === "boolean" ? value === "true" : valueType === "decimal" || valueType === "integer" ? Number(value) : value.trim();
    if (typeof answer === "number" && (!Number.isFinite(answer) || (valueType === "integer" && !Number.isSafeInteger(answer)))) {
      setError("Enter a valid number for this answer type."); return;
    }
    sending.current = true; setSaving(true); setError(""); setNotice("");
    try {
      const requestBody = aiApplyTicketAnswerRequest({ question, valueType: observed ? "option" : valueType, answer,
        ...(observed && runId ? { runId } : {}), applyGlobally: reuseGlobally }, !!observed);
      const reviewed = editingDraft?.question === question
        ? { ...requestBody, runId, answerDraftId: editingDraft.id, applyGlobally: false } : requestBody;
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reviewed) });
      const body = await res.json();
      if (!res.ok || body.approved !== true) throw new Error(body.error || "Could not approve the answer.");
      const removedIndex = questions.findIndex(q => q === question);
      setQuestions(previous => previous.filter(q => q !== question));
      setQuestionIndices(previous => previous.filter((_, index) => index !== removedIndex));
      setQuestion(""); setValue(""); setValueType("text");
      setEditingDraft(null);
      setRequiresCandidateConfirmation(false); setCandidateConfirmed(false);
      setReuseGlobally(false);
      setNotice(aiApplyTicketAnswerNotice(body, reuseGlobally));
      if (clearancePair(questions)?.includes(question)) setVersion(v => v + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not approve the answer."); }
    finally { sending.current = false; setSaving(false); }
  }

  async function reuseApprovedMatch(match: AiApplyAnswerMatchSuggestion) {
    if (sending.current || saving || !questions.includes(match.question) || match.question !== question ||
      !runId || match.workerRunId !== runId || (observed && (match.valueKind !== "option" ||
        typeof match.answer !== "string" || !isSelectablePortalChoice(observed, match.answer)))) return;
    sending.current = true; setSaving(true); setError(""); setNotice("");
    try {
      const requestBody = aiApplyAnswerMatcherRequest({ ...match, workerRunId: runId });
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody) });
      const body = await res.json();
      if (!res.ok || body.approved !== true) throw new Error(body.error || "Could not reuse the approved answer.");
      const removedIndex = questions.findIndex(item => item === match.question);
      setQuestions(previous => previous.filter(item => item !== match.question));
      setQuestionIndices(previous => previous.filter((_, index) => index !== removedIndex));
      setAnswerMatches(previous => previous.filter(item => item.question !== match.question));
      setQuestion(""); setValue(""); setValueType("text"); setReuseGlobally(false);
      setNotice(aiApplyTicketAnswerNotice(body, false));
      if (clearancePair(questions)?.includes(match.question)) setVersion(v => v + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not reuse the approved answer."); }
    finally { sending.current = false; setSaving(false); }
  }

  async function requestCandidateQuestion() {
    const questionIndex = rawWorkerQuestionIndex(questions, questionIndices, question);
    if (!runId || questionIndex === null || askingCandidate || askedRequests.includes(candidateQuestionRequestKey)) return;
    setAskingCandidate(true); setError(""); setNotice("");
    try {
      const res = await fetch(`/api/applications/${encodeURIComponent(applicationId)}/ai-apply-question`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: runId, questionIndex }),
      });
      const body = await res.json();
      if (!res.ok || body.requested !== true) throw new Error(body.error || "Could not request a candidate question draft.");
      setAskedRequests(previous => previous.includes(candidateQuestionRequestKey) ? previous : [...previous, candidateQuestionRequestKey]);
      setNotice("Candidate question draft requested for review. No email was sent.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not request a candidate question draft.");
    } finally { setAskingCandidate(false); }
  }

  return <section ref={panel} tabIndex={-1} className="card" style={{ marginBottom: 16, scrollMarginTop: 80 }} aria-labelledby={headingId}>
    <h3 id={headingId}>AI Auto Apply questions{appNumber ? ` · A#${appNumber}` : ""}</h3>
    {clearancePair(questions) && <p role="status">{clearanceGuidance}</p>}
    {loading && <p role="status">Loading questions…</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!loading && !error && questions.length === 0 && !notice && <p>No answers are pending for this ticket.</p>}
    {!loading && questions.length > 0 && <form onSubmit={save} style={{ display: "grid", gap: 10, maxWidth: 650 }}>
      <p className="muted">Answers are learned for this candidate and reused on future applications.</p>
      <label>Pending question
        <select className="input" aria-label="Pending question" value={question} required disabled={saving} onChange={e => {
          setQuestion(e.target.value); setValue(""); setValueType("text"); setReuseGlobally(false);
          setEditingDraft(null);
          setRequiresCandidateConfirmation(false); setCandidateConfirmed(false); setError(""); setNotice("");
        }}><option value="">Select a question</option>{questions.map(q => <option key={q} value={q}>{q}</option>)}</select>
      </label>
      {answerMatches.filter(match => match.question === question && !clearancePair(questions)?.includes(question)).map(match => <div key={`${match.question}:${match.sourceType}:${match.sourceQuestion}`}
        style={{ padding: 10, border: "1px solid var(--border, #d1d5db)", borderRadius: 8 }}>
        <strong>Approved answer match</strong>
        <p>{String(match.answer)} <span className="muted">· from {match.sourceType === "global_answer" ? "the approved global answer library" : "this candidate’s approved facts"}</span></p>
        <button type="button" className="btn-outline btn-sm" disabled={saving || !runId || match.workerRunId !== runId}
          onClick={() => void reuseApprovedMatch(match)}>Reuse approved answer</button>
      </div>)}
      {question && <>
        {editingDraft?.question === question && <div style={{ padding: 10, border: "1px solid var(--border, #d1d5db)", borderRadius: 8 }}>
          <strong>AI draft sources</strong>
          <ul>{editingDraft.sources.map((source, index) => <li key={`${source.type}:${source.ref}:${index}`}>
            {source.type}: {source.quote}
          </li>)}</ul>
          {requiresCandidateConfirmation && <label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
            <input type="checkbox" aria-label="Candidate confirmed this draft answer" checked={candidateConfirmed} disabled={saving}
              onChange={event => setCandidateConfirmed(event.target.checked)} />
            <span>The candidate confirmed this answer.</span>
          </label>}
        </div>}
        {!observed && <label>Value type <select className="input" aria-label="Value type" value={valueType} disabled={saving} onChange={e => {
          setValueType(e.target.value as ApplicationFactValueKind); setValue("");
        }}>{APPLICATION_FACT_KINDS.map(kind => <option key={kind} value={kind}>{kindLabels[kind]}</option>)}</select></label>}
        <div ref={answerField}>{observed ? <PortalAnswerChoices observed={observed} value={value} disabled={saving} onChange={setValue} /> :
        <label>Answer {valueType === "boolean" ? <select className="input" aria-label="Answer" required value={value} disabled={saving} onChange={e => setValue(e.target.value)}>
          <option value="">Choose Yes or No</option><option value="true">Yes</option><option value="false">No</option>
        </select> : valueType === "text" ? <textarea className="input" aria-label="Answer" required maxLength={1500} value={value}
          disabled={saving} onChange={e => setValue(e.target.value)} /> :
          <input className="input" aria-label="Answer" required type={valueType === "date" ? "date" : valueType === "option" ? "text" : "number"}
            step={valueType === "integer" ? "1" : valueType === "decimal" ? "any" : undefined} maxLength={1500}
            value={value} disabled={saving} onChange={e => setValue(e.target.value)} />}</label>}</div>
        {observed && !runId && <p className="muted">Refresh the questions to locate the current AI Apply run.</p>}
        {canApplyGlobally && editingDraft?.question !== question && <div style={{ padding: 10, border: "1px solid var(--border, #d1d5db)", borderRadius: 8 }}>
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
            <input type="checkbox" aria-label="Reuse this answer for all candidates" checked={reuseGlobally}
              disabled={saving || !!globalReuseBlock} onChange={e => setReuseGlobally(e.target.checked)} />
            <span><strong>Reuse this answer for all candidates</strong><br />
              <span className="muted">Only select this when the same answer is valid for every candidate. Otherwise it stays candidate-specific.</span></span>
          </label>
          {globalReuseBlock && question && <p className="muted" role="note" style={{ margin: "8px 0 0 24px" }}>{globalReuseBlock}</p>}
        </div>}
        <div><button type="submit" className="btn-primary" disabled={saving || !value.trim() ||
          !canSaveAiApplyAnswerDraft(requiresCandidateConfirmation, candidateConfirmed) ||
          Boolean(observed && (!runId || !isSelectablePortalChoice(observed, value)))}>{saving ? "Saving…" : "Save and approve"}</button></div>
        <div><button type="button" className="btn-outline btn-sm"
          disabled={saving || askingCandidate || !runId || askedRequests.includes(candidateQuestionRequestKey)}
          onClick={() => void requestCandidateQuestion()}>
          {askingCandidate ? "Requesting draft…" : askedRequests.includes(candidateQuestionRequestKey) ? "Draft requested" : "Draft a question for the candidate"}
        </button></div>
      </>}
    </form>}
    <div className="action-group" style={{ marginTop: 12 }}>
      {runId && <Link href={aiApplyRunHref(runId)} className="btn-outline btn-sm">View AI run</Link>}
      <Link href={`/application-queue?applicationId=${encodeURIComponent(applicationId)}`} className="btn-outline btn-sm">Return to ticket</Link>
      <button type="button" className="btn-outline btn-sm" disabled={saving || loading}
        onClick={() => setVersion(v => v + 1)}>Refresh questions</button>
    </div>
  </section>;
}
