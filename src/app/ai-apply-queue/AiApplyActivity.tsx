"use client";

import { SUBMISSION_UUID } from "@/lib/submissionRecords";
import { StaffWorkSurface } from "@/components/StaffWorkSurface";

import { ArrowRight, ArrowUpRight, ClipboardList, Hand, ListChecks, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { watchAiApplyQueue } from "@/lib/aiApplyQueueRefresh";
import { handoffHold, handoffStage, aiApplyStopLabel, aiApplyTicketHref } from "@/lib/aiApplyQueueDisplay";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { aiApplyActivityReason, aiApplyAnswerHref, aiApplyReason, aiApplyResolutionLink, aiApplyRunHref, aiApplyState, canVerifyWorkerSubmission, isAiApplyAttentionHandoffReason, type AiApplyActivity, type AiApplyQueueTicket, type LinkedAiApplyTicket } from "@/lib/aiApplyQueueDisplay";
import { handoffActionOptions, aiApplySourceOptions } from "@/lib/aiApplyQueueFilters";
import { JobPlatformBadge } from "@/components/JobPlatformBadge";
import { aiApplyStaffHandoff, canTakeOverAiWorkerBlock, type AiApplyStaffHandoff } from "@/lib/aiApplyStaffHandoff";
import { safeActivityUrl } from "@/lib/candidateActivity";
import { QueueLink, replaceQueueUrl } from "./QueueLink";
import { RecordedProof, SubmissionProofForm } from "./SubmissionProof";
import { HumanProofPanel } from "./HumanProofPanel";
import { EmployerAccountReview } from "./EmployerAccountReview";
import { FreefallShadowEvidence } from "./FreefallShadowEvidence";
import { FreefallRecoveryEvidence } from "./FreefallRecoveryEvidence";
import styles from "./queue.module.css";

export function RunTime({ value }: { value?: string | null }) {
  if (!value) return <>—</>;
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? <>—</> : <time dateTime={value}>{date.toLocaleString(undefined, {
    year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short",
  })}</time>;
}

const stageNames: Record<string, string> = {
  ...Object.fromEntries(handoffActionOptions), manual: "Staff took over", candidate_action: "Waiting for candidate",
  expired: "Worker session expired", reconcile: "Outcome needs verification", staff_review: "Staff review",
  queued: "Queued", checking_answers: "Checking answers", pilot_paused: "Pilot paused", scheduled: "Scheduled",
};

export function HandoffSummary({ activity, compact = false }: {activity: AiApplyActivity; compact?: boolean}) {
  const h = activity.handoff;
  const stage = handoffStage(activity);
  if (!h || !stage || !Object.hasOwn(stageNames, stage)) return null;
  const review = stage === "review_ready";
  const recovery = ["preparing","recovering","review_ready","staff_review","portal_review"].includes(stage);
  const owner = stage === "portal_review" && h.caseOwner ? h.caseOwner : h.owner;
  return <div className={compact ? styles.line : styles.reason} aria-label="Current handoff">
    <strong>{stageNames[stage]}</strong>
    <small className={styles.line}>{owner ? `Owner · ${owner}` : "No staff owner assigned"}</small>
    {stage === "waiting_facts" && <small className={styles.line}>{h.questions
      ? `${h.questions} open question${h.questions === 1 ? "" : "s"}`
      : "Check the candidate’s verified answers"}</small>}
    {recovery && h.round && <small className={styles.line}>
      {h.outcome === "verified" ? `Recovery step ${h.round} verified`
        : stage === "recovering" ? `Checking recovery step ${h.round}`
        : `Recovery step ${h.round} has no verified change`}</small>}
    {review && <small className={styles.line}>
      {h.reviewFields !== null && <>{h.reviewFields} {h.reviewFields===1 ? "field" : "fields"} recorded · </>}
      Review until <RunTime value={h.reviewUntil} />
    </small>}
    {!compact && review && <p>Checked <RunTime value={h.reviewAt} />. Only the AE can submit after confirming the candidate, posting, approved PDF and answers in the same tab. Recheck if the tab has changed.</p>}
    {!compact && h.profileCode && ["preparing","recovering","review_ready","human_challenge"].includes(stage) &&
      <small className={styles.line}>Profile version ending {h.profileCode}</small>}
    {stage === "portal_review" && h.caseId && <small className={styles.line}>
      {h.canOpenCase && SUBMISSION_UUID.test(h.caseId)
        ? <Link className={styles.textLink} href={`/automation/portal-cases/${h.caseId}`}>Open portal case</Link>
        : <>Portal case <code>{h.caseId}</code></>}{h.caseOwner && h.owner && h.owner !== h.caseOwner && <> · Ticket owner {h.owner}</>}
    </small>}
  </div>;
}

export function RunBadge({ status, reason, applied, pending, answerPriority }: { status: string; reason?: string | null; applied?: boolean; pending?: string[] | null; answerPriority?: boolean }) {
  if (applied && status !== "submitted") return <span className="badge badge-success">Applied</span>;
  if (reason === "review_handoff_pending") return <span className="badge badge-warning">Waiting for routing</span>;
  if (answerPriority && (status === "queued" || status === "scheduled")) return <span className="badge badge-info">
    {status === "scheduled" ? "Priority · Waiting for working hours" : "Priority · Answers approved"}
  </span>;
  const [label, color] = aiApplyState(reason === "manual_takeover" || reason === "staff_reset" ? reason : status);
  return <span className={`badge ${color}`}>{aiApplyStopLabel(status, reason, pending) ?? label}</span>;
}

export function isAppliedTicket(ticket: Pick<AiApplyQueueTicket, "applied_at" | "ae_applied_at" | "effective_application_stage"> & { ai_apply?: { status: string } | null }) {
  return Boolean(ticket.applied_at || ticket.ae_applied_at || ticket.effective_application_stage === "applied" || ticket.ai_apply?.status === "submitted");
}

export function canShowStaffActions(ticket: Parameters<typeof isAppliedTicket>[0]) {
  return ticket.effective_application_stage === "ready_for_application" && !isAppliedTicket(ticket);
}

type ActivityJob = Pick<NonNullable<AiApplyQueueTicket["jobs"]>, "source" | "source_url" | "apply_url" | "is_active" | "listing_platform_id" |
  "listing_platform_status" | "listing_platform_source" | "application_platform_id" | "application_platform_status" |
  "application_route" | "application_routes_enabled"> & { id?: string };

export function JobPostingLinks({ job, compact = false, preferApply = false }: {
  job?: ActivityJob | null;
  compact?: boolean;
  preferApply?: boolean;
}) {
  const original = safeActivityUrl(job?.source_url?.trim() || job?.apply_url?.trim());
  const legacyApply = safeActivityUrl(job?.apply_url);
  const routeEnabled = job?.application_routes_enabled === true;
  const route = job?.application_route;
  const application = safeActivityUrl(routeEnabled
    ? route?.destinationStatus === "verified" ? route.effectiveApplicationUrl : null
    : legacyApply);
  const postingHref = original?.startsWith("/") ? null : original;
  const applicationHref = application?.startsWith("/") ? null : application;
  const applicationLabel = routeEnabled ? "Open application" : "Apply link";
  const postingLabel = routeEnabled ? "Original posting" : "View posting";
  const links = preferApply
    ? [{ href: applicationHref, label: applicationLabel }, { href: postingHref, label: postingLabel }]
    : [{ href: postingHref, label: postingLabel }, { href: applicationHref, label: applicationLabel }];
  if (!postingHref && !applicationHref && (!routeEnabled || !job?.id)) return null;
  const className = compact ? styles.externalLink : styles.control;
  return <div className={styles.postingLinks}>
    {links.map(({ href, label }, index) => href && (index === 0 || href !== links[0].href) ?
      <a key={label} className={className} href={href} target="_blank" rel="noopener noreferrer">
        {label}<ArrowUpRight aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span>
      </a> : null)}
    {routeEnabled && !applicationHref && <span className="badge badge-warning" title={route?.verifiedAt ? `Route checked ${new Date(route.verifiedAt).toLocaleString()}` : undefined}>
      {job?.is_active === false || route?.routeKind === "closed" ? "Application closed" :
        route?.routeNeedsReview ? "Route needs review" : "Application route unverified"}
    </span>}
    {routeEnabled && route?.routeKind === "external" && route.destinationStatus === "verified" && route.destinationPlatform &&
      <span className="badge badge-neutral">{route.destinationPlatform}</span>}
  </div>;
}

interface Props {
  candidateId: string;
  applicationId: string;
  activity: AiApplyActivity | null;
  title: string;
  contextLabel?: string;
  jobId?: string;
  job?: ActivityJob | null;
  current?: boolean;
  currentRunId?: string | null;
  staffActionsAllowed?: boolean;
  refreshing?: boolean;
  applied?: boolean;
  runHref?: (runId: string) => string;
  onNavigate?: () => void;
  onReconciled?: () => void;
  onHandoffChange?: (message?: string) => void;
}

type PreviousRun = Pick<AiApplyActivity, "requestId" | "status" | "reason" | "missingQuestions" | "workerLabel"
  | "requestedByName" | "createdAt" | "startedAt" | "completedAt" | "attempt"> & {
  eventId: string;
  externalReference: string | null;
  confirmedAt: string | null;
  staffVerifiedReceipt?: boolean;
  nativeLinkedInAttempt?: boolean;
  submissionStartedAt?: string | null;
  emailVerifiedReceipt?: boolean;
  receiptProviderSentAt?: string | null;
  receiptPostingUrl?: string | null;
};

function PreviousRuns({ applicationId, onOpenAttempt, runHref }: {
  applicationId: string; onOpenAttempt?: () => void; runHref: (runId: string) => string;
}) {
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
        <div className={styles.actions}><RunBadge status={row.reason === "staff_reset_waiting_worker" ? row.reason : row.status} reason={row.reason} />
          <QueueLink className={styles.textLink} href={runHref(row.eventId)} onClick={onOpenAttempt}>View this attempt</QueueLink></div>
        <p>{row.workerLabel || "Unassigned PC"} · {row.requestedByName || "Requester unavailable"}</p>
        <p>Requested <RunTime value={row.createdAt} />{row.startedAt && <> · Started <RunTime value={row.startedAt} /></>}
          {row.completedAt && <> · Finished <RunTime value={row.completedAt} /></>}</p>
        {row.reason && <p>{aiApplyActivityReason(row)} <code>{row.reason}</code></p>}
        {!!row.missingQuestions?.length && <ul>{row.missingQuestions.map(q => <li key={q}>{q}</li>)}</ul>}
        {row.confirmedAt && <p>{row.emailVerifiedReceipt ? "LinkedIn confirmation email" : row.staffVerifiedReceipt ? "Worker submission verified by staff" : row.receiptPostingUrl ? "LinkedIn confirmed on the posting" :
          <>Receipt <code>{row.externalReference}</code></>} · <RunTime value={row.receiptProviderSentAt ?? row.confirmedAt} /></p>}
      </li>)}</ol>}
      {!loading && !error && !rows.length && <p>No worker attempt has been recorded.</p>}
      {loading && <p role="status">Loading attempts…</p>}
      {error && <p role="alert">{error} <button type="button" className="btn-outline btn-sm" onClick={() => setRetry(n => n + 1)}>Retry history</button></p>}
      {!error && nextCursor && <button type="button" className="btn-outline btn-sm" disabled={loading}
        onClick={() => setCursor(nextCursor)}>Load older attempts</button>}
    </>}
  </details>;
}

type StaffAction = "sign_in_completed" | "prerequisite_completed" | "take_over";

function prerequisiteLabel(reason: string) {
  switch (reason) {
    case "candidate_profile_not_registered": return "Candidate profile registered";
    case "chrome_profile_not_active": return "Candidate profile reopened";
    case "candidate_profile_busy": return "Candidate profile is available";
    case "chrome_connection_required": return "Browser reconnected";
    case "resume_not_verified":
    case "chrome_window_not_ready": return "Retry AI Auto Apply";
    case "existing_chrome_required": return "Candidate browser opened";
    case "captcha_required": return "Challenge completed";
    case "review_artifact_capacity_reached": return "Expired Reviews cleared";
    case "challenge_tab_closed_retry_required": return "Start a fresh ticket check";
    case "challenge_handoff_reset_retry_required": return "Start a fresh ticket check";
    default: return "Worker is ready";
  }
}

function StaffHandoffActions({ runId, kind, reason, disabled, onRefresh }: {
  runId: string; kind: AiApplyStaffHandoff; reason: string; disabled: boolean; onRefresh?: (message?: string) => void;
}) {
  const [pending, setPending] = useState<StaffAction | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [closed, setClosed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [confirmingTakeover, setConfirmingTakeover] = useState(false);
  const takeoverButton = useRef<HTMLButtonElement>(null);
  const locked = useRef(false);
  const runUrl = `/api/ai-apply-queue/runs/${encodeURIComponent(runId)}`;
  const waitingForPdf = reason === "approved_pdf_unavailable";
  const actionsDisabled = disabled || !!pending || checking;

  async function refresh() {
    if (actionsDisabled) return;
    setChecking(true);
    try {
      const response = await fetch(runUrl, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const ticket: LinkedAiApplyTicket = await response.json();
      if (ticket.current && canShowStaffActions(ticket) && ticket.currentRunId === runId && ticket.ai_apply.reason === reason &&
          ["needs_human", "failed", "routing_blocked"].includes(ticket.ai_apply.status)) {
        locked.current = false;
        setClosed(false); setError(""); setNotice("This is still the current handoff.");
      } else {
        setError(""); setNotice("This handoff has ended. Check the current ticket activity.");
      }
      onRefresh?.();
    } catch { setError("Could not refresh this attempt. Check the current activity before continuing."); }
    finally { setChecking(false); }
  }

  async function record(action: StaffAction) {
    if (locked.current || actionsDisabled) return;
    locked.current = true; setPending(action); setError(""); setNotice("");
    try {
      const res = await fetch(`${runUrl}/handoff`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (res.status === 409) {
        setClosed(true);
        setError(data.error || "This attempt changed or is no longer eligible. Check the current activity.");
        return;
      }
      if (!res.ok) throw new Error(data.error || "TalentOS could not record the handoff.");
      if (action === "take_over" ? data.status !== "manual_takeover" :
          data.status !== "queued" || typeof data.requestId !== "string" || !data.requestId) {
        throw new Error("TalentOS could not confirm the handoff. Refresh the current activity.");
      }
      setClosed(true);
      const message = action === "take_over" ? "You took over this ticket. Continue in the App Queue." : "A new worker attempt is queued.";
      setNotice(message);
      onRefresh?.(message);
    } catch (cause) {
      // A lost response can follow a committed action. Re-read the current run before offering another action.
      setClosed(true);
      setError(cause instanceof Error ? cause.message : "Could not confirm the handoff. Check the current activity.");
    } finally { setPending(null); }
  }

  function cancelTakeover() {
    setConfirmingTakeover(false);
    takeoverButton.current?.focus();
  }

  return <section className={styles.staffActions} aria-label="Staff handoff">
    {kind === "sign_in" && <p>Sign in, create, or reset the employer account in the candidate’s registered browser on the assigned PC. Confirm only after the account step is complete to resume this ticket.</p>}
    {kind === "prerequisite" && <p>{waitingForPdf
      ? "TalentOS checks this ticket again automatically when the PDF for the reviewed résumé is available."
      : reason === "resume_not_verified" ? "Check the approved résumé in the Application Queue. Retry uses the same approved PDF on the assigned PC. If the PDF changed, the previous attempt cannot be retried."
      : reason === "chrome_window_not_ready" ? "When the PC is ready and automation is enabled, retry this ticket on the same worker. TalentOS will recheck eligibility before queuing a new attempt."
      : reason === "captcha_required" ? "Complete the site challenge in the candidate’s registered browser first. Confirm it here to resume the same ticket."
      : ["challenge_tab_closed_retry_required", "challenge_handoff_reset_retry_required"].includes(reason)
        ? "The saved challenge tab cannot be reused. Confirm a new check; the worker will open the pinned posting in the candidate’s registered browser."
      : "Confirm the update when it is ready. TalentOS will check the ticket before queuing another attempt."}</p>}
    <div className={styles.actions}>
      {(kind === "sign_in" || (kind === "prerequisite" && !waitingForPdf)) &&
        <button type="button" className={`${styles.control} ${styles.primaryControl}`} disabled={closed || actionsDisabled || confirmingTakeover}
          onClick={() => void record(kind === "sign_in" ? "sign_in_completed" : "prerequisite_completed")}>
          {kind === "sign_in" ? "Sign-in completed" : prerequisiteLabel(reason)}</button>}
      <button ref={takeoverButton} type="button" className={styles.control} disabled={closed || actionsDisabled}
        aria-expanded={confirmingTakeover} onClick={() => setConfirmingTakeover(open => !open)}>
        <Hand aria-hidden="true" />Take over manually
      </button>
    </div>
    {confirmingTakeover && !closed && <div className={styles.takeoverConfirm}>
      <p>Take ownership of this application and continue it in the App Queue. The AI worker will stop retrying this ticket.</p>
      <div className={styles.actions}>
        <button type="button" className={`${styles.control} ${styles.primaryControl}`} disabled={actionsDisabled}
          onClick={() => void record("take_over")}>Confirm takeover</button>
        <button type="button" className={styles.control} disabled={!!pending} onClick={cancelTakeover}>Cancel</button>
      </div>
    </div>}
    {(pending || notice) && <p role="status">{pending ? "Recording staff action…" : notice}</p>}
    {error && <p role="alert">{error} <button type="button" className="btn-outline btn-sm" disabled={actionsDisabled} onClick={() => void refresh()}>Refresh current activity</button></p>}
  </section>;
}

/** Shared links name the AI Apply Queue. On the AE Queue they stay on the AE Queue. */
const inQueue = (href: string, pathname: string | null) =>
  pathname === "/ai-apply-queue/ae" ? href.replace(/^\/ai-apply-queue(?=\?)/, pathname) : href;

export function RunDetails({ activity, candidateId, applicationId, jobId, job, current = true, currentRunId, staffActionsAllowed = true, applied = false, refreshing = false,
  runHref = aiApplyRunHref, onNavigate, onReconciled, onHandoffChange }: Omit<Props, "title">) {
  const pathname = usePathname();
  const [syncResult, setSyncResult] = useState("");
  const [checkingProof, setCheckingProof] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const syncBusy = useRef(false);
  async function retryStageUpdate() {
    if (!current || refreshing || !activity || activity.status !== "receipt_sync_pending" || syncBusy.current) return;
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
  const linkedJobId = jobId || job?.id;
  const jobSource = job?.source && aiApplySourceOptions.find(([key]) => key === job.source)?.[1];
  const action = current && staffActionsAllowed && !applied ? aiApplyResolutionLink(activity, candidateId, applicationId, linkedJobId) : null;
  const blocked = current && !applied && staffActionsAllowed && !handoffHold(activity) && handoffStage(activity) !== "expired" && !activity.submissionStartedAt && !activity.receiptConfirmedAt && !activity.receiptReference &&
    ["needs_human", "failed", "routing_blocked"].includes(activity.status);
  const original = activity.pendingQuestions === null ? [] : [...new Set(activity.missingQuestions)];
  const questions = blocked ? (activity.pendingQuestions === undefined ? original : activity.pendingQuestions ?? []) : [];
  const reported = original.filter(question => !questions.includes(question));
  const terminalWorkerBlock = activity.requestId && activity.completedAt && canTakeOverAiWorkerBlock(activity.status, activity.reason);
  const needsCompletedRun = activity.reason === "chrome_window_not_ready" || activity.reason === "resume_not_verified";
  const canRecover = blocked && (!needsCompletedRun || (!applied && terminalWorkerBlock));
  const kind = canRecover ? aiApplyStaffHandoff(activity.reason) ?? (terminalWorkerBlock ? "manual" : null) : null;
  const runId = activity.requestId || activity.routingEventId || currentRunId;
  const ticketHref = inQueue(aiApplyTicketHref(applicationId, activity.status, applied), pathname);
  const takenOver = activity.reason === "manual_takeover" || activity.status === "manual_takeover";
  const verifyProof = current && staffActionsAllowed && !applied && canVerifyWorkerSubmission(activity);
  const confirmedPosting = safeActivityUrl(activity.receiptPostingUrl);
  return <StaffWorkSurface className={styles.detail} applicationId={applicationId} runId={current && !applied ? runId : null}>
    <nav className={styles.recordLinks} aria-label="Linked records">
      <Link className={styles.control} href={ticketHref} onClick={onNavigate}><ClipboardList aria-hidden="true" />Application ticket</Link>
      <Link className={styles.control} href={`/candidates/${encodeURIComponent(candidateId)}`} onClick={onNavigate}>
        <UserRound aria-hidden="true" />Candidate profile</Link>
    </nav>
    <section className={styles.outcome} aria-label="Run outcome">
      <RunBadge status={activity.status} reason={activity.reason} pending={current ? activity.pendingQuestions : undefined} applied={applied} answerPriority={current && activity.answerPriority} />
      {current && !applied && <HandoffSummary activity={activity} />}
      {activity.reason && <div className={styles.reason}>
        {applied && activity.status !== "submitted" && <small>Earlier AI run</small>}
        <p>{aiApplyActivityReason(activity)}</p>
        <small>Recorded reason <code>{activity.reason}</code></small></div>}
      {activity.informationReason === "account_email_differs_from_answers" && <aside aria-label="Run information">
        <p>The candidate profile email was used for the employer account.</p>
        <p>Review the approved email answer in the candidate profile.</p>
      </aside>}
      {!current && <p className={styles.historyNote}>This is an earlier attempt.{" "}
        {currentRunId ? <QueueLink className={styles.textLink} href={runHref(currentRunId)}>View current activity</QueueLink> :
          <Link className={styles.textLink} href={ticketHref}>View ticket</Link>}</p>}
      {current && activity.status === "submission_unknown" && !activity.nativeLinkedInAttempt && <p role="status">Check the employer’s record before another attempt. Automatic retry is on hold.</p>}
    </section>
    {current && staffActionsAllowed && !applied && linkedJobId && !activity.attemptId &&
      ["review_ready","expired","proof_pending"].includes(handoffStage(activity)??"") &&
      <HumanProofPanel key={[applicationId,candidateId,linkedJobId,activity.requestId,activity.attempt,handoffStage(activity)].join("/")}
        applicationId={applicationId} candidateId={candidateId} jobId={linkedJobId} run={activity.requestId}
        attempt={activity.attempt} stage={handoffStage(activity)??""} disabled={refreshing}
        onRecorded={message=>{if(onHandoffChange)onHandoffChange(message);else onReconciled?.();}}/>}
    {verifyProof && activity.requestId && activity.attemptId && activity.submissionStartedAt && <section className={styles.nextAction} aria-label="Worker submission evidence">
      <fieldset className={styles.actionFields} disabled={refreshing}>
        <button type="button" className={styles.control} aria-expanded={checkingProof} onClick={() => setCheckingProof(open => !open)}>Verify submission evidence</button>
        {checkingProof && <SubmissionProofForm key={activity.attemptId} applicationId={applicationId} runId={activity.requestId}
          attemptId={activity.attemptId} startedAt={activity.submissionStartedAt}
          onRecorded={message => { if (onHandoffChange) onHandoffChange(message); else onReconciled?.(); }} />}
      </fieldset>
    </section>}
    {action && !verifyProof && <section className={styles.nextAction} aria-label="Staff action">
      <h3>{activity.status === "manual_takeover" || activity.reason === "manual_takeover" ? "Continue manually" : "What staff should do"}</h3>
      <QueueLink className={`${styles.control} ${styles.nextLink}`} href={inQueue(action.href, pathname)} onClick={onNavigate}>
        {kind === "manual" && action.href === ticketHref ? "Open the manual application ticket" : action.label}<ArrowRight aria-hidden="true" />
      </QueueLink>
      {kind === "manual" && action.href !== ticketHref && <Link className={styles.textLink} href={ticketHref} onClick={onNavigate}>Open the manual application ticket</Link>}
    </section>}
    {current && activity.status === "receipt_sync_pending" && <section className={styles.nextAction} aria-label="TalentOS stage update">
      <p>Use the recorded receipt to retry the TalentOS stage update.</p>
      <button type="button" className={styles.control} disabled={syncing || refreshing} onClick={() => void retryStageUpdate()}>
        {syncing ? "Updating stage…" : "Retry TalentOS stage update"}
      </button>
    </section>}
    {syncResult && <p role="status">{syncResult}</p>}
    {!!questions?.length && <section className={styles.nextAction} aria-label="Required questions">
      <h3>Questions to answer</h3>
      {kind === "answers" && <p>After the last required answer is approved, this ticket gets priority on the next available eligible worker slot. No reset is needed. Other paused tickets stay paused.</p>}
      <ul className={styles.questions}>{questions.map(question => <li key={question}>
        <Link className={`${styles.control} ${styles.nextLink}`} href={aiApplyAnswerHref(candidateId, applicationId, question)} onClick={onNavigate}>
          {question}<ArrowRight aria-hidden="true" />
        </Link>
      </li>)}</ul>
    </section>}
    {!!reported.length && <section className={styles.nextAction} aria-label="Questions reported in this attempt">
      <h3>Questions reported in this attempt</h3>
      {blocked && <p>These questions no longer need answers. Check the draft to see what the worker filled.</p>}
      <ul className={styles.questions}>{reported.map(question => <li key={question}>{question}</li>)}</ul>
    </section>}
    {current && <EmployerAccountReview candidateId={candidateId} applicationId={applicationId} readOnly={!staffActionsAllowed || applied || refreshing} />}
    {kind && runId && <StaffHandoffActions key={runId} runId={runId} kind={kind} reason={activity.reason!} disabled={refreshing} onRefresh={onHandoffChange} />}
    <section className={styles.runInformation} aria-label="Run information">
      <h3>Run information</h3>
      <dl className={styles.metadata}>
      <div><dt>Worker PC</dt><dd>{activity.workerLabel || activity.workerId || "Unassigned"}</dd></div>
      {activity.workerId && <div><dt>PC last seen</dt><dd><RunTime value={activity.workerLastSeenAt} /></dd></div>}
      <div><dt>{takenOver ? "Taken over by" : "Requested by"}</dt><dd>{activity.requestedByName || (!takenOver && activity.requestedBy) || "Unavailable"}</dd></div>
      {jobSource && <div><dt>Job source</dt><dd>{jobSource}</dd></div>}
      <div><dt>Job platform</dt><dd><JobPlatformBadge job={job} compact /></dd></div>
      <div><dt>{takenOver ? "Taken over at" : "Requested"}</dt><dd><RunTime value={activity.createdAt} /></dd></div>
      {activity.nextPickupAt && <div><dt>Next worker opening</dt><dd><RunTime value={activity.nextPickupAt} /></dd></div>}
      <div><dt>Started</dt><dd><RunTime value={activity.startedAt} /></dd></div>
      <div><dt>Finished</dt><dd><RunTime value={activity.completedAt} /></dd></div>
      {activity.submissionStartedAt && <div><dt>Submission attempt</dt><dd><RunTime value={activity.submissionStartedAt} /></dd></div>}
      {activity.receiptConfirmedAt && <div><dt>{activity.staffVerifiedReceipt ? "Staff verification time" : activity.emailVerifiedReceipt ? "Recorded by TalentOS" : "Delivery confirmed"}</dt><dd><RunTime value={activity.receiptConfirmedAt} /></dd></div>}
      {activity.emailVerifiedReceipt && <div><dt>Confirmed by LinkedIn email</dt><dd><RunTime value={activity.receiptProviderSentAt} /></dd></div>}
      {activity.workerConfirmationImage && activity.receiptConfirmedAt && activity.requestId && <div><dt>Worker evidence</dt><dd>
        <a href={`/api/ai-apply-queue/runs/${encodeURIComponent(activity.requestId)}/confirmation-image`} className={styles.textLink}
          target="_blank" rel="noopener noreferrer">View worker confirmation screenshot</a></dd></div>}
      {activity.staffVerifiedReceipt && <div><dt>Worker submission verified by</dt><dd>{activity.receiptVerifiedByName || "Staff"}</dd>
        {activity.receiptProofId && <dd><RecordedProof applicationId={applicationId} proofId={activity.receiptProofId} /></dd>}</div>}
      {confirmedPosting && <div><dt>Delivery evidence</dt><dd><a href={confirmedPosting} className={styles.textLink} target="_blank"
        rel="noopener noreferrer">LinkedIn confirmed on the posting</a></dd></div>}
      {activity.receiptReference && !activity.staffVerifiedReceipt && !activity.emailVerifiedReceipt && !activity.receiptPostingUrl &&
        <div><dt>{activity.receiptEvidenceType === "worker_browser" ? "Application reference seen by the worker" : "Signed provider receipt"}</dt><dd><code>{activity.receiptReference}</code></dd></div>}
      <div><dt>Worker attempts</dt><dd>{activity.attempt}</dd></div>
      {activity.requestId && <div><dt>Request ID</dt><dd><code>{activity.requestId}</code></dd></div>}
      </dl>
    </section>
    {activity.requestId && <FreefallShadowEvidence requestId={activity.requestId} completedAt={activity.completedAt} />}
    {activity.requestId && <FreefallRecoveryEvidence requestId={activity.requestId} completedAt={activity.completedAt} />}
    <PreviousRuns applicationId={applicationId} onOpenAttempt={onNavigate} runHref={runHref} />
  </StaffWorkSurface>;
}

export function AiApplyHandoff({ applicationId, activity, linkedInSubmit = false, paused = false, retry = false, allowReprint, onQueued }: {
  allowReprint?: boolean;
  applicationId: string;
  activity?: AiApplyActivity | null;
  linkedInSubmit?: boolean;
  paused?: boolean;
  retry?: boolean;
  onQueued: () => void;
}) {
  const [workers, setWorkers] = useState<{ id: string; label: string }[]>([]);
  const [workerId, setWorkerId] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);
  const requestKey = useRef<string | null>(null);
  const reset = retry && !linkedInSubmit && activity?.status === "routing_blocked" &&
    activity.reason === "review_handoff_pending" && activity.canResetAnswerHandoff === true &&
    activity.createdAt && !activity.requestId && !activity.submissionStartedAt &&
    !activity.receiptConfirmedAt && !activity.receiptReference ? activity : null;
  const actionLabel = reset ? "Reset" : linkedInSubmit ? "Submit LinkedIn application" : retry ? "Retry AI Auto Apply" : "Send to AI Auto Apply";

  const canReprint = allowReprint && retry && !linkedInSubmit && activity?.status === "routing_blocked" &&
    activity.reason === "approved_pdf_unavailable" && !activity.requestId && !activity.submissionStartedAt &&
    !activity.receiptConfirmedAt && !activity.receiptReference;

  async function send(reprint = false) {
    if (reprint && !canReprint) return;
    if (paused || sending.current || sent || (workers.length > 1 && !workerId)) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      if (reset) {
        // Some review handoffs have no routing event. Keep the exact timestamp for the server's version check.
        const response = await fetch(`/api/ai-apply-queue/${encodeURIComponent(applicationId)}/reset`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ runId: reset.routingEventId ?? null, createdAt: reset.createdAt, workerId: null }),
        });
        const result = await response.json();
        if (!response.ok || result.reason || result.status !== "queued") {
          throw new Error(result.error || (result.reason && aiApplyReason(result.reason)) || "Could not confirm the reset. Refresh this ticket.");
        }
        setSent(true);
        onQueued();
        return;
      }
      requestKey.current ??= crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join("-");
      const res = await fetch("/api/ai-apply-queue", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": requestKey.current },
        body: JSON.stringify({ applicationId, ...(workerId && { workerId }), ...(reprint && { reprint: true }),
          ...(!linkedInSubmit && { manualSelection: true }), ...(linkedInSubmit && { intent: "submit_linkedin" }) }),
      });
      const result = await res.json();
      if (result.status === "routing_blocked" && isAiApplyAttentionHandoffReason(result.reason)) {
        setSent(true);
        setError("Added to AI Apply attention. TalentOS needs a verified portal route or matching online worker before preparation can start.");
        onQueued();
        return;
      }
      if (!res.ok) {
        if (res.status < 500) requestKey.current = null;
        if (result.reason === "multiple_candidate_workers") {
          const pcs = await fetch(`/api/ai-apply-queue?applicationId=${encodeURIComponent(applicationId)}&manualSelection=true`, { cache: "no-store" });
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
    {reset && <p>Reset sends this ticket to the first eligible PC for a fresh check using the current approved résumé and answers. Submission stays manual.</p>}
    {workers.length > 1 && <label>Registered worker PC
      <select className="input" value={workerId} disabled={busy || sent} onChange={e => { setWorkerId(e.target.value); requestKey.current = null; }}>
        <option value="">Select a PC</option>
        {workers.map(worker => <option key={worker.id} value={worker.id}>{worker.label}</option>)}
      </select></label>}
    <button type="button" className="btn-primary btn-sm" disabled={paused || busy || sent || (workers.length > 1 && !workerId)} onClick={() => void send()}>
      {sent ? "Request recorded" : busy ? "Queuing…" : actionLabel}
    </button>
    {canReprint && <>
      <p>If the original P29 file is missing, TalentOS can print this ticket’s approved version again.
        It checks the saved content and layout, keeps the original receipt and records the new PDF separately. Submission stays manual.</p>
      <button type="button" className="btn-outline btn-sm" disabled={paused || busy || sent || (workers.length > 1 && !workerId)}
        onClick={() => void send(true)}>Reprint approved version and retry</button>
    </>}
    {paused && <p className="muted">LinkedIn submission is paused.</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function AiApplyDialog({ title, contextLabel, activity, candidateId, applicationId, jobId, job, staffActionsAllowed, applied,
  allowHandoff, retryHandoff = false, allowReprint, onQueued, onReconciled, onHandoffChange }: Props & {
  allowReprint?: boolean;
  allowHandoff?: boolean; retryHandoff?: boolean; onQueued?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const canHandoff = Boolean(allowHandoff && !handoffHold(activity));
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><button type="button" className={`${styles.control} ${styles.detailsLink}`}>
      <ListChecks aria-hidden="true" />{activity ? retryHandoff ? "Retry AI Auto Apply" : "AI run details" : "Send to AI Auto Apply"}
    </button></DialogTrigger>
    <DialogContent className={styles.dialog}>
      <DialogHeader className={styles.dialogHeader}><DialogTitle>{title}</DialogTitle><DialogDescription>{contextLabel || "AI Auto Apply"}</DialogDescription></DialogHeader>
      <div className={styles.dialogBody}>
        <RunDetails {...{ activity, candidateId, applicationId, jobId, job, staffActionsAllowed, applied, onReconciled, onHandoffChange }}
          onNavigate={() => setOpen(false)} />
        {canHandoff && <AiApplyHandoff applicationId={applicationId} activity={activity} retry={retryHandoff} allowReprint={allowReprint}
          onQueued={() => { setOpen(false); onQueued?.(); }} />}
      </div>
    </DialogContent>
  </Dialog>;
}

export function LinkedRunDialog({ onReconciled }: { onReconciled: () => void }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const run = params.get("run");
  if (run === null) return null;
  function close() {
    const url = new URL(window.location.href);
    url.searchParams.delete("run");
    replaceQueueUrl(url.pathname + url.search + url.hash);
  }
  function runHref(runId: string) {
    const next = new URLSearchParams(params.toString());
    next.set("run", runId);
    return `${pathname}?${next}`;
  }
  return <ExactRunDialog key={run} run={run} runHref={runHref} close={close} onReconciled={onReconciled} />;
}

function ExactRunDialog({ run, runHref, close, onReconciled }: {
  run: string; runHref: (runId: string) => string; close: () => void; onReconciled: () => void;
}) {
  const [ticket, setTicket] = useState<LinkedAiApplyTicket | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [loadedVersion, setLoadedVersion] = useState(-1);
  const [handoffMessage, setHandoffMessage] = useState("");
  const refreshing = loadedVersion !== version;
  // Where this dialog opened, so focus returns to its opener only while still there.
  const pathname = usePathname();
  useEffect(() => {
    const controller = new AbortController();
    const stop = watchAiApplyQueue(async () => {
      try {
        if (!run) throw new Error("Invalid AI activity link.");
        const res = await fetch(`/api/ai-apply-queue/runs/${encodeURIComponent(run)}`, { signal: controller.signal, cache: "no-store" });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || "This AI activity is unavailable.");
        if (!controller.signal.aborted) {
          setTicket(body);
          setError("");
          setLoadedVersion(version);
        }
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Could not open this run.");
      }
    }, 5000);
    return () => { stop(); controller.abort(); };
  }, [run, version]);
  function retryDetails() {
    setError("");
    setVersion(n => n + 1);
  }
  function refreshActivity(message?: string) {
    if (message) setHandoffMessage(message);
    retryDetails();
    onReconciled();
  }
  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className={styles.dialog} onCloseAutoFocus={event => {
      event.preventDefault();
      if (window.location.pathname !== pathname || new URLSearchParams(window.location.search).has("run")) return;
      const opener = document.getElementById(`ai-queue-run-link-${run}`) ?? document.getElementById("ai-apply-heading");
      opener?.focus({ preventScroll: true });
    }}>
      <DialogHeader className={styles.dialogHeader}><DialogTitle>{ticket?.jobs?.title || "AI run details"}</DialogTitle>
        <DialogDescription>{ticket && [ticket.app_number && `A#${ticket.app_number}`, ticket.candidates?.name, ticket.jobs?.company].filter(Boolean).join(" · ") || "AI Auto Apply"}</DialogDescription></DialogHeader>
      <div className={styles.dialogBody} aria-busy={refreshing && !error}>
        {handoffMessage && <p className={styles.resetSummary} role="status">{handoffMessage}</p>}
        {error && <p role="alert">{error} <button type="button" className="btn-outline btn-sm" onClick={retryDetails}>Try again</button></p>}
        {ticket?.candidates ? <RunDetails activity={ticket.ai_apply} applicationId={ticket.id} job={ticket.jobs}
            candidateId={ticket.candidates.id} current={ticket.current} currentRunId={ticket.currentRunId} runHref={runHref}
            staffActionsAllowed={canShowStaffActions(ticket) && !error} applied={isAppliedTicket(ticket)} refreshing={refreshing || !!error}
            onReconciled={refreshActivity} onHandoffChange={refreshActivity} />
          : !error && <p role="status">Loading run details…</p>}
      </div>
    </DialogContent>
  </Dialog>;
}
