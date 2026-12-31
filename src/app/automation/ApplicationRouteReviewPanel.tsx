"use client";

import { useCallback, useEffect, useState } from "react";
import styles from "./page.module.css";

type RouteCase = {
  id: string;
  routeId: string;
  jobId: string;
  postingKey: string;
  status: string;
  reasonCode: string;
  sourceUrl: string;
  routeKind: string;
  destinationUrl: string | null;
  destinationPlatform: string | null;
  destinationStatus: string;
  routeVersion: number;
  latestObservationId: string | null;
  observedAt: string;
  observationMethod: string;
  evidenceSource: string;
  ownerUserId: string | null;
  updatedAt: string;
};

type PlatformTask = {
  id: string; key: string; platformId: string | null; platformLabel: string | null; host: string; status: string;
  reasonCode: string; representativeJobId: string | null; representativeJobTitle: string | null;
  ownerUserId: string | null; evidence: Record<string, unknown>; affectedRouteCount: number;
  affectedRouteIds: string[]; affectedCaseIds: string[]; createdAt: string; updatedAt: string;
};

export function ApplicationRouteReviewPanel({ canApprove, canResolve }: { canApprove: boolean; canResolve: boolean }) {
  const [cases, setCases] = useState<RouteCase[]>([]);
  const [platformTasks, setPlatformTasks] = useState<PlatformTask[]>([]);
  const [viewerUserId, setViewerUserId] = useState<string | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [corrections, setCorrections] = useState<Record<string, { url: string; routeKind: "external" | "direct_site"; reason: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [jobSearch, setJobSearch] = useState("");
  const [activeJobId, setActiveJobId] = useState("");

  const refresh = useCallback(async () => {
    setError("");
    try {
      const params = new URLSearchParams({ status: "open", limit: "50" });
      if (activeJobId) params.set("jobId", activeJobId);
      const response = await fetch(`/api/admin/application-routes?${params}`, { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not load application route cases.");
      setEnabled(result.enabled === true);
      setViewerUserId(typeof result.viewerUserId === "string" ? result.viewerUserId : null);
      setCases(Array.isArray(result.cases) ? result.cases : []);
      setPlatformTasks(Array.isArray(result.onboarding) ? result.onboarding : []);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load application route cases."); }
  }, [activeJobId]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function review(item: RouteCase, action: "approve" | "reject") {
    const reason = notes[item.id]?.trim() ?? "";
    if (reason.length < 8 || !item.latestObservationId) {
      setError("Add a short review note. A route without a stored observation cannot be approved or rejected here.");
      return;
    }
    setBusy(item.id); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/admin/application-routes/${encodeURIComponent(item.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, reason, observationId: item.latestObservationId,
          expectedRouteVersion: item.routeVersion, idempotencyKey: crypto.randomUUID() }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Route review was not saved.");
      setNotice(action === "approve" ? "The exact observed destination was approved." : "The observed destination was rejected.");
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Route review was not saved."); }
    finally { setBusy(null); }
  }

  async function manageOwnership(item: RouteCase, action: "claim" | "release") {
    const reason = notes[item.id]?.trim() ?? "";
    if (reason.length < 8) { setError("Add a short reason before claiming or releasing this case."); return; }
    setBusy(item.id); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/admin/application-routes/${encodeURIComponent(item.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, reason, expectedRouteVersion: item.routeVersion,
          expectedOwnerUserId: item.ownerUserId, idempotencyKey: crypto.randomUUID() }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || `Could not ${action} route case.`);
      setNotice(action === "claim" ? "You claimed this route case." : "You released this route case.");
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : `Could not ${action} route case.`); }
    finally { setBusy(null); }
  }

  async function proposeCorrection(item: RouteCase) {
    const proposal = corrections[item.id];
    if (!proposal?.url.trim() || proposal.reason.trim().length < 8) {
      setError("Enter the corrected HTTPS link and a reason of at least 8 characters."); return;
    }
    setBusy(item.id); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/admin/application-routes/${encodeURIComponent(item.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "propose_correction", expectedRouteVersion: item.routeVersion,
          expectedObservationId: item.latestObservationId, routeKind: proposal.routeKind,
          destinationUrl: proposal.url.trim(), reason: proposal.reason.trim(), idempotencyKey: crypto.randomUUID() }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Corrected link proposal was not saved.");
      setNotice("Correction proposed. Review the new observation and approve that exact observation separately.");
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Corrected link proposal was not saved."); }
    finally { setBusy(null); }
  }

  async function resolvePlatformTask(item: PlatformTask, status: "ready" | "rejected") {
    const reason = notes[`platform:${item.id}`]?.trim() ?? "";
    if (reason.length < 8) { setError("Add a short note describing the platform onboarding decision."); return; }
    setBusy(`platform:${item.id}`); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/admin/application-routes/onboarding/${encodeURIComponent(item.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status, reason }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Platform onboarding decision was not saved.");
      setNotice(status === "ready" ? "Platform support was marked ready." : "Platform onboarding was rejected.");
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Platform onboarding decision was not saved."); }
    finally { setBusy(null); }
  }

  return <section className={styles.section} aria-label="Application route resolution">
    <div className={styles.heading}><h2>Application route resolution</h2><span>{enabled === true ? `${cases.length} active` : "Off"}</span></div>
    <p className={styles.help}>Route candidates are tied to an exact saved posting observation. External hints stay unresolved until trusted verification or an authorized review. This panel never submits an application.</p>
    <form className={styles.actions} onSubmit={event => {
      event.preventDefault();
      const value = jobSearch.trim();
      if (value && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
        setError("Paste a job UUID from App Queue.");
        return;
      }
      setError("");
      setActiveJobId(value);
    }}>
      <label className={styles.help}>Find route by job ID
        <input aria-label="Route job ID" value={jobSearch} onChange={event => setJobSearch(event.target.value)} placeholder="Job UUID from App Queue" />
      </label>
      <button type="submit">Find job route</button>
      {activeJobId && <button type="button" className={styles.secondary} onClick={() => { setJobSearch(""); setActiveJobId(""); }}>Show recent routes</button>}
    </form>
    {error && <p className={styles.error} role="alert">{error}</p>}{notice && <p className={styles.notice} role="status">{notice}</p>}
    {enabled === null && <p role="status">Loading route cases…</p>}
    {enabled === false && <p>Route observation is disabled on this server.</p>}
    {enabled === true && cases.length === 0 && <p>No application route cases need review.</p>}
    {enabled === true && <section className={styles.section} aria-label="Destination platform onboarding">
      <div className={styles.heading}><h3>Destination platform onboarding</h3><span>{platformTasks.length} open</span></div>
      <p className={styles.help}>Tasks group affected routes by known platform or exact normalized host. Resolving platform readiness does not approve individual routes.</p>
      {platformTasks.length === 0 && <p>No destination platform onboarding tasks are open.</p>}
      {platformTasks.map(item => <article className={styles.ticket} key={item.id}>
        <div className={styles.ticketHead}><div><strong>{item.platformLabel || "Unknown destination platform"} · {item.host}</strong>
          <span>{item.reasonCode.replaceAll("_", " ")} · {item.affectedRouteCount} affected posting route{item.affectedRouteCount === 1 ? "" : "s"}</span></div>
          <span className={styles.status}>{item.status} · {item.key}</span></div>
        <p className={styles.help}>Representative job: {item.representativeJobTitle || item.representativeJobId || "Unavailable"} · Owner: {item.ownerUserId || "Unassigned"}</p>
        {item.representativeJobId && <p><a href={`/jobs/${encodeURIComponent(item.representativeJobId)}`} target="_blank" rel="noopener noreferrer">Open representative job</a></p>}
        <p className={styles.help}>Affected route IDs: {item.affectedRouteIds.slice(0, 8).join(", ") || "None listed"}{item.affectedRouteIds.length > 8 ? " …" : ""}</p>
        <p className={styles.help}>Linked route cases: {item.affectedCaseIds.slice(0, 8).join(", ") || "No route cases"}{item.affectedCaseIds.length > 8 ? " …" : ""}</p>
        <p className={styles.help}>Evidence: {JSON.stringify(item.evidence)}</p>
        {canResolve && <div className={styles.actions}>
          <label className={styles.help}>Resolution note<input aria-label={`Resolution note for ${item.host}`} value={notes[`platform:${item.id}`] ?? ""}
            onChange={event => setNotes(current => ({ ...current, [`platform:${item.id}`]: event.target.value }))} maxLength={500} /></label>
          <button disabled={busy !== null} onClick={() => void resolvePlatformTask(item, "ready")}>{busy === `platform:${item.id}` ? "Saving…" : "Mark platform ready"}</button>
          <button className={styles.secondary} disabled={busy !== null} onClick={() => void resolvePlatformTask(item, "rejected")}>Reject onboarding</button>
        </div>}
      </article>)}
    </section>}
    {cases.map(item => <article className={styles.ticket} key={item.id}>
      <div className={styles.ticketHead}><div><strong>{item.routeKind.replaceAll("_", " ")} · {item.destinationStatus}</strong>
        <span>{item.destinationPlatform || "Unclassified destination"} · {item.reasonCode.replaceAll("_", " ")}</span></div>
        <span className={styles.status}>route v{item.routeVersion} · {item.status}</span></div>
      <p className={styles.help}>Job {item.jobId} · posting {item.postingKey} · observed {new Date(item.observedAt).toLocaleString()}</p>
      <p><a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">Open original posting</a></p>
      {item.destinationUrl && (item.observationMethod === "staff_correction"
        ? <p className={styles.help}>Proposed link (not opened): {item.destinationUrl}</p>
        : <p><a href={item.destinationUrl} target="_blank" rel="noopener noreferrer">Inspect exact destination candidate</a></p>)}
      <p className={styles.help}>Evidence: {item.evidenceSource} · {item.observationMethod} · observation {item.latestObservationId ?? "none"}</p>
      {!item.latestObservationId && <p className={styles.help}>No stored observation yet. Claim this case, then propose a corrected link; any proposal still needs separate exact-observation approval.</p>}
      {canApprove && <div className={styles.actions}>
        {item.ownerUserId === viewerUserId
          ? <button className={styles.secondary} disabled={busy !== null} onClick={() => void manageOwnership(item, "release")}>{busy === item.id ? "Saving…" : "Release claim"}</button>
          : !item.ownerUserId && <button disabled={busy !== null} onClick={() => void manageOwnership(item, "claim")}>{busy === item.id ? "Saving…" : "Claim case"}</button>}
        <span className={styles.help}>Owner: {item.ownerUserId || "Unassigned"}{item.ownerUserId === viewerUserId ? " (you)" : ""}</span>
      </div>}
      {canApprove && item.ownerUserId === viewerUserId && <div className={styles.actions}>
        <label className={styles.help}>Proposed destination URL<input type="url" inputMode="url" maxLength={2048}
          aria-label={`Corrected destination URL for ${item.id}`} value={corrections[item.id]?.url ?? ""}
          onChange={event => setCorrections(current => ({ ...current, [item.id]: { url: event.target.value,
            routeKind: current[item.id]?.routeKind ?? "external", reason: current[item.id]?.reason ?? "" } }))} /></label>
        <label className={styles.help}>Route type<select aria-label={`Corrected route type for ${item.id}`} value={corrections[item.id]?.routeKind ?? "external"}
          onChange={event => setCorrections(current => ({ ...current, [item.id]: { url: current[item.id]?.url ?? "",
            routeKind: event.target.value as "external" | "direct_site", reason: current[item.id]?.reason ?? "" } }))}>
          <option value="external">External application site</option><option value="direct_site">Direct site</option></select></label>
        <label className={styles.help}>Correction reason<input aria-label={`Correction reason for ${item.id}`} maxLength={500}
          value={corrections[item.id]?.reason ?? ""} onChange={event => setCorrections(current => ({ ...current, [item.id]: {
            url: current[item.id]?.url ?? "", routeKind: current[item.id]?.routeKind ?? "external", reason: event.target.value } }))} /></label>
        <button disabled={busy !== null} onClick={() => void proposeCorrection(item)}>Propose corrected link</button>
      </div>}
      {canApprove && <div className={styles.actions}>
        <label className={styles.help}>Review note<input aria-label={`Review note for ${item.id}`} value={notes[item.id] ?? ""}
          onChange={event => setNotes(current => ({ ...current, [item.id]: event.target.value }))} maxLength={500} /></label>
        <button disabled={busy !== null || !item.latestObservationId} onClick={() => void review(item, "approve")}>{busy === item.id ? "Saving…" : item.routeKind === "board_native" ? "Approve observed board route" : "Approve exact destination"}</button>
        <button className={styles.secondary} disabled={busy !== null} onClick={() => void review(item, "reject")}>Reject destination</button>
      </div>}
    </article>)}
  </section>;
}
