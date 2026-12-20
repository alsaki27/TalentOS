"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { safeActivityUrl } from "@/lib/candidateActivity";
import { ACCOUNT_REVIEW_STATES, type AccountReviewState } from "@/lib/employerAccountTicketReview";
import { RecoveryEmailLookup } from "./RecoveryEmailLookup";
import styles from "./queue.module.css";

interface AccountObservation {
  id: string; event_type: string; occurred_at: string; login_email: string; identity_matched: boolean;
}
interface AccountReview {
  id: string; review_state: AccountReviewState; source_observation_id: string;
  proof_id: string | null; reviewed_at: string;
}
interface Context {
  portal: {origin:string;key:string} | null;
  observations: AccountObservation[];
  reviews: AccountReview[];
  credentials?: {status:"none"|"pending"|"confirmed"|"invalid";loginEmail:string|null;source:string|null};
}
interface TicketProof { id:string;file_url:string;file_type:string;uploaded_at:string }

const labels: Record<AccountReviewState,string> = {
  access_verified:"Access verified by staff", challenge_required:"Site challenge required",
  challenge_cleared:"Site challenge cleared", recovery_requested:"Account recovery requested",
  recovery_completed:"Account recovery completed", access_unverified:"Access unverified",
};
const credentialLabels = {none:"No saved credential",pending:"Credential pending",confirmed:"Credential confirmed",invalid:"Credential invalid"} as const;
const verifiedStates: AccountReviewState[] = ["access_verified","challenge_cleared","recovery_completed"];
function reviewTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "Time unavailable" : date.toLocaleString();
}

export function EmployerAccountReview({candidateId,applicationId,readOnly}: {candidateId:string;applicationId:string;readOnly:boolean}) {
  const [context,setContext] = useState<Context | null>(null);
  const [proofs,setProofs] = useState<TicketProof[]>([]);
  const [observationId,setObservationId] = useState("");
  const [state,setState] = useState<AccountReviewState>("access_unverified");
  const [proofId,setProofId] = useState("");
  const [attested,setAttested] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [refresh,setRefresh] = useState(0);
  const key = useRef<string | null>(null);
  const locked = useRef(false);
  const reviewUrl = `/api/ai-apply-queue/${encodeURIComponent(applicationId)}/account-review`;

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      fetch(reviewUrl,{cache:"no-store",signal:controller.signal}),
      fetch(`/api/applications/${encodeURIComponent(applicationId)}/proof`,{cache:"no-store",signal:controller.signal}),
    ]).then(async ([reviewResponse,proofResponse]) => {
      const review = await reviewResponse.json();
      if (!reviewResponse.ok) throw new Error(review?.error || "Could not load account review.");
      if (!Array.isArray(review?.observations) || !Array.isArray(review?.reviews)) {
        throw new Error("Account review data is incomplete. Reload the review to try again.");
      }
      const attachments = proofResponse.ok ? await proofResponse.json() : [];
      if (!controller.signal.aborted) {
        setContext(review);
        setProofs(Array.isArray(attachments) ? attachments.filter((proof:TicketProof) =>
          ["image/png","image/jpeg","image/webp"].includes(proof.file_type) &&
          Date.parse(proof.uploaded_at) >= Date.now()-86_400_000 && safeActivityUrl(proof.file_url)) : []);
        setError("");
      }
    }).catch(cause => {
      if (controller.signal.aborted) return;
      setContext(null);
      setProofs([]);
      setError(cause instanceof Error ? cause.message : "Could not load account review.");
    });
    return () => controller.abort();
  }, [applicationId,reviewUrl,refresh]);

  const observation = context?.observations.find(item => item.id === observationId);
  const verified = verifiedStates.includes(state);
  const sourceMatchesState = state === "challenge_required" ? observation?.event_type === "challenge_page" :
    state === "recovery_requested" ? ["reset_page","reset_submitted"].includes(observation?.event_type ?? "") : true;
  const latest = context?.reviews[0];
  const selectedProof = proofs.find(item => item.id === proofId);
  function changeSelection() { key.current = null; setAttested(false); setNotice(""); }

  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || !observation || !attested || !sourceMatchesState ||
        (verified && (!observation.identity_matched || !proofId))) return;
    locked.current = true; setBusy(true); setError(""); setNotice("");
    key.current ??= crypto.randomUUID();
    try {
      const response = await fetch(reviewUrl, {method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({state,sourceObservationId:observation.id,proofId:verified ? proofId : null,
          idempotencyKey:key.current})});
      const result = await response.json();
      if (!response.ok || !result.review?.id) throw new Error(result.error || "Could not record account review.");
      setNotice("Account review recorded. This does not submit an application or resume the worker.");
      key.current = null; setAttested(false); setRefresh(value => value+1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not record account review."); }
    finally { locked.current = false; setBusy(false); }
  }

  return <section className={styles.staffActions} aria-label="Employer account review">
    <h3>Employer account</h3>
    {context?.portal && <p>Portal: <code>{context.portal.key}</code></p>}
    {context?.credentials && <p>Credential: {credentialLabels[context.credentials.status]}
      {context.credentials.loginEmail && <> · {context.credentials.loginEmail}</>}
      {context.credentials.source && <> · {context.credentials.source.replaceAll("_"," ")}</>}</p>}
    {context && <p>Account ledger: {context.observations[0]?.event_type.replaceAll("_"," ") ?? "no account activity recorded"}</p>}
    {latest ? <p role="status">Latest review: {labels[latest.review_state]} · <time dateTime={latest.reviewed_at}>{reviewTime(latest.reviewed_at)}</time>
      {latest.proof_id && <> · Proof attached</>}</p> : <p>No staff review recorded for this ticket and portal.</p>}
    {context && !context.portal && <p>This ticket has no resolved employer portal for account review.</p>}
    {context?.portal && !context.observations.length && <p>No account-page observation has been captured for this candidate and portal.</p>}
    {!readOnly && !!context?.portal && !!context.observations.length && <form onSubmit={record} className={styles.proofForm}>
      <label>Account observation
        <select className="input" value={observationId} disabled={busy} onChange={event => {
          setObservationId(event.target.value); changeSelection();
        }}><option value="">Select captured account step</option>{context.observations.map(item =>
          <option key={item.id} value={item.id}>{item.event_type.replaceAll("_"," ")} · {new Date(item.occurred_at).toLocaleString()}
            {item.login_email ? ` · ${item.login_email}` : ""}</option>)}</select></label>
      {observation && <p>{observation.login_email ?
        observation.identity_matched ? "Login email matches the candidate or an approved alias." : "Login email is not verified for this candidate." :
        "No login email was captured."}</p>}
      {context.portal && <RecoveryEmailLookup candidateId={candidateId} observation={observation} portalOrigin={context.portal.origin} />}
      <label>Staff review outcome
        <select className="input" value={state} disabled={busy} onChange={event => {
          setState(event.target.value as AccountReviewState); changeSelection();
        }}>{ACCOUNT_REVIEW_STATES.map(value => <option key={value} value={value}>{labels[value]}</option>)}</select></label>
      {verified && <>
        <p>Verify the account step in the candidate’s registered browser. Use an image of the logged-in page indicator, and crop or redact passwords, one-time codes, reset links, and unrelated personal data before upload.</p>
        <label>Ticket proof image
          <select className="input" value={proofId} disabled={busy} onChange={event => {setProofId(event.target.value);changeSelection();}}>
            <option value="">Select proof uploaded in the last 24 hours</option>{proofs.map(item =>
              <option key={item.id} value={item.id}>{new Date(item.uploaded_at).toLocaleString()} · {item.file_type}</option>)}</select></label>
        {selectedProof && safeActivityUrl(selectedProof.file_url) && <a className={styles.textLink} href={safeActivityUrl(selectedProof.file_url)!}
          target="_blank" rel="noopener noreferrer">View selected proof</a>}
        <p><Link className={styles.textLink} href={`/application-queue?applicationId=${encodeURIComponent(applicationId)}`}>
          Upload a proof image on the application ticket</Link> <button className={styles.control} type="button" disabled={busy}
            onClick={() => setRefresh(value => value+1)}>Refresh attachments</button></p>
      </>}
      {observation && !sourceMatchesState && <p role="alert">Select a matching challenge or reset observation for this outcome.</p>}
      <label className={styles.proofAttestation}><input type="checkbox" checked={attested} disabled={busy}
        onChange={event => setAttested(event.target.checked)} />I checked this account step for the ticket candidate and portal.</label>
      <button className={styles.control} disabled={busy || !observation || !attested || !sourceMatchesState ||
        (verified && (!observation.identity_matched || !proofId))}>
        {busy ? "Recording review…" : "Record account review"}</button>
    </form>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error} <button className={styles.control} type="button" onClick={() => setRefresh(value => value+1)}>Retry</button></p>}
  </section>;
}
