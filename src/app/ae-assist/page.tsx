"use client";

import { StaffWorkSurface } from "@/components/StaffWorkSurface";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./page.module.css";
import type { QuestionDecision } from "@/server/services/aiApplyQuestionGroups";
import { AiApplyTicketAnswer, visibleDecisionTickets } from "@/components/candidates/AiApplyTicketAnswer";
import { PreviousPortalQuestions } from "@/components/candidates/PreviousPortalQuestions";
import { VoluntaryAnswersNeeded } from "@/components/candidates/VoluntaryAnswersNeeded";
import { DeclarationsNeeded } from "@/components/candidates/DeclarationsNeeded";
import { SuggestionDetails } from "@/components/candidates/SuggestionDetails";
import { withoutRepeatedQuestions } from "@/lib/repeatedQuestions";
import type { ReportedQuestionChoices } from "@/lib/applicationQuestionChoices";
import type { AiApplyAnswerMatchSuggestion } from "@/lib/aiApplyAnswerMatcher";
import type { ReusableTicketAnswer } from "@/lib/globalApplicationAnswers";
import { aiApplyAnswerMatcherRequest, findAiApplyAnswerMatchForSuggestion } from "@/lib/aiApplyAnswerMatcher";
import { parseAiApplyAnswerDraftPrefill, type AiApplyAnswerDraftPrefill } from "@/lib/aiApplyAnswerDraft";
import { JobPlatformBadge } from "@/components/JobPlatformBadge";

type Handoff = {
  id: string; phase: "gate"; reason: string; origin: string;
  status: string; ae_user_id: string | null; ae_name: string | null;
  ae_lease_expires_at: string | null; deadline_at: string; created_at: string;
  verification_note: string | null; application_id: string; candidate_id: string;
  candidate_name: string; job_title: string; company_name: string;
  worker_label: string; app_number: number | null;
  listing_platform_id?: string | null; listing_platform_status?: string | null; listing_platform_source?: string | null;
  application_platform_id?: string | null; application_platform_status?: string | null;
};
type ReviewTicket = {
  application_id: string; app_number: number | null; ae_stage: string;
  candidate_id: string; candidate_name: string; job_title: string; company_name: string;
  listing_platform_id?: string | null; listing_platform_status?: string | null; listing_platform_source?: string | null;
  application_platform_id?: string | null; application_platform_status?: string | null;
};
type AnswerTicket = {
  application_id: string; app_number: number | null; candidate_id: string;
  candidate_name: string; job_title: string; company_name: string;
  listing_platform_id?: string | null; listing_platform_status?: string | null; listing_platform_source?: string | null;
  application_platform_id?: string | null; application_platform_status?: string | null;
  assigned_to_user_id: string | null; assignee_name?: string | null; questions?: string[];
  decisions?: QuestionDecision[];
  questionIndices?: number[];
  runId?: string; missingQuestionChoices?: ReportedQuestionChoices[];
  answerMatches?: AiApplyAnswerMatchSuggestion[];
  reusableAnswers?: ReusableTicketAnswer[];
};
type AgentSuggestion = {
  id: string; automation_id: string; agent_label: string; kind: string; status: string;
  payload: Record<string, unknown>; evidence: Record<string, unknown>; created_at: string;
  application_id: string; app_number: number | null; candidate_id: string; candidate_name: string; job_title: string; company_name: string;
  listing_platform_id?: string | null; listing_platform_status?: string | null; listing_platform_source?: string | null;
  application_platform_id?: string | null; application_platform_status?: string | null;
};
type CandidateQuestionFollowup = {
  applicationId: string; candidateId: string; candidateName: string; jobTitle: string; companyName: string;
  listingPlatformId?: string | null; listingPlatformStatus?: string | null; listingPlatformSource?: string | null;
  applicationPlatformId?: string | null; applicationPlatformStatus?: string | null;
  requestId: string; questionIndex: number; question: string; sentAt: string;
  replyEmailCommunicationId: string | null; replyReceivedAt: string | null;
};
type Desk = { enabled: boolean; viewerId: string; canManageAssignments: boolean;
  handoffs: Handoff[]; reviewTickets: ReviewTicket[]; answerTickets: AnswerTicket[] };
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
  const [suggestions, setSuggestions] = useState<AgentSuggestion[]>([]);
  const [questionFollowups, setQuestionFollowups] = useState<CandidateQuestionFollowup[]>([]);
  const [suggestionError, setSuggestionError] = useState("");
  const [editingSuggestion, setEditingSuggestion] = useState<string | null>(null);
  const [suggestionDraft, setSuggestionDraft] = useState("");
  const [draftPrefills, setDraftPrefills] = useState<Record<string, AiApplyAnswerDraftPrefill>>({});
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

  const loadSuggestions = useCallback(async () => {
    try {
      const response = await fetch("/api/ae-assist/suggestions", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load suggestions.");
      setSuggestions(data.suggestions ?? []);
      setSuggestionError("");
    } catch (cause) {
      setSuggestionError(cause instanceof Error ? cause.message : "Could not load suggestions.");
    }
  }, []);

  const loadQuestionFollowups = useCallback(async () => {
    try {
      const response = await fetch("/api/ae-assist/candidate-questions", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load candidate replies.");
      setQuestionFollowups(data.followups ?? []);
    } catch (cause) {
      setSuggestionError(cause instanceof Error ? cause.message : "Could not load candidate replies.");
    }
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

  useEffect(() => {
    void loadSuggestions();
    const timer = setInterval(() => void loadSuggestions(), 30000);
    return () => clearInterval(timer);
  }, [loadSuggestions]);

  useEffect(() => {
    void loadQuestionFollowups();
    const timer = setInterval(() => void loadQuestionFollowups(), 30000);
    return () => clearInterval(timer);
  }, [loadQuestionFollowups]);

  async function decideSuggestion(suggestion: AgentSuggestion, decision: "accepted" | "edited" | "rejected") {
    if (busy.current) return;
    let payload: Record<string, unknown> | undefined;
    if (decision === "edited") {
      try {
        const parsed: unknown = JSON.parse(suggestionDraft);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
        payload = parsed as Record<string, unknown>;
      } catch { setSuggestionError("Edited suggestion must be valid JSON object data."); return; }
    }
    busy.current = true; setPending(suggestion.id); setSuggestionError("");
    try {
      let answerDraft: AiApplyAnswerDraftPrefill | null = null;
      if (decision === "accepted" && suggestion.automation_id === "ai_apply_answer_matcher") {
        const ticket = desk?.answerTickets.find(item => item.application_id === suggestion.application_id);
        const match = findAiApplyAnswerMatchForSuggestion(desk?.answerTickets ?? [], suggestion.application_id, suggestion.id);
        if (!ticket || !match) throw new Error("This answer match is no longer current. Refresh the ticket and review it again.");
        const response = await fetch(`/api/applications/${encodeURIComponent(ticket.application_id)}/ai-apply-answer`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(aiApplyAnswerMatcherRequest(match)),
        });
        const data = await response.json();
        if (!response.ok || data.approved !== true) throw new Error(data.error || "Could not approve this matched answer.");
        if (editingSuggestion === suggestion.id) setEditingSuggestion(null);
        setNotice("Matched answer saved to the candidate profile. The ticket is being checked again; final Apply remains manual.");
        await Promise.all([load(), loadSuggestions()]);
        return;
      }
      if (decision === "accepted" && suggestion.automation_id === "ai_apply_answer_drafter") {
        const ticket = desk?.answerTickets.find(item => item.application_id === suggestion.application_id);
        answerDraft = ticket ? parseAiApplyAnswerDraftPrefill(suggestion.id, suggestion.payload, ticket.questions ?? []) : null;
        if (!ticket || !answerDraft) {
          throw new Error("This draft is incomplete or its question is no longer waiting. Refresh the ticket.");
        }
      }
      const response = await fetch("/api/ae-assist/suggestions", { method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ suggestionId: suggestion.id, decision, kind: suggestion.kind, ...(payload ? { payload } : {}) }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save suggestion decision.");
      if (decision === "accepted" && suggestion.kind === "candidate_fact_request") {
        setNotice("Candidate question sent through the configured email service. The reply must be bound by an AE before parsing.");
      } else if (decision === "accepted" && suggestion.kind === "candidate_email_answer") {
        setNotice("Candidate answer was approved and saved to this candidate’s profile. The worker will recheck the ticket; final Apply remains manual.");
      }
      if (answerDraft) {
        setDraftPrefills(current => ({ ...current, [suggestion.application_id]: answerDraft! }));
        setNotice(answerDraft.needsCandidate
          ? "Draft opened below. Confirm the candidate provided the value before saving it."
          : "Draft opened below. Review its cited sources and save it if correct.");
      }
      if (decision === "accepted" && suggestion.kind === "destination_resolution") {
        const route = data.route as { status?: string; reason?: string | null } | undefined;
        setNotice(route?.status === "queued"
          ? "Employer destination approved and the ticket was routed for preparation. The worker stops at Review; final Apply remains manual."
          : `Employer destination approved. Routing needs attention${route?.reason ? `: ${route.reason}` : "."} Final Apply remains manual.`);
      }
      if (editingSuggestion === suggestion.id) setEditingSuggestion(null);
      await Promise.all([loadSuggestions(), loadQuestionFollowups(), load()]);
    } catch (cause) {
      setSuggestionError(cause instanceof Error ? cause.message : "Could not save suggestion decision.");
    } finally { busy.current = false; setPending(null); }
  }

  async function bindQuestionReply(followup: CandidateQuestionFollowup) {
    if (busy.current || !followup.replyEmailCommunicationId) return;
    busy.current = true; setPending(`${followup.requestId}:${followup.questionIndex}`); setSuggestionError("");
    try {
      const response = await fetch(`/api/applications/${encodeURIComponent(followup.applicationId)}/ai-apply-question-thread`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: followup.requestId, questionIndex: followup.questionIndex,
          emailCommunicationId: followup.replyEmailCommunicationId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not bind this candidate reply.");
      setNotice("Candidate email bound to the selected worker question. The reply parser is queued for AE review.");
      await Promise.all([loadQuestionFollowups(), loadSuggestions()]);
    } catch (cause) {
      setSuggestionError(cause instanceof Error ? cause.message : "Could not bind this candidate reply.");
    } finally { busy.current = false; setPending(null); }
  }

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

  async function action(ticket: Handoff, next: "claim" | "focus" | "resume" | "release" | "unresolved" | "cancel") {
    if (busy.current) return;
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
        : next === "resume" ? "The worker will verify the parked tab before continuing." : "Ticket updated.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update ticket.");
      await load().catch(() => undefined);
    } finally { busy.current = false; setPending(null); }
  }

  async function claimAnswerTicket(ticket: AnswerTicket) {
    if (busy.current) return;
    busy.current = true;
    setPending(ticket.application_id); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/ae-assist/answer-tickets/${ticket.application_id}/claim`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Ticket was claimed by someone else. Refresh the desk.");
      setNotice("Answer ticket assigned to you. Review the question and enter the candidate-provided answer.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not claim this answer ticket.");
      await load().catch(() => undefined);
    } finally { busy.current = false; setPending(null); }
  }

  const answerTickets=withoutRepeatedQuestions(visibleDecisionTickets(desk?.answerTickets??[]),
    // An opened draft belongs to its own ticket, so keep that form on screen.
    ticket => ticket.application_id in draftPrefills);
  return <main className={styles.page}>
    <header className={styles.header}>
      <div><p className={styles.eyebrow}>AI Apply Queue</p><h1>AE assist desk</h1>
        <p>Handle a live browser gate in the mapped profile. The worker verifies the gate and resumes preparation; final Apply stays with the user.</p></div>
      <div className={styles.links}><Link href="/ae-assist/question-bank">Question bank</Link><Link href="/ai-apply-queue">AI activity</Link><Link href="/application-queue">Application Queue</Link></div>
    </header>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    {suggestionError && <p className={styles.error} role="alert">{suggestionError}</p>}
    {desk && !desk.enabled && <p className={styles.notice} role="status">New live browser assistance is disabled or paused. Existing sessions can still close or park; paused sessions may finish. Assigned AE review and application tickets remain available below.</p>}
    <section className={styles.section} aria-label="AI Apply agent suggestions">
      <div className={styles.heading}><h2>Agent suggestions</h2><span>{suggestions.length} waiting</span></div>
      <p className={styles.help}>Accepting an answer match saves that candidate-scoped answer and rechecks its ticket. Accepting a draft opens the existing answer form with its sources for review. Final Apply remains manual.</p>
      {!suggestions.length && <p>No agent suggestions are waiting.</p>}
      {suggestions.map(suggestion => <article className={styles.ticket} key={suggestion.id}>
        <strong>{suggestion.candidate_name}</strong>
        <p>{suggestion.app_number ? `A#${suggestion.app_number} · ` : ""}{suggestion.job_title} · {suggestion.company_name}</p>
        <JobPlatformBadge job={suggestion} compact />
        <p className={styles.help}>{suggestion.agent_label} · {readable(suggestion.kind)} · {time(suggestion.created_at)}</p>
        {editingSuggestion === suggestion.id
          ? <textarea aria-label="Edit suggestion JSON" value={suggestionDraft} onChange={event => setSuggestionDraft(event.target.value)} rows={8} style={{ width: "100%", fontFamily: "monospace" }} />
          : <SuggestionDetails suggestion={suggestion} matches={desk?.answerTickets.find(item => item.application_id === suggestion.application_id)?.answerMatches} />}
        <div className={styles.actions}>
          {editingSuggestion === suggestion.id
            ? <><button disabled={pending === suggestion.id} onClick={() => void decideSuggestion(suggestion, "edited")}>Save edited review</button>
                <button disabled={pending === suggestion.id} onClick={() => setEditingSuggestion(null)}>Cancel</button></>
            : <><button disabled={pending === suggestion.id || suggestion.status !== "proposed"} onClick={() => void decideSuggestion(suggestion, "accepted")}>
                  {suggestion.automation_id === "ai_apply_answer_matcher" ? "Accept matched answer"
                    : suggestion.automation_id === "ai_apply_answer_drafter" ? "Open draft in answer form"
                      : suggestion.kind === "destination_resolution" ? "Approve destination & route ticket"
                        : suggestion.kind === "candidate_fact_request" ? "Send candidate question"
                          : suggestion.kind === "candidate_email_answer" ? "Approve candidate answer" : "Accept as reviewed"}
                </button>
                {!['candidate_fact_request','candidate_email_answer'].includes(suggestion.kind) &&
                  <button disabled={pending === suggestion.id || suggestion.status !== "proposed"} onClick={() => { setSuggestionDraft(JSON.stringify(suggestion.payload, null, 2)); setEditingSuggestion(suggestion.id); }}>Edit</button>}
                <button disabled={pending === suggestion.id || suggestion.status !== "proposed"} onClick={() => void decideSuggestion(suggestion, "rejected")}>Reject</button></>}
        </div>
      </article>)}
    </section>
    <section className={styles.section} aria-label="Candidate question replies">
      <div className={styles.heading}><h2>Candidate replies</h2><span>{questionFollowups.length} awaiting binding</span></div>
      <p className={styles.help}>Choose the candidate’s inbound email for the exact question. The parser only reads the AE-bound message and its one worker question.</p>
      {!questionFollowups.length && <p>No candidate question replies need binding.</p>}
      {questionFollowups.map(followup => {
        const key = `${followup.requestId}:${followup.questionIndex}`;
        return <article className={styles.ticket} key={key}>
          <strong>{followup.candidateName}</strong>
          <p>{followup.jobTitle} · {followup.companyName}</p>
          <JobPlatformBadge job={{ listing_platform_id: followup.listingPlatformId,
            listing_platform_status: followup.listingPlatformStatus, listing_platform_source: followup.listingPlatformSource,
            application_platform_id: followup.applicationPlatformId, application_platform_status: followup.applicationPlatformStatus }} compact />
          <p>{followup.question}</p>
          <p className={styles.meta}>Question sent {time(followup.sentAt)}</p>
          {followup.replyEmailCommunicationId
            ? <div className={styles.actions}>
                <span>Candidate email received {followup.replyReceivedAt ? time(followup.replyReceivedAt) : "recently"}</span>
                <button disabled={pending === key} onClick={() => void bindQuestionReply(followup)}>
                  {pending === key ? "Binding…" : "Bind this reply for parsing"}
                </button>
              </div>
            : <p className={styles.meta}>Waiting for a new inbound email from this candidate.</p>}
        </article>;
      })}
    </section>
    <VoluntaryAnswersNeeded styles={styles} />
    <DeclarationsNeeded styles={styles} />
    <section className={styles.section} aria-label="Answer-needed tickets" id="answer-tickets">
      <div className={styles.heading}><h2>Answer needed</h2><span>{answerTickets.length} open</span></div>
      <p className={styles.help}>The worker paused for a verified answer. Check the candidate’s information before approving. Claim any unassigned ticket first. Grouped questions apply to one candidate. A question that several tickets of one candidate share is shown once. Different choices need separate decisions. Only managers and admins can share answers across candidates.</p>
      {desk && !desk.answerTickets.length && <p>No candidate answers are waiting.</p>}
      {answerTickets.map(ticket => <StaffWorkSurface as="article" className={styles.ticket} key={ticket.application_id}
          applicationId={ticket.application_id} runId={ticket.runId}>
        <strong>{ticket.candidate_name}</strong>
        <p>{ticket.app_number ? `A#${ticket.app_number} · ` : ""}{ticket.job_title} · {ticket.company_name}</p>
        <JobPlatformBadge job={ticket} compact />
        {!!ticket.alsoAnswers?.length && <p className={styles.help}>Answers here also clear the same questions on {ticket.alsoAnswers
          .map(number => number === null ? "an unnumbered ticket" : `A#${number}`).join(", ")}.</p>}
        {ticket.assigned_to_user_id === null && !desk?.canManageAssignments
          ? <div className={styles.actions}><button disabled={pending === ticket.application_id}
              onClick={() => void claimAnswerTicket(ticket)}>{pending === ticket.application_id ? "Claiming…" : "Claim to answer"}</button></div>
          : <AiApplyTicketAnswer initialDecisions={ticket.decisions} candidateId={ticket.candidate_id} applicationId={ticket.application_id}
              appNumber={ticket.app_number} requestedQuestion={null}
              initialCandidateId={ticket.candidate_id} initialQuestions={ticket.questions ?? []}
              initialQuestionIndices={ticket.questionIndices ?? []}
              initialRunId={ticket.runId ?? null} initialMissingQuestionChoices={ticket.missingQuestionChoices ?? []}
              initialCanApplyGlobally={!!desk?.canManageAssignments && !ticket.decisions?.length} initialAnswerMatches={ticket.answerMatches ?? []}
              initialReusableAnswers={ticket.reusableAnswers}
              draftPrefill={draftPrefills[ticket.application_id] ?? null} />}
      </StaffWorkSurface>)}
    </section>
    {desk?.viewerId && <PreviousPortalQuestions key={desk.viewerId} styles={styles} activeTickets={desk.answerTickets} />}
    <section className={styles.section} aria-label="Live help tickets">
      <div className={styles.heading}><h2>Live help</h2><span>{desk?.handoffs.length ?? 0} open</span></div>
      <p className={styles.help}>A CAPTCHA ticket stays parked in its tab while the PC takes other work. Open the assigned lab PC, select the exact candidate tab, and complete the challenge yourself before resuming. Only the user performs final Apply.</p>
      {!desk && !error && <p role="status">Loading live tickets…</p>}
      {desk && !desk.handoffs.length && <p>No live browser help is waiting.</p>}
      {desk?.handoffs.map(ticket => {
        const mine = ticket.ae_user_id === desk.viewerId;
        const held = ticket.ae_user_id && !mine;
        const busyRow = pending === ticket.id;
        return <article className={styles.ticket} key={ticket.id}>
          <div className={styles.ticketHead}><div><strong>{ticket.candidate_name}</strong><span>{ticket.app_number ? `A#${ticket.app_number}` : "Application ticket"}</span></div>
            <span className={styles.status}>{readable(ticket.reason)} · {readable(ticket.status)}</span></div>
          <p>{ticket.job_title} · {ticket.company_name}</p>
          <JobPlatformBadge job={ticket} compact />
          <p className={styles.meta}>PC: {ticket.worker_label} · {ticket.origin} · Waiting since {time(ticket.created_at)} · Expires {time(ticket.deadline_at)}</p>
          {ticket.verification_note && <p className={styles.error}>{ticket.verification_note}</p>}
          {held && <p className={styles.meta}>Claimed by {ticket.ae_name || "another AE"}.</p>}
          <div className={styles.actions}>
            <Link href={`/application-queue?applicationId=${encodeURIComponent(ticket.application_id)}`}>Review application</Link>
            {ticket.status === "parked" && !held && <button disabled={busyRow || !desk.enabled} onClick={() => void action(ticket,"resume")}>Challenge done, resume ticket</button>}
            {ticket.status === "parked" && !held && <button className={styles.secondary} disabled={busyRow} onClick={() => void action(ticket,"unresolved")}>Mark unresolved</button>}
            {ticket.status === "parked" && !held && <button className={styles.secondary} disabled={busyRow} onClick={() => void action(ticket,"cancel")}>Move to manual application</button>}
            {!ticket.ae_user_id && ticket.status === "queued" && <button disabled={busyRow || !desk.enabled} onClick={() => void action(ticket,"claim")}>Claim & open live tab</button>}
            {mine && ticket.status === "claimed" && <button disabled={busyRow} onClick={() => void action(ticket,"focus")}>Open live tab</button>}
            {mine && ticket.status === "focused" && ticket.phase === "gate" && <button disabled={busyRow} onClick={() => void action(ticket,"resume")}>Done, verify & resume</button>}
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
        <div><strong>{ticket.candidate_name}</strong><span>{ticket.app_number ? `A#${ticket.app_number}` : "Application"} · {ticket.job_title} · {ticket.company_name}</span>
          <JobPlatformBadge job={ticket} compact /></div>
        <Link href={`/application-queue?applicationId=${encodeURIComponent(ticket.application_id)}`}>
          {ticket.ae_stage === "ready_for_review" ? "Review application" : "Open to apply"}</Link>
      </article>)}</div>
    </section>
  </main>;
}
