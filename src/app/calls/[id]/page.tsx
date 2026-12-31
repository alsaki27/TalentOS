"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { CallMatchControls } from "@/components/calls/CallMatchControls";
import { formatCallDate, formatOffset, type CallSummary } from "@/components/calls/shared";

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
      <h3>{title}</h3>
      <ul>{entries.map((entry, i) => <li key={i}>{entryText(entry)}</li>)}</ul>
    </>
  );
}

export default function CallDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [english, setEnglish] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/calls/${id}`, { cache: "no-store" });
    if (!res.ok) { setData(null); setError(res.status === 404 ? "Call not found." : "Could not load this call."); return; }
    setError("");
    setData(await res.json());
  }, [id]);

  useEffect(() => { load(); }, [load]);

  function seek(ms: number) {
    const player = audio.current;
    if (!player) return;
    player.currentTime = ms / 1000;
    player.play().catch(() => {});
  }

  async function decide(actionId: string, state: "approved" | "dismissed") {
    const res = await fetch(`/api/calls/${id}/actions/${actionId}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state }),
    });
    if (!res.ok) { alert("Could not save that decision."); return; }
    load();
  }

  if (error) return <div className="alert alert-error">{error}</div>;
  if (!data) return <div className="empty">Loading call...</div>;
  const { call, segments, minutes, actionItems, isAdmin } = data;
  const startOf = new Map(segments.map((s) => [s.segmentId, s.startMs]));

  return (
    <>
      <div className="page-header">
        <div>
          <Link href="/calls" className="muted">Back to calls</Link>
          <h1>{call.title}</h1>
          <div className="page-kicker">
            {formatCallDate(call.startedAt)} · {formatOffset(call.durationMs)}
            {call.candidateId && <> · <Link href={`/candidates/${call.candidateId}?tab=Calls`}>{call.candidateName}</Link></>}
          </div>
          {call.attendees.length > 0 && <div className="page-kicker">{call.attendees.map((a) => a.name).join(", ")}</div>}
        </div>
        <span className="badge">{call.processingState}</span>
      </div>

      {isAdmin && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2>Matching and email</h2>
          {call.processingError && <div className="alert alert-error">{call.processingError}</div>}
          {call.matchReason && <p className="muted">{call.matchReason}</p>}
          <CallMatchControls callId={call.id} kind={call.kind} matchState={call.matchState}
            proposedCandidateId={call.proposedCandidateId} proposedCandidateName={call.proposedCandidateName} onChanged={load}
            canRetry={call.processingState === "failed" || Boolean(call.processingError?.startsWith("needs_review"))} />
          <p>
            Email: {data.emails?.length
              ? data.emails.map((e) => `${e.recipient} ${e.state}${e.error ? ` (${e.error})` : ""}`).join(", ")
              : "not queued"}
          </p>
          {call.sharepointUrl && /^https:\/\//i.test(call.sharepointUrl) && (
            <a href={call.sharepointUrl} target="_blank" rel="noreferrer">Open in SharePoint</a>
          )}
        </div>
      )}

      {call.hasAudio
        ? <audio ref={audio} controls preload="none" src={`/api/calls/${call.id}/audio`} style={{ width: "100%", marginBottom: 16 }} />
        : <div className="muted" style={{ marginBottom: 16 }}>No recording is available.</div>}

      {minutes && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2>Minutes</h2>
          <p>{minutes.overview}</p>
          <MinutesList title="Discussion" entries={minutes.points} />
          <MinutesList title="Decisions" entries={minutes.decisions} />
          <MinutesList title="Open questions" entries={minutes.openQuestions} />
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <h2>Action items</h2>
        {actionItems.length === 0 ? <div className="muted">No action items.</div> : (
          <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: 8 }}>
            {actionItems.map((item) => (
              <li key={item.id} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <span>{item.description}</span>
                {item.owner && <span className="muted">Owner: {item.owner}</span>}
                {item.due && <span className="muted">Due: {item.due}</span>}
                <span className="badge">{item.state}</span>
                {call.hasAudio && item.segmentId && startOf.has(item.segmentId) && (
                  <button type="button" className="btn btn-compact" onClick={() => seek(startOf.get(item.segmentId!)!)}>
                    Play {formatOffset(startOf.get(item.segmentId)!)}
                  </button>
                )}
                {isAdmin && (
                  <>
                    <button type="button" className="btn btn-compact" disabled={item.state === "approved"} onClick={() => decide(item.id, "approved")}>Approve</button>
                    <button type="button" className="btn btn-compact" disabled={item.state === "dismissed"} onClick={() => decide(item.id, "dismissed")}>Dismiss</button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <h2>Transcript</h2>
          <div style={{ display: "flex", gap: 8 }}>
            {([[false, "Verbatim"], [true, "English"]] as const).map(([value, label]) => (
              <button key={label} type="button" className={`btn btn-compact${english === value ? " btn-primary" : ""}`}
                aria-pressed={english === value} onClick={() => setEnglish(value)}>{label}</button>
            ))}
          </div>
        </div>
        {segments.length === 0 ? <div className="muted">No transcript yet.</div> : segments.map((s) => (
          <div key={s.segmentId} style={{ display: "flex", gap: 10, padding: "6px 0", alignItems: "baseline" }}>
            <button type="button" className="btn btn-compact" disabled={!call.hasAudio} onClick={() => seek(s.startMs)}
              aria-label={`Play from ${formatOffset(s.startMs)}`}>{formatOffset(s.startMs)}</button>
            <div>
              <strong>{s.speaker}</strong>{" "}
              <span>{(english ? s.englishText || s.finalText : s.finalText) ?? <span className="muted">Not processed yet</span>}</span>
              {s.needsReview && <span className="badge badge-warning" style={{ marginLeft: 6 }}>Needs review</span>}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
