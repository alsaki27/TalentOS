"use client";

import { useEffect, useState } from "react";
import type { PacketAction, readManualPacket } from "@/server/services/aiApplyManualPacket";

type Packet=Awaited<ReturnType<typeof readManualPacket>>;
const stages:Record<Packet["state"],string>={
  available:"Manual assistance available",
  manual:"Staff took over",
  candidate_action:"Candidate must act",
  proof_pending:"Proof pending",
};

export function ManualPacketSummary({packet,busy,change}:{
  packet:Packet; busy:boolean; change:(action:PacketAction)=>void;
}) {
  const p=packet;
  return <div className="queue-stage-meta" style={{overflowWrap:"anywhere"}}>
    <strong>{stages[p.state]}</strong>
    <div>Owner — {p.owner || "A manager must claim this ticket"}</div>
    {p.problem && <div role="alert">{p.problem==="worker_or_review"
      ? "A worker or Review tab has this ticket. Reconcile it before taking over."
      : "Verify the original posting before continuing."}</div>}
    {p.state==="candidate_action" && <p>Only the candidate can complete this step. Coordinate through the approved contact workflow. No message was sent.</p>}
    {p.state==="proof_pending" && <p>Keep the hold. Check the existing submission before any further action.</p>}
    <div>Original posting — {p.source ?? "Check the source on the ticket"}</div>
    <div>Verified employer page — {p.destination ?? "No verified external destination"}</div>
    <small>Only recognized posting identifiers are shown from link queries. Confirm the full posting on the ticket.</small>
    <div>Approved résumé version — <code>{p.resumeVersion}</code></div>
    <strong>Confirmed answers</strong>
    {p.answers.length ? <ul>{p.answers.map(a=><li key={a.question}>{a.question} — {a.value}
      {a.expiresAt && <small> · Expires {a.expiresAt}</small>}</li>)}</ul> : <div>No confirmed answers yet.</div>}
    <strong>Needs a decision</strong>
    {p.unresolved.length ? <ul>{p.unresolved.map(a=><li key={a.question}>{a.question} — {a.reason}</li>)}</ul>
      : <div>No outstanding questions recorded. Check the form with the candidate.</div>}
    <strong>Proof checklist</strong>
    <ol>
      <li>Confirm the candidate, employer and requisition.</li>
      <li>Match the confirmation and time to this application attempt.</li>
      <li>Record the evidence through the existing application workflow. A generic thank-you page is insufficient.</li>
    </ol>
    {p.canChange && p.state!=="proof_pending" && <div>
      {p.state==="available" ? <button type="button" disabled={busy} onClick={()=>change("take_over")}>Take over and hold automation</button> :
        <>
          {p.state==="manual" && <button type="button" disabled={busy} onClick={()=>change("candidate_action")}>Hand off to candidate</button>}
          <button type="button" disabled={busy} onClick={()=>change("proof_pending")}>Hold for proof</button>
          <button type="button" disabled={busy} onClick={()=>change("release")}>No submission occurred · Release hold</button>
        </>}
    </div>}
  </div>;
}

export function ManualPacket({id,onChange}:{id:string;onChange:()=>void}) {
  const path="/api/ai-apply-queue/"+encodeURIComponent(id)+"/manual-packet";
  const [open,setOpen]=useState(false);
  const [packet,setPacket]=useState<Packet|null>(null);
  const [error,setError]=useState(false);
  const [busy,setBusy]=useState(false);
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    if (!open) return;
    const controller=new AbortController();
    const signal=controller.signal;
    void fetch(path,{cache:"no-store",signal}).then(async res=>{
      if (!res.ok) throw new Error();
      const data:Packet=await res.json();
      if(!signal.aborted) setPacket(data);
    }).catch(()=>{if (!signal.aborted) setError(true);});
    return ()=>controller.abort();
  },[open,path,refresh]);
  async function change(action:PacketAction) {
    if (!packet || busy) return;
    if (action==="release" && !window.confirm("Confirm no submission occurred and no one is still working on this application. Release the hold?")) return;
    if (action==="proof_pending" && !window.confirm("Keep this application on hold until the submission is reconciled?")) return;
    setBusy(true);
    try {
      const res=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action,revision:packet.revision})});
      if(!res.ok) throw new Error();
      setPacket(null);
      setRefresh(n=>n+1);
      onChange();
    } catch { setPacket(null);setError(true); }
    finally {setBusy(false);}
  }
  return <details onToggle={e=>{setOpen(e.currentTarget.open);setError(false);setPacket(null);}}>
    <summary>Manual assistance</summary>
    <div aria-live="polite">{open && (error ? "Packet unavailable or changed. Close and reopen to check your assignment and the ticket."
      : packet ? <ManualPacketSummary packet={packet} change={change} busy={busy}/> : "Checking the ticket…")}</div>
  </details>;
}
