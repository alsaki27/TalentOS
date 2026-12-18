"use client";
import { useRef, useState } from "react";
import { requestBatch, type ReviewItem, type Outcome } from "@/lib/pipelineBatch";

export default function Batch({ items, owner, userId }: {items:ReviewItem[]; owner:string; userId:string}) {
  const sent = useRef(false);
  const [phase,setPhase] = useState<"review"|"sending"|"done">("review");
  const [results,setResults] = useState<Record<number,Outcome>>({});
  const pending = items.filter(i => i.eligible && !i.existing);
  const unavailable = pending.filter(i => !i.enrolled).length;
  const count = Object.values(results).filter(r => r.id).length;
  async function confirm() {
    if (sent.current || !pending.length) return;
    sent.current = true;
    setPhase("sending");
    await requestBatch(items,owner,userId,(index,result)=>setResults(old=>({...old,[index]:result})));
    setPhase("done");
  }
  return <main style={{maxWidth:900, margin:"2rem auto", padding:24}}>
    <h1>AI Pipeline · {items.length} jobs</h1>
    <p>Owner: <strong>{owner}</strong> · {pending.length} new tickets · {items.length-pending.length} skipped</p>
    <p>Confirm once to create the listed tickets and start resume tailoring. Keep this page open until processing finishes.</p>
    <p>After required review, eligible tickets route automatically to AI Apply. Depending on the destination and worker settings, this can lead to an external submission. Other sites require a final human review.</p>
    {unavailable > 0 && <p role="alert">{unavailable} new tickets have no confirmed AI Apply enrollment. They can start tailoring but automatic routing requires enrollment.</p>}
    {items.map((item,index)=>{
      const result=results[index];
      const id=item.existing || result?.id;
      return <article key={item.candidate+item.job} style={{padding:"14px 0",borderTop:"1px solid var(--border)"}}>
        <strong>J#{item.number} · {item.title} · {item.company}</strong>
        <div>{item.name} · {item.resumeName}</div>
        {id ? <a href={"/application-queue?applicationId="+encodeURIComponent(id)}>{item.existing ? "Existing ticket · Skipped" : result.message}</a> :
          <div>{!item.eligible ? "Skipped · Check job, candidate or resume status" : result?.message ||
            (item.enrolled ? "AI Apply after review and eligibility checks" : "AI Apply enrollment unconfirmed")}</div>}
      </article>;
    })}
    <footer style={{position:"sticky",bottom:0,padding:"16px",background:"var(--surface, Canvas)",borderTop:"1px solid var(--border)"}}>
      {phase==="review" ? <button type="button" className="btn-primary" disabled={!pending.length} onClick={confirm}>
        Confirm {pending.length} tickets and start AI Pipeline
      </button> : <span role="status">{phase==="done" ? "Finished" : "Processing…"} · {count} of {pending.length} new tickets verified. {phase==="done" && count<pending.length && "Reload to recheck outstanding jobs."}</span>}
    </footer>
  </main>;
}
