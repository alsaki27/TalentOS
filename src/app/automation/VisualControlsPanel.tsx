"use client";

import { useEffect, useRef, useState } from "react";
import type { VisualStatus } from "@/server/services/visualControlStatus";
import styles from "./page.module.css";

const endpoint="/api/automation/visual-recovery/controls";
type Command={action:"stop";scope:string;target:string}|{action:"clear";id:string}|{action:"lower";portal:string;cap:number};
type Props={view:VisualStatus|null;admin:boolean;busy:boolean;send:(body:Command)=>void};
const date=(time:string)=>new Date(time).toLocaleString();

export function VisualControls({view,admin,busy,send}:Props){
  const stopped=(scope:string,target:string)=>view?.stops.some(s=>s.scope===scope&&s.target===target);
  const stop=(scope:string,target:string)=>send({action:"stop",scope,target});
  return <>
    <div className={styles.pauseBox}>
      <button type="button" className={styles.pauseButton} disabled={busy||stopped("all","global")}
        onClick={()=>stop("all","global")}>{stopped("all","global")?"All recovery stopped":"Stop all recovery"}</button>
    </div>
    <p className={styles.help}>Stops revoke matching approvals. Check any action already authorized. Ordinary preparation keeps its own permissions.</p>
    {view&&<>
      <p>Server ceiling {view.ceiling} · AI Apply {view.paused?"paused":"pause switch clear"} · Checked {date(view.asOf)}</p>
      {view.stops.map(s=><div className={styles.actions} key={s.id}>
        <strong>Stopped {s.scope} · {s.target}</strong><span>{date(s.createdAt)}</span>
        {admin&&<button type="button" disabled={busy} onClick={()=>send({action:"clear",id:s.id})}>Clear stop</button>}
      </div>)}
      <h3>Last hour</h3>
      <div className={styles.cards}>{view.portals.map(p=><div className={styles.card} key={p.portal}>
        <h3>{p.portal} · {p.used} reservations · limit {p.cap}</h3>
        <form className={styles.actions} onSubmit={event=>{
          event.preventDefault();
          const cap=Number(new FormData(event.currentTarget).get("limit"));
          if(Number.isInteger(cap)&&cap>0&&cap<p.cap)send({action:"lower",portal:p.portal,cap});
        }}>
          <button type="button" disabled={busy||stopped("portal",p.portal)} onClick={()=>stop("portal",p.portal)}>Stop portal</button>
          {p.cap>1&&<>
            <input name="limit" type="number" required min="1" max={p.cap-1} aria-label={p.portal+" lower hourly limit"} />
            <button disabled={busy} type="submit">Lower limit</button>
          </>}
        </form>
      </div>)}</div>
      <h3>Policy evidence</h3>
      <p className={styles.help}>Active policies, recent activity and unresolved holds. Counts cover each policy’s lifetime. The worker checks current access and identity on every attempt. Compatibility covers route, playbook, origin and one job slot. Privacy incidents are not separately measured.</p>
      {!view.policies.length&&<p>No matching policies.</p>}
      {view.policies.map(p=><article key={p.id} className={styles.ticket}>
        <strong>{p.portal} · {p.origin} · portal profile {p.profile.slice(-8)}</strong>
        <p>Policy v{p.version} ({p.id.slice(-8)}) · playbook v{p.playbook} · {p.source??"evidence unavailable"} · {p.mode} · {p.handler} · {p.model}</p>
        <p>Assigned PC {p.worker} · {p.compatible?"Basic checks passed":"Not compatible"} · {p.lastSeen?"Last seen "+date(p.lastSeen):"No check-in"}</p>
        <p>{p.revoked?"Revoked":p.approvalCurrent?"Policy expiry "+date(p.expiresAt):"Approval unavailable"} · hourly limit {p.cap}</p>
        <p>{p.calls} reservations · {p.aborted} aborted · {p.pending} pending · {p.holds} on hold · {p.verified} verified</p>
        <p>No progress {p.completed?Math.round(100*p.noProgress/p.completed)+"% of "+p.completed+" concluded actions":"not measured"} · Recorded model cost {p.costMicros===0?"0 (synthetic)":p.costMicros+" millionths"}</p>
        <div className={styles.actions}>
          {!p.revoked&&<button type="button" disabled={busy} onClick={()=>stop("policy",p.id)}>Stop this policy</button>}
          <button type="button" disabled={busy||stopped("profile",p.profile)} onClick={()=>stop("profile",p.profile)}>Stop profile</button>
          <button type="button" disabled={busy||stopped("handler",p.handler)} onClick={()=>stop("handler",p.handler)}>Stop handler</button>
          <button type="button" disabled={busy||stopped("model",p.model)} onClick={()=>stop("model",p.model)}>Stop model</button>
        </div>
      </article>)}
    </>}
  </>;
}

export function VisualControlsPanel({admin}:{admin:boolean}){
  const [view,setView]=useState<VisualStatus|null>(null);
  const [hidden,setHidden]=useState(true);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [problem,setProblem]=useState("");
  const requests=useRef({seq:0,active:false}),saving=useRef(false);
  async function load(after?:string){
    const seq=++requests.current.seq;
    try{
      const res=await fetch(endpoint+(after?"?after="+encodeURIComponent(after):""),{cache:"no-store",signal:AbortSignal.timeout(8000)});
      if(seq!==requests.current.seq)return;
      if([401,403,404].includes(res.status)){setHidden(true);setView(null);return;}
      if(!res.ok)throw Error();
      const json=await res.json();
      if(seq!==requests.current.seq)return;
      if(!Array.isArray(json?.policies)||!Array.isArray(json?.portals)||!Array.isArray(json?.stops))throw Error();
      setHidden(false);setView(json);setProblem("");
    }catch{
      if(seq===requests.current.seq){
        setHidden(false);setView(null);
        setProblem("Status unavailable. Use Stop all recovery if needed and verify the response.");
      }
    }
  }
  useEffect(()=>{
    const state=requests.current;
    state.active=true;
    void load();
    return ()=>{state.active=false;state.seq++;};
  },[]);
  async function send(command:Command){
    if(saving.current)return;
    const question=command.action==="clear"?"Clear this stop for future approvals? Revoked policies stay revoked.":
      command.action==="lower"?`Lower the ${command.portal} limit to ${command.cap} per hour? This panel cannot raise it.`:
      `Stop recovery for ${command.scope} (${command.target}) and revoke matching policies?`;
    if(!window.confirm(question))return;
    saving.current=true;requests.current.seq++;setBusy(true);setMessage("");setProblem("");
    try{
      const res=await fetch(endpoint,{method:"POST",signal:AbortSignal.timeout(12000),headers:{"content-type":"application/json"},body:JSON.stringify(command)});
      const result=await res.json();
      if(!res.ok||!result?.id)throw Error();
      setMessage(command.action==="stop"?`Stop recorded. Revoked policies ${result.revoked}.`:
        command.action==="clear"?"Stop cleared. Fresh approval is required.":"Lower limit recorded.");
    }catch{setMessage("Change unconfirmed. Check the current controls before retrying.");}
    finally{
      saving.current=false;setBusy(false);
      if(requests.current.active)void load();
    }
  }
  if(hidden)return null;
  return <section className={styles.section} aria-label="Visual recovery">
    <div className={styles.heading}><h2>Visual recovery</h2>
      <div className={styles.actions}><button type="button" disabled={busy} onClick={()=>void load()}>Refresh policies</button></div>
    </div>
    {problem&&<p className={styles.error} role="alert">{problem}</p>}
    {message&&<p role="status">{message}</p>}
    <VisualControls view={view} admin={admin} busy={busy} send={send}/>
    {view?.next&&<div className={styles.actions}>
      <button type="button" disabled={busy} onClick={()=>void load(view.next!)}>Next policies</button>
    </div>}
  </section>;
}
