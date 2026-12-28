"use client";
import { fetchWithSignature } from "@/lib/signedFetch";
import { useRef, useState } from "react";

export default function ConfirmTicket({job,candidate,resume,owner,userId}: {
  job:string; candidate:string; resume:string; owner:string; userId:string;
}) {
  const sent = useRef(false);
  const [status,setStatus] = useState("");
  const [ticket,setTicket] = useState("");
  async function confirm() {
    if (sent.current) return;
    sent.current = true;
    setStatus("Creating ticket…");
    try {
      const response = await fetchWithSignature("/api/applications", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({candidate_id:candidate,job_id:job,base_resume_id:resume,
          source_type:"base_resume",status:"assigned",assigned_to_user_id:userId,assigned_to:owner,
          next_action:"Review tailored resume",pipeline_review:true})
      });
      if (!response.ok) {
        setStatus(response.status === 409 ? "Selection changed or ticket exists. Reload to review." :
          "Creation could not be verified. Reload and check before retrying.");
        return;
      }
      const id = (await response.json()).created?.[0]?.id;
      if (!id) throw Error();
      setTicket(id);
    } catch {
      setStatus("Outcome unknown. Reload to check the ticket before retrying.");
    }
  }
  if (ticket) return <a href={"/application-queue?applicationId="+ticket}>Ticket created · Check tailoring status</a>;
  return status ? <p role="status">{status}</p> :
    <button type="button" className="btn-primary" onClick={confirm}>Create ticket and request tailoring</button>;
}
