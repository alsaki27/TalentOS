"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import type { deskStaffPreview } from "@/server/services/applyDesk";

type Preview=Awaited<ReturnType<typeof deskStaffPreview>>;
function Review({id,revision}:{id:string;revision:string}) {
  const [ticket,setTicket]=useState<Preview>();
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const api="/api/ai-apply-queue/desk/"+encodeURIComponent(id);
  useEffect(()=>{
    const controller=new AbortController();
    if(!/^[0-9a-f-]{36}$/i.test(id) || !/^[a-f0-9]{64}$/.test(revision)) {
      setMessage("Request a new preview in Apply Desk."); return;
    }
    fetch(api,{cache:"no-store",signal:controller.signal}).then(async response=>{
      if(!response.ok) throw new Error();
      const data:Preview=await response.json();
      if(data.revision!==revision) setMessage("This preview has changed. Request a fresh one in Apply Desk.");
      else setTicket(data);
    }).catch(()=>{if(!controller.signal.aborted) setMessage("Preview unavailable. Check your assignment or request a new preview.");});
    return ()=>controller.abort();
  },[api,id,revision]);
  async function queue() {
    if(busy || message || !ticket?.can_prepare) return;
    setBusy(true);
    try {
      const response=await fetch(api,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({revision,confirm:true})});
      if(!response.ok) throw new Error();
      const data=await response.json();
      setMessage("Worker request "+data.request_id+" · "+data.status+". Review and submission stay with the AE.");
    } catch { setMessage("Could not confirm the outcome. Check the queue before starting another request."); }
    finally { setBusy(false); }
  }
  return <main className="mx-auto max-w-2xl p-6 text-slate-900">
    <Link className="text-sm text-teal-800 underline" href="/ai-apply-queue">Back to AI Apply</Link>
    <section className="mt-5 rounded-2xl border bg-white p-6 shadow-sm">
      <p className="text-xs font-bold uppercase tracking-widest text-teal-800">Apply Desk · Staff review</p>
      <h1 className="mt-2 text-2xl font-semibold">Confirm lab preparation</h1>
      {ticket ? <>
        <h2 className="mt-5 text-lg font-medium">{ticket.title} · {ticket.employer}</h2>
        <p className="mb-4 text-sm text-slate-600">{ticket.location} · {ticket.portal}</p>
        <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 rounded-xl bg-slate-50 p-4 text-sm">
          {Object.entries({"Application":ticket.app_number || ticket.application_id,"Candidate":ticket.candidate,
            "Candidate ID":ticket.candidate_id,"Destination":ticket.destination,"PDF export":ticket.pdf_export,
            "Worker":ticket.worker,"Evidence":ticket.change?.replaceAll("_"," "),"Broker":ticket.account.access.replaceAll("_"," ")})
            .map(([label,value])=><div className="contents" key={label}><dt className="text-slate-600">{label}</dt>
              <dd className="break-words">{value || "Unavailable"}</dd></div>)}
        </dl>
        <p className="my-5 text-sm">{ticket.can_prepare ?
          "Check the candidate, job and approved PDF. The worker can fill the form and use permitted sign-in or recovery steps. It stops for human verification and final review. Only a person can submit." : ticket.next}</p>
        {!message && ticket.can_prepare && <button type="button" onClick={queue} disabled={busy}
          className="rounded-lg bg-teal-800 px-5 py-3 font-semibold text-white disabled:opacity-60">
          {busy?"Checking ticket…":"Send to lab for preparation"}</button>}
      </> : !message && <p>Checking current ticket…</p>}
      {message && <p role="status" className="mt-5 break-words rounded-lg bg-teal-50 p-4">{message}</p>}
    </section>
  </main>;
}

function Current() {
  const query=useSearchParams();
  const id=query?.get("applicationId") || "",revision=query?.get("revision") || "";
  return <Review key={id+":"+revision} id={id} revision={revision}/>;
}

export default function Page() {
  return <Suspense fallback={<p>Checking current ticket…</p>}><Current/></Suspense>;
}
