import Link from "next/link";
import styles from "./page.module.css";
import { AiApplyTicketAnswer } from "@/components/candidates/AiApplyTicketAnswer";
import { PreviousPortalQuestions } from "@/components/candidates/PreviousPortalQuestions";
import type { AiApplyAnswerDraftPrefill } from "@/lib/aiApplyAnswerDraft";
import { formatTime, readable, type AgentSuggestion, type AnswerTicket, type Desk } from "./shared";
import { PortalCoveragePanel } from "./PortalCoveragePanel";

const listed = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

export function NeedsYouTab({ desk, suggestions, pending, draftPrefills, onClaim, onDecide, canEdit=false }: {
  desk: Desk | null;
  suggestions: AgentSuggestion[];
  pending: string | null;
  draftPrefills: Record<string, AiApplyAnswerDraftPrefill>;
  onClaim: (ticket: AnswerTicket) => void;
  onDecide: (suggestion: AgentSuggestion, decision: "accepted" | "rejected") => void;
  canEdit?: boolean;
}) {
  return <div>
    {canEdit&&<PortalCoveragePanel canEdit needsYouOnly />}
    <section className={styles.section} aria-label="Agent suggestions">
      <div className={styles.heading}><h2>Agent suggestions</h2><span>{suggestions.length} waiting</span></div>
      {!suggestions.length && <p>No agent suggestions are waiting.</p>}
      {suggestions.map(suggestion => <article className={styles.ticket} key={suggestion.id}>
        <strong>{suggestion.candidate_name}</strong>
        <p>{suggestion.app_number ? `A#${suggestion.app_number} · ` : ""}{suggestion.job_title} · {suggestion.company_name}</p>
        <p className={styles.help}>{suggestion.agent_label} · {readable(suggestion.kind)} · {formatTime(suggestion.created_at)}</p>
        {suggestion.kind === "recovery_plan" ? <div>
          <strong>{String(suggestion.payload.owner)} · {readable(String(suggestion.payload.reason))}</strong>
          <p>{String(suggestion.payload.instruction)}</p>
          <p className={styles.help}>Marking this reviewed leaves the ticket and application unchanged.</p>
        </div> : suggestion.kind === "posting_screen_hold" ? <div>
          <strong>This posting may not fit the candidate</strong>
          {listed(suggestion.payload.reasonCodes).map((code, i) =>
            <p key={code + i}>{readable(code)}: “{listed(suggestion.payload.quotes)[i]}”</p>)}
          <p className={styles.help}>Check the posting before anyone applies. Marking this reviewed leaves the ticket unchanged.</p>
        </div> : <pre className={styles.pre}>{JSON.stringify(suggestion.payload, null, 2)}</pre>}
        <div className={styles.actions}>
          <button type="button" disabled={pending === suggestion.id} onClick={() => onDecide(suggestion, "accepted")}>
            {suggestion.automation_id === "ai_apply_answer_matcher" ? "Accept matched answer"
              : suggestion.automation_id === "ai_apply_answer_drafter" ? "Open draft in answer form"
                : suggestion.kind === "destination_resolution" ? "Approve destination & route ticket" : "Accept as reviewed"}
          </button>
          <button type="button" className={styles.secondary} disabled={pending === suggestion.id}
            onClick={() => onDecide(suggestion, "rejected")}>Reject</button>
        </div>
      </article>)}
    </section>
    <section className={styles.section} aria-label="Answer-needed tickets">
      <div className={styles.heading}><h2>Answer needed</h2><span>{desk?.answerTickets.length ?? 0} open</span></div>
      {Boolean(desk?.answerTickets.length) && <p className={styles.help}>The worker paused for a verified answer. Check the candidate’s information before approving. Claim any unassigned ticket first.</p>}
      {!desk && <p role="status">Loading tickets...</p>}
      {desk && !desk.answerTickets.length && <p>No candidate answers are waiting.</p>}
      {desk?.answerTickets.map(ticket => <article className={styles.ticket} key={ticket.application_id}>
        <strong>{ticket.candidate_name}</strong>
        <p>{ticket.app_number ? `A#${ticket.app_number} · ` : ""}{ticket.job_title} · {ticket.company_name}</p>
        {ticket.assigned_to_user_id === null && !desk.canManageAssignments
          ? <div className={styles.actions}><button type="button" disabled={pending === ticket.application_id}
              onClick={() => onClaim(ticket)}>{pending === ticket.application_id ? "Claiming..." : "Claim to answer"}</button></div>
          : <AiApplyTicketAnswer candidateId={ticket.candidate_id} applicationId={ticket.application_id}
              appNumber={ticket.app_number} requestedQuestion={null}
              initialCandidateId={ticket.candidate_id} initialQuestions={ticket.questions ?? []}
              initialQuestionIndices={ticket.questionIndices ?? []}
              initialRunId={ticket.runId ?? null} initialMissingQuestionChoices={ticket.missingQuestionChoices ?? []}
              initialCanApplyGlobally={desk.canManageAssignments} initialAnswerMatches={ticket.answerMatches ?? []}
              initialReusableAnswers={ticket.reusableAnswers}
              draftPrefill={draftPrefills[ticket.application_id] ?? null} />}
      </article>)}
    </section>
    {desk?.viewerId && <PreviousPortalQuestions key={desk.viewerId} styles={styles} activeTickets={desk.answerTickets} />}
    <section className={styles.section} aria-label="Live help tickets">
      <div className={styles.heading}><h2>Live help and parked CAPTCHA</h2><span>{desk?.handoffs.length ?? 0} open</span></div>
      <p className={styles.help}>Claim, focus and resume these on the AE assist desk. <Link href="/ae-assist">Open AE assist desk</Link></p>
      {desk && !desk.handoffs.length && <p>No live browser help is waiting.</p>}
      {desk?.handoffs.map(ticket => <article className={styles.ticket} key={ticket.id}>
        <div className={styles.ticketHead}><div><strong>{ticket.candidate_name}</strong>
          <span>{ticket.app_number ? `A#${ticket.app_number}` : "Application ticket"} · {ticket.job_title} · {ticket.company_name}</span></div>
          <span className={styles.status}>{readable(ticket.reason)} · {readable(ticket.status)}</span></div>
        <p className={styles.meta}>PC: {ticket.worker_label} · Waiting since {formatTime(ticket.created_at)}</p>
        <div className={styles.actions}><Link href="/ae-assist">Claim or resume on AE assist desk</Link></div>
      </article>)}
    </section>
    <section className={styles.section} aria-label="Review-ready tickets">
      <div className={styles.heading}><h2>Review ready</h2><span>{desk?.reviewTickets.length ?? 0} open</span></div>
      {desk && !desk.reviewTickets.length && <p>No assigned tickets are waiting for review.</p>}
      <div className={styles.reviewList}>{desk?.reviewTickets.map(ticket => <article className={styles.review} key={ticket.application_id}>
        <div><strong>{ticket.candidate_name}</strong><span>{ticket.app_number ? `A#${ticket.app_number}` : "Application"} · {ticket.job_title} · {ticket.company_name}</span></div>
        <Link href={`/application-queue?applicationId=${encodeURIComponent(ticket.application_id)}`}>
          {ticket.ae_stage === "ready_for_review" ? "Review application" : "Open to apply"}</Link>
      </article>)}</div>
    </section>
  </div>;
}
