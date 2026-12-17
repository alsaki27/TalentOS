"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./CandidateProfileOverview.module.css";

export const EMPLOYER_TERMS_VERSION = "employer-terms-v1";

export type EmployerTermsState = {
  authorized: boolean; authorizationVersion: string | null; authorizedBy: { id: string; name: string | null } | null;
  authorizedAt: string | null; revokedAt: string | null; note: string | null; botAcceptanceEnabled: boolean;
};

export function describeEmployerTerms(state: EmployerTermsState | null): string {
  if (!state || !state.authorized) return "Not authorized";
  const date = state.authorizedAt ? new Date(state.authorizedAt).toISOString().slice(0, 10) : "unknown date";
  return `Authorized (${state.authorizationVersion ?? "unknown version"}, by ${state.authorizedBy?.name ?? "unknown"}, ${date})`;
}

export type EmployerTermsViewProps = {
  state: EmployerTermsState | null; loading: boolean; busy: boolean; error: string; notice: string;
  confirmed: boolean; onConfirmedChange: (value: boolean) => void; onAuthorize: () => void; onRevoke: () => void;
};

/** Presentational card. The container below owns loading and saving. */
export function EmployerTermsAuthorizationView(props: EmployerTermsViewProps) {
  const { state, loading, busy, error, notice, confirmed } = props;
  const authorized = state?.authorized === true;
  return <section className={styles.compactCard} aria-labelledby="candidate-employer-terms">
    <div className={styles.compactHeader}>
      <h2 id="candidate-employer-terms">Employer portal terms</h2>
      <span className={styles.statusPill}>{loading ? "Loading" : authorized ? "Authorized" : "Not authorized"}</span>
    </div>
    <p className="muted">Lets the lab PC bot tick an employer portal&apos;s terms checkbox on this candidate&apos;s behalf. Marketing and newsletter boxes are never ticked.</p>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!loading && state && <p>{describeEmployerTerms(state)}</p>}
    {!loading && state && !state.botAcceptanceEnabled && <p className={styles.compactNote} role="status">
      The server switch is off, so the bot will not tick terms yet, even for authorized candidates.</p>}
    {!loading && state && !authorized && <>
      <label>
        <input type="checkbox" checked={confirmed} disabled={busy} onChange={event => props.onConfirmedChange(event.target.checked)} />
        {" "}I confirm the candidate agreed that the bot may accept employer portal terms and conditions for them.
      </label>
      <div className="action-group">
        <button type="button" className="btn-primary btn-sm" disabled={!confirmed || busy} onClick={props.onAuthorize}>
          {busy ? "Saving…" : "Authorize"}</button>
      </div>
    </>}
    {!loading && state && authorized && <div className="action-group">
      <button type="button" className="btn-outline btn-sm" disabled={busy} onClick={props.onRevoke}>{busy ? "Saving…" : "Revoke"}</button>
    </div>}
  </section>;
}

export function EmployerTermsAuthorizationCard({ candidateId }: { candidateId: string }) {
  const endpoint = `/api/candidates/${encodeURIComponent(candidateId)}/employer-terms-authorization`;
  const [state, setState] = useState<EmployerTermsState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    fetch(endpoint, { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error("Could not load the employer terms authorization.");
        const data: EmployerTermsState = await response.json();
        if (!controller.signal.aborted) setState(data);
      })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load the employer terms authorization."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [endpoint]);

  const send = useCallback(async (method: "PUT" | "DELETE", success: string) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint, { method, headers: { "Content-Type": "application/json" },
        body: method === "PUT" ? JSON.stringify({ authorized: true, authorizationVersion: EMPLOYER_TERMS_VERSION }) : undefined });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Could not update the employer terms authorization.");
      setState(body as EmployerTermsState); setConfirmed(false); setNotice(success);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update the employer terms authorization."); }
    finally { busyRef.current = false; setBusy(false); }
  }, [endpoint]);

  return <EmployerTermsAuthorizationView state={state} loading={loading} busy={busy} error={error} notice={notice} confirmed={confirmed}
    onConfirmedChange={setConfirmed} onAuthorize={() => void send("PUT", "Employer portal terms authorized.")}
    onRevoke={() => void send("DELETE", "Employer portal terms authorization revoked.")} />;
}
