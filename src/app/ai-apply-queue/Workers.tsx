"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Monitor, Pause, Play, Plus, RefreshCw, Trash2 } from "lucide-react";
import { usePathname } from "next/navigation";
import { QueueLink } from "./QueueLink";
import { RunTime } from "./AiApplyActivity";
import ui from "./queue.module.css";
import css from "./workers.module.css";

type Profile = {id:string; name:string; state:"active"|"paused"|"removed"; color:string|null};
type Ticket = {id:string; number:number; candidateId:string; status:"queued"|"leased"; since:string|null};
type Worker = {id:string; revision:number; label:string; online:boolean; paused:boolean; colorClient:boolean;
  lastSeen:string|null; nextOpen:string|null; capacity:number; limit:number; profiles:Profile[]; tickets:Ticket[]};
type Action = (id:string, method:"DELETE"|"PATCH"|"POST", data?:object)=>Promise<void>;
const endpoint="/api/browser-worker/v3/workers";

async function request(path:string, method:string, data?:object) {
  const response=await fetch(endpoint+path,{method,cache:"no-store",redirect:"error",
    ...(data && {headers:{"Content-Type":"application/json"},body:JSON.stringify(data)})});
  const body=await response.json().catch(()=>null);
  if (!response.ok || !body) throw new Error(response.status===403 ? "Only admins and managers can manage workers." :
    body?.error || "Could not load worker settings.");
  return body;
}

export function Workers({navigation,title="AI Apply Queue"}:{navigation:ReactNode; title?:string}) {
  const [workers,setWorkers]=useState<Worker[]>();
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [creating,setCreating]=useState(false);
  const [credential,setCredential]=useState("");
  const [notice,setNotice]=useState("");
  const [refreshed,setRefreshed]=useState("");
  const sequence=useRef(0);
  const refresh=useCallback(async()=>{
    const id=++sequence.current;
    try {
      const result=await request("","GET");
      if (id!==sequence.current) return;
      if (!Array.isArray(result.workers)) throw new Error("Worker data unavailable");
      setWorkers(result.workers);
      setRefreshed(new Date().toISOString());
      setError("");
    } catch(e) {
      if(id===sequence.current){setWorkers(undefined);setError((e as Error).message);}
    }
  },[]);
  useEffect(()=>{
    void refresh();
    const timer=setInterval(()=>{if (!document.hidden) void refresh();},20000);
    return ()=>clearInterval(timer);
  },[refresh]);
  useEffect(()=>{
    if(!credential)return;
    const timer=setTimeout(()=>setCredential(""),120000);
    return ()=>clearTimeout(timer);
  },[credential]);
  const change:Action=async(id,method,data)=>{
    if(busy)return;
    setBusy(true);setNotice("");sequence.current++;
    try {
      const result=await request(id?"/"+id:"",method,data);
      if(method==="POST"){setCredential(result.credential);setCreating(false);}
      setNotice(method==="DELETE"?"Registration retired. Ticket history was preserved.":method==="POST"?"Worker registered.":"Worker settings saved.");
      await refresh();
    } catch(e){setNotice((e as Error).message);}
    finally{setBusy(false);}
  };
  const active=workers?.flatMap(w=>w.tickets).filter(t=>t.status==="leased").length;
  return <main className={ui.page}>
    <header className={ui.header}><div><h1>{title}</h1>
      {refreshed && <small className={ui.updated}>Last updated <RunTime value={refreshed} /></small>}</div>
      <button className={ui.control} disabled={busy} onClick={()=>void refresh()}><RefreshCw/>Refresh</button>
    </header>
    <section className={ui.panel} aria-label="Workers">
      <div className={ui.toolbar}>{navigation}</div>
      <div className={css.body}>
        {error && <p role="alert" className="alert alert-error">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {!workers && !error && <p role="status">Loading workers…</p>}
        {workers && <>
          <div className={ui.viewBar}><div><h2>Workers</h2>
            <small>{workers.filter(w=>w.online).length} of {workers.length} PCs online · {active} active jobs</small></div>
            <button className={ui.control} disabled={busy||!!credential} onClick={()=>setCreating(!creating)}>
              <Plus/>{creating?"Cancel":"Create worker"}</button></div>
          {creating && <form className={css.row} onSubmit={event=>{
            event.preventDefault(); void change("","POST",{label:new FormData(event.currentTarget).get("label")});
          }}><label>New worker PC name <input required maxLength={100} name="label" /></label>
            <button disabled={busy} className={ui.control}>Create worker key</button></form>}
          {credential && <div className={css.secret}>
            <strong>Save this key on the new PC now</strong>
            <p>It disappears in two minutes. Configure the local Brave profiles and start the worker to connect.</p>
            <input aria-label="New worker key" type="password" readOnly autoComplete="off" value={credential}
              onFocus={e=>e.currentTarget.select()} />
            <button className={ui.control} onClick={()=>void navigator.clipboard.writeText(credential)
              .then(()=>setNotice("Key copied. Clear the clipboard after setup.")).catch(()=>setNotice("Select the key and copy it manually."))}>Copy key</button>
            <button className={ui.control} onClick={()=>setCredential("")}>Dismiss permanently</button>
          </div>}
          <small>Pause stops new AI Apply pickups. Active drafts can finish. Resume requires a running PC and an eligible ticket. Queued tickets keep their existing deadlines.</small>
          {workers.map(worker=><Pc key={worker.id+":"+worker.revision} worker={worker} change={change} busy={busy}/>)}
          {!workers.length && <p>No PCs registered yet.</p>}
        </>}
      </div>
    </section>
  </main>;
}

function Pc({worker:w,change,busy}:{worker:Worker;change:Action;busy:boolean}){
  const [label,setLabel]=useState(w.label);
  const [limit,setLimit]=useState(w.limit);
  const [editing,setEditing]=useState(false);
  const profiles=w.profiles.filter(p=>p.state!=="removed");
  const removed=w.profiles.filter(p=>p.state==="removed");
  const running=w.tickets.filter(t=>t.status==="leased");
  const save=(data:object)=>change(w.id,"PATCH",{revision:w.revision,...data});
  const renderProfile=(p:Profile)=><ProfileRow key={p.id} profile={p} busy={busy} paused={w.paused}
    tickets={w.tickets.filter(t=>t.candidateId===p.id)} save={save}/>;
  return <article className={css.pc}>
    <div className={ui.viewBar}>
      <div className={css.row}><Monitor size={19}/><h3>{w.label}</h3>
        <span className={w.online?css.online:css.offline}>{w.online?"Online":"Offline"}</span>
        {w.paused && <strong>Paused</strong>}</div>
      <div className={css.row}>
        <button disabled={busy} className={ui.control} onClick={()=>void save({label:w.label,limit:w.limit,paused:!w.paused})}>
          {w.paused?<Play/>:<Pause/>}{w.paused?"Resume PC":"Pause PC"}</button>
        <button className={ui.control} onClick={()=>setEditing(!editing)}>{editing?"Close settings":"Settings"}</button>
      </div>
    </div>
    <small>Last seen {w.lastSeen?<RunTime value={w.lastSeen}/>:"Never"} · {running.length} running · {w.tickets.length-running.length} queued ·
      {" "}Parallel limit {Math.min(w.limit,w.capacity)} · {w.colorClient?"Color sync connected":"Color sync offline"}
      {w.nextOpen && <> · Next opening <RunTime value={w.nextOpen}/></>}</small>
    {editing && <form className={css.row} onSubmit={e=>{e.preventDefault();void save({label,limit,paused:w.paused});}}>
      <label>PC name <input required disabled={busy} maxLength={100} value={label} onChange={e=>setLabel(e.target.value)}/></label>
      <label>Max jobs <select disabled={busy} value={limit} onChange={e=>setLimit(Number(e.target.value))}>
        {[1,2,3,4,5].map(n=><option key={n}>{n}</option>)}</select></label>
      <button className={ui.control} disabled={busy}>Save settings</button>
      <button type="button" className={ui.control} disabled={busy||!!w.tickets.length} onClick={()=>{
        if(window.confirm("Delete "+w.label+"? Its key will stop working permanently. Ticket history and local files are kept."))void change(w.id,"DELETE");
      }}><Trash2/>Delete registration</button>
      <small>This PC reports {w.capacity} slots. Separate Brave data folders are required for parallel jobs. Resolve queued and active work before deleting.</small>
    </form>}
    {profiles.map(renderProfile)}
    {!profiles.length && <p>No connected profiles. Start the worker with the local candidate registry or restore a removed profile below.</p>}
    {removed.length>0 && <details><summary>Add worker from removed profiles ({removed.length})</summary>{removed.map(renderProfile)}</details>}
    {w.tickets.filter(t=>!w.profiles.some(p=>p.id===t.candidateId)).map(t=><div key={t.id}>Profile not connected · <TicketLink ticket={t}/></div>)}
  </article>;
}

function TicketLink({ticket:t}:{ticket:Ticket}){
  // Stay on whichever queue opened the Workers tab.
  const base = usePathname() || "/ai-apply-queue";
  return <QueueLink href={base+"?tab=all-activity&search="+t.number}>{t.status==="leased"?"Running":"Queued"} A#{t.number}</QueueLink>;
}

function ProfileRow({profile:p,busy,paused,tickets,save}:{profile:Profile;busy:boolean;paused:boolean;tickets:Ticket[];save:(data:object)=>Promise<void>}){
  const [color,setColor]=useState(p.color);
  const update=(state:Profile["state"])=>save({candidateId:p.id,state,color:p.color});
  return <div className={css.profile}>
    <div><strong>{p.name}</strong><small>{p.state==="removed"?"Removed":paused||p.state==="paused"?"Paused":"Enabled"}</small></div>
    <div className={css.links}>{tickets.map(t=><TicketLink key={t.id} ticket={t}/>)}{!tickets.length&&<small>No current ticket</small>}</div>
    <div className={css.row}>
      <label className={css.row}><input aria-label={"Window color for "+p.name} type="color" disabled={busy} value={color??"#2563eb"}
        onChange={e=>setColor(e.target.value)}/>{!color?"Local color":color}</label>
      {p.state!=="removed" && <button className={ui.control} disabled={busy||color===p.color} onClick={()=>void save({candidateId:p.id,state:p.state,color})}>Save color</button>}
      <button className={ui.control} disabled={busy} onClick={()=>void update(p.state==="active"?"paused":"active")}>
        {p.state==="active"?"Pause":p.state==="removed"?"Add worker":"Resume"}</button>
      {p.state!=="removed" && <button className={ui.control} disabled={busy||!!tickets.length} aria-label={"Remove "+p.name} onClick={()=>{
        if(window.confirm("Remove "+p.name+" from AI pickup on this PC? The Brave profile stays on disk."))void update("removed");
      }}><Trash2/></button>}
    </div>
  </div>;
}
