"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { CallMatchControls } from "@/components/calls/CallMatchControls";
import {
  emailStatus, errorText, formatCallDate, formatLength, formatOffset, isWorking, processingStatus, type CallSummary,
} from "@/components/calls/shared";

const HEADING = { fontSize: 16, fontWeight: 700, margin: "0 0 10px" } as const;
const SUBHEADING = { fontSize: 13, fontWeight: 700, margin: "14px 0 4px" } as const;
const LIST = { listStyle: "disc", paddingLeft: 20, margin: 0, display: "grid", gap: 4 } as const;
const REFRESH_MS = 20_000;

interface Detail {
  isAdmin: boolean;
  call: CallSummary & {
    attendees: { name: string; attendance: string }[];
    hasAudio: boolean;
    sharepointUrl?: string | null;
  };
  segments: {
    segmentId: string; startMs: number; speaker: string; finalText: string | null; englishText: string | null; needsReview: boolean;
  }[];
  minutes: { overview: string; points: unknown[]; decisions: unknown[]; openQuestions: unknown[] } | null;
  actionItems: { id: string; description: string; owner: string | null; due: string | null; segmentId: string | null; state: string }[];
  emails?: { recipient: string; state: string; error: string | null; sentAt: string | null }[];
}

// Minutes entries are model output stored as JSON; show text whatever the shape.
function entryText(entry: unknown) {
  if (typeof entry === "string") return entry;
  if (entry && typeof entry === "object") {
    const e = entry as Record<string, unknown>;
    const text = e.text ?? e.point ?? e.decision ?? e.question;
    return typeof text === "string" ? text : Object.values(e).filter((v) => typeof v === "string").join(" - ");
  }
  return "";
}

function MinutesList({ title, entries }: { title: string; entries: unknown[] }) {
  if (!entries?.length) return null;
  return (
    <>
      <h3 style={SUBHEADING}>{title}</h3>
      <ul style={LIST}>{entries.map((entry, i) => <li key={i}>{entryText(entry)}</li>)}</ul>
    </>
  );
}

export default function CallDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [english, setEnglish] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const audio = useRef<HTMLAudioElement>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/calls/${id}`, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) {
      // A failed refresh keeps what is already on the page; a call that is gone or closed does not.
      if (res?.status === 404) { setData(null); setError("This call does not exist, or you do not have access to it."); }
      else setError("Could not load this call.");
      return;
    }
    setError("");
    setData(await res.json());
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const working = data ? isWorking(data.call.processingState) : false;
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [working, load]);

  function seek(ms: number) {
    const player = audio.current;
    if (!player) return;
    player.currentTime = ms / 1000;
    player.play().catch(() => {});
  }

  async function send(path: string, body: unknown) {
    setBusy(true); setMessage("");
    const res = await fetch(`/api/calls/${id}/${path}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { setMessage(res ? await errorText(res, "Could not save that.") : "Could not reach TalentOS. Try again."); return; }
    load();
  }

  if (!data) {
    if (!error) return <div className="empty">Loading call...</div>;
    return (
      <div className="empty">
        <p>{error}</p>
        <Link href="/calls" className="btn">See your calls and request access</Link>
      </div>
    );
  }
  const { call, segments, minutes, actionItems, isAdmin } = data;
  const startOf = new Map(segments.map((s) => [s.segmentId, s.startMs]));
  const status = processingStatus(call.processingState, call.processingError);
  const translated = segments.some((s) => s.englishText && s.englishText !== s.finalText);
  const canRetry = call.processingState === "failed" || Boolean(call.processingError?.startsWith("needs_review"));

  return (
    <>
      <div className="page-header">
        <div>
          <Link href="/calls" className="muted">Back to calls</Link>
          <h1>{call.title}</h1>
          <div className="page-kicker">
            {formatCallDate(call.startedAt)} · {formatLength(call.durationMs)}
            {call.candidateId && <> · <Link href={`/candidates/${call.candidateId}?tab=Calls`}>{call.candidateName}</Link></>}
          </div>
          {call.attendees.length > 0 && <div className="page-kicker">{call.attendees.map((a) => a.name).join(", ")}</div>}
        </div>
        {status && <span className={`badge ${status.tone}`}>{status.label}</span>}
      </div>

      {message && <div className="alert alert-error" role="status" style={{ marginBottom: 16 }}>{message}</div>}
      {working && <div className="alert" style={{ marginBottom: 16 }}>The transcript and minutes are still being written. This page updates by itself.</div>}

      {isAdmin && (
        <div className="card" style={{ marginBottom: 16, display: "grid", gap: 10 }}>
          <h2 style={{ ...HEADING, margin: 0 }}>Who can open this call</h2>
          <CallMatchControls callId={call.id} kind={call.kind} matchState={call.matchState} candidateName={call.candidateName}
            proposedCandidateId={call.proposedCandidateId} proposedCandidateName={call.proposedCandidateName}
            matchReason={call.matchReason} category={call.category} proposedCategory={call.proposedCategory} onChanged={load} />
          {data.emails?.map((e) => (
            <div key={e.recipient} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <span>Email to {e.recipient}:</span>
              <span className={`badge ${emailStatus(e.state).tone}`}>{emailStatus(e.state).label}</span>
              {e.sentAt && <span className="muted">{formatCallDate(e.sentAt)}</span>}
              {e.state === "failed" && (
                <>
                  <span className="muted">{e.error} Check that it did not arrive before sending it again.</span>
                  <button type="button" className="btn btn-compact" disabled={busy} onClick={() => send("match", { action: "resend" })}>Send again</button>
                </>
              )}
            </div>
          ))}
          {canRetry && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <span>{call.processingState === "failed" ? "The transcript and minutes could not be written."
                : call.processingError?.includes("no speech") ? "No speech was found in this recording." : "The minutes could not be written."}</span>
              <button type="button" className="btn btn-compact" disabled={busy} onClick={() => send("match", { action: "retry" })}>Try again</button>
            </div>
          )}
          {call.sharepointUrl && /^https:\/\//i.test(call.sharepointUrl) && (
            <a href={call.sharepointUrl} target="_blank" rel="noreferrer">Open in SharePoint</a>
          )}
        </div>
      )}

      {call.hasAudio
        ? <audio ref={audio} controls preload="none" aria-label="Call recording" src={`/api/calls/${call.id}/audio`} style={{ width: "100%", marginBottom: 16 }} />
        : <div className="muted" style={{ marginBottom: 16 }}>There is no audio for this call.</div>}

      {minutes?.overview && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2 style={HEADING}>Minutes</h2>
          <p style={{ margin: 0, whiteSpace: "pre-line" }}>{minutes.overview}</p>
          <MinutesList title="Discussion" entries={minutes.points} />
          <MinutesList title="Decisions" entries={minutes.decisions} />
          <MinutesList title="Open questions" entries={minutes.openQuestions} />
          <p className="muted" style={{ margin: "14px 0 0" }}>Written by AI from the transcript. Check anything important against the recording.</p>
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <h2 style={HEADING}>Action items</h2>
        {actionItems.length === 0 ? <div className="muted">{working ? "Not written yet." : "No action items."}</div> : (
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 12 }}>
            {actionItems.map((item) => {
              const start = item.segmentId ? startOf.get(item.segmentId) : undefined;
              return (
                <li key={item.id} style={{ display: "flex", gap: 12, flexWrap: "wrap", justifyContent: "space-between", alignItems: "center" }}>
                  <div style={{ flex: "1 1 320px", opacity: item.state === "dismissed" ? 0.55 : 1 }}>
                    <div>{item.description}</div>
                    <div className="muted">
                      {[item.owner ? `Owner: ${item.owner}` : "No owner named", item.due && `Due: ${item.due}`,
                        item.state === "approved" ? "Approved" : item.state === "dismissed" ? "Dismissed" : "Not checked by an admin yet"].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    {call.hasAudio && start !== undefined && (
                      <button type="button" className="btn btn-compact" onClick={() => seek(start)}>Play from {formatOffset(start)}</button>
                    )}
                    {isAdmin && item.state !== "approved" && (
                      <button type="button" className="btn btn-compact" disabled={busy} onClick={() => send(`actions/${item.id}`, { state: "approved" })}>Approve</button>
                    )}
                    {isAdmin && item.state !== "dismissed" && (
                      <button type="button" className="btn btn-compact" disabled={busy} onClick={() => send(`actions/${item.id}`, { state: "dismissed" })}>Dismiss</button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <h2 style={HEADING}>Transcript</h2>
          {translated && <div style={{ display: "flex", gap: 8 }}>
            {([[true, "English"], [false, "As spoken"]] as const).map(([value, label]) => (
              <button key={label} type="button" className={`btn btn-compact${english === value ? " btn-primary" : ""}`}
                aria-pressed={english === value} onClick={() => setEnglish(value)}>{label}</button>
            ))}
          </div>}
        </div>
        {segments.length === 0 ? <div className="muted">There is no transcript.</div> : segments.map((s) => (
          <div key={s.segmentId} style={{ display: "flex", gap: 10, padding: "6px 0", alignItems: "baseline" }}>
            <button type="button" className="btn btn-compact" disabled={!call.hasAudio} onClick={() => seek(s.startMs)}
              aria-label={`Play from ${formatOffset(s.startMs)}`}>{formatOffset(s.startMs)}</button>
            <div>
              <strong>{s.speaker}</strong>{" "}
              <span>{(english ? s.englishText || s.finalText : s.finalText) ?? <span className="muted">Not processed yet</span>}</span>
              {s.needsReview && <span className="badge badge-warning" style={{ marginLeft: 6 }} title="The speech recognition was unsure here">Unclear, listen to check</span>}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
