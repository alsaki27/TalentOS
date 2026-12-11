"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./queue.module.css";

export interface RecoveryLookupObservation {
  id: string; event_type: string; login_email: string; identity_matched: boolean;
}
export interface RecoveryLookupMailbox { id: string; email: string }
type LookupState = { status: "verified"; category: "password_reset" | "email_verification"; receivedAt: string }
  | { status: "unverified" | "unavailable" };

export function matchingRecoveryMailboxes(observation: RecoveryLookupObservation | undefined,
  mailboxes: RecoveryLookupMailbox[]): RecoveryLookupMailbox[] {
  if (!observation?.identity_matched ||
      !["signup_submitted", "reset_submitted"].includes(observation.event_type) ||
      !observation.login_email) return [];
  return mailboxes.filter(mailbox => mailbox.email.toLowerCase() === observation.login_email.toLowerCase());
}

export function RecoveryEmailLookup({ applicationId, observation, mailboxes }: {
  applicationId: string; observation: RecoveryLookupObservation | undefined; mailboxes: RecoveryLookupMailbox[];
}) {
  const [mailboxId, setMailboxId] = useState("");
  const [lookup, setLookup] = useState<LookupState | null>(null);
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const choices = matchingRecoveryMailboxes(observation, mailboxes);

  useEffect(() => {
    controller.current?.abort();
    setMailboxId(""); setLookup(null); setBusy(false);
    return () => controller.current?.abort();
  }, [applicationId, observation?.id]);

  if (!observation?.identity_matched || !["signup_submitted", "reset_submitted"].includes(observation.event_type)) return null;

  async function find() {
    if (!observation || !choices.some(mailbox => mailbox.id === mailboxId) || busy) return;
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setLookup(null);
    try {
      const query = new URLSearchParams({ sourceObservationId: observation.id, mailboxAccountId: mailboxId });
      const response = await fetch(`/api/ai-apply-queue/${encodeURIComponent(applicationId)}/recovery-email?${query}`,
        { cache: "no-store", signal: request.signal });
      const data = await response.json();
      if (!response.ok) throw new Error("lookup failed");
      if (data?.status === "verified" &&
          ["password_reset", "email_verification"].includes(data.evidence?.subject) &&
          Number.isFinite(Date.parse(data.evidence?.receivedAt))) {
        setLookup({ status: "verified", category: data.evidence.subject, receivedAt: data.evidence.receivedAt });
      } else if (data?.status === "unverified") setLookup({ status: "unverified" });
      else setLookup({ status: "unavailable" });
    } catch {
      if (!request.signal.aborted) setLookup({ status: "unavailable" });
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return <div aria-label="Recovery email lookup">
    <p>Check whether this account request received a matching email. This check does not recover the account.</p>
    {choices.length ? <>
      <label>Connected mailbox
        <select className="input" value={mailboxId} disabled={busy} onChange={event => {
          controller.current?.abort(); setMailboxId(event.target.value); setLookup(null); setBusy(false);
        }}><option value="">Select mailbox</option>{choices.map(mailbox =>
          <option key={mailbox.id} value={mailbox.id}>{mailbox.email}</option>)}</select></label>
      <button className={styles.control} type="button" disabled={busy || !mailboxId} onClick={find}>
        {busy ? "Checking…" : "Check recovery email"}</button>
    </> : <p>No directly addressed connected mailbox is available for this login email.</p>}
    {lookup?.status === "verified" && <p role="status">Verified {lookup.category === "password_reset" ? "password reset" : "email verification"} email received at <time dateTime={lookup.receivedAt}>{new Date(lookup.receivedAt).toLocaleString()}</time>.</p>}
    {lookup?.status === "unverified" && <p role="status">Recovery email unverified.</p>}
    {lookup?.status === "unavailable" && <p role="status">Recovery email check unavailable. Try again later.</p>}
  </div>;
}
