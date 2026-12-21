"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { SUBMISSION_UUID } from "@/lib/submissionRecords";
import styles from "./page.module.css";

type Item={applicationId:string;version:number|null;revision:string|null;reason:string|null};
type Preview={items:Item[];next:string|null;releaseEnabled?:boolean};
const holds:Record<string,string>={
  submission_hold:"Submission recorded or proof pending",
  uncertain:"Staff must verify the previous action",
  manual_hold:"Staff took over",
  active:"Another request is active",
  expired:"The previous session expired",
  human_decision:"Waiting for a person",
  run_changed:"Ticket activity changed",
  case_unavailable:"The case closed or has another owner",
  version_unavailable:"Link a newer approved version for this route",
  route_changed:"The application route changed",
  permission_expired:"Permission expired or was withdrawn",
  not_ready:"The ticket needs review",
  evidence_changed:"Approved evidence or policy changed",
  worker_unavailable:"The original PC is unavailable or busy",
  rate_limited:"Wait one minute between retries for this case",
  paused:"Automation is paused",
};

export function RetryItems({items,enabled,busy,onChoose}:{
  items:Item[];enabled:boolean;busy:boolean;onChoose:(item:Item)=>void;
}){
  return <ul>{items.map(item=>{
    const eligible=item.reason===null && item.version && item.revision && /^[a-f0-9]{64}$/.test(item.revision);
    return <li key={item.applicationId} className={styles.ticket}>
      <Link href={`/ai-apply-queue?tab=all-activity&applicationId=${encodeURIComponent(item.applicationId)}`}>Ticket {item.applicationId}</Link>
      <div>{item.version && <>v{item.version} · </>}{eligible?"Eligible for a fresh check":holds[item.reason??""]??"Staff review required"}</div>
      {enabled && eligible && <button type="button" disabled={busy} onClick={()=>onChoose(item)}>Queue this ticket</button>}
    </li>;
  })}</ul>;
}

export function PortalRetryPreview({caseId}:{caseId:string}){
  const [page,setPage]=useState<Preview|null>(null);
  const [chosen,setChosen]=useState<Item|null>(null);
  const [busy,setBusy]=useState(false);
  const pending=useRef(false);
  const [note,setNote]=useState("");
  const [error,setError]=useState("");
  const url=`/api/admin/portal-coverage/cases/${encodeURIComponent(caseId)}/retries`;
  async function run(item:Item|null,after?:string|null){
    if(pending.current)return;
    pending.current=true;
    setBusy(true);setNote("");setError("");setChosen(null);setPage(null);
    try{
      const response=await fetch(url+(after?"?after="+encodeURIComponent(after):""),item?{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({applicationId:item.applicationId,revision:item.revision}),
      }:{cache:"no-store"});
      const result=await response.json();
      if(!response.ok)throw new Error();
      if(item){
        if(result.status!=="queued" || !SUBMISSION_UUID.test(result.requestId))throw new Error();
        setNote(`Queued ticket ${item.applicationId} for preparation. The AE still submits.`);
      }else{
        if(!Array.isArray(result.items) || result.items.length>10 || result.items.some((r:Item)=>!SUBMISSION_UUID.test(r.applicationId)))throw new Error();
        setPage(result);
      }
    }catch{
      setError(item ? "Could not confirm the retry. Check ticket activity before requesting another preview." :
        "The preview is unavailable. Check permissions, settings and the current case.");
    }finally{pending.current=false;setBusy(false);}
  }
  return <section aria-label="Review affected tickets" aria-busy={busy}>
    <h3>Review affected tickets</h3>
    <div className={styles.actions}>
      <button type="button" disabled={busy} onClick={()=>void run(null)}>{page?"Refresh preview":"Preview tickets"}</button>
      {page?.next && <button type="button" disabled={busy} onClick={()=>void run(null,page.next)}>Next tickets</button>}
    </div>
    {page && <>
      {page.releaseEnabled!==true && <p className={styles.help}>Releases are off. Preview only.</p>}
      <RetryItems items={page.items} enabled={page.releaseEnabled===true} busy={busy || !!chosen} onChoose={setChosen}/>
      {chosen && <div className={styles.actions}>
        <p>Queue ticket {chosen.applicationId} using v{chosen.version} on the original PC? The server will recheck eligibility.</p>
        <button type="button" onClick={()=>void run(chosen)}>Confirm preparation</button>
        <button type="button" className={styles.secondary} onClick={()=>setChosen(null)}>Cancel</button>
      </div>}
    </>}
    {note && <p role="status">{note}</p>}{error && <p role="alert" className={styles.error}>{error}</p>}
  </section>;
}
