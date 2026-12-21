"use client";

import { useEffect,useRef,useState } from "react";
import type { EvidenceView } from "@/server/services/aiApplyProofEvidence";
import { RecordedProof } from "./SubmissionProof";
import styles from "./queue.module.css";

export function matchesReview(view:EvidenceView,run:string|null,attempt:number,stage:string){
  if(view.state==="review")return (stage==="review_ready"||stage==="expired")&&!!run&&view.requestId===run&&view.attempt===attempt;
  return stage==="proof_pending"&&(!run||(view.requestId===run&&view.attempt===attempt));
}

type Action={action:"report_submitted"}|{
  action:"verify_receipt";proofId:string;stamp:string;employer:string;requisition:string;candidateAndAttemptConfirmed:true
};
type ActionsProps={applicationId:string;view:EvidenceView;busy:boolean;send:(action:Action)=>void};
export function HumanProofActions({applicationId,view,busy,send}:ActionsProps){
  if(view.state==="review")return <>
    <p>Only report a submission you already made on the employer site. Reporting stops retries and leaves the ticket stage unchanged.</p>
    <button type="button" className={styles.control} disabled={busy} onClick={()=>{
      if(window.confirm("Did you submit this exact application? Record a proof hold only if you did."))send({action:"report_submitted"});
    }}>I already submitted</button>
  </>;
  if(view.state==="staff_verified")return <p role="status">Receipt checked by staff. Stage unchanged. Record the outcome through the existing ticket process. Do not submit again.</p>;
  return <>
    <p>Do not submit again. The submitting AE can attach a fresh PNG, JPEG or WebP receipt on the application ticket. An independent manager or admin checks it.</p>
    {!view.proofs.length&&<p>No eligible receipt to review here. Keep the hold and check the ticket.</p>}
    {view.proofs.map(proof=><form key={proof.id+proof.stamp} onSubmit={event=>{
      event.preventDefault();
      const data=new FormData(event.currentTarget);
      if(!busy&&data.get("confirmed")==="yes")send({action:"verify_receipt",proofId:proof.id,stamp:proof.stamp,
        employer:String(data.get("employer")??""),requisition:String(data.get("requisition")??""),candidateAndAttemptConfirmed:true});
    }}>
      <fieldset className={styles.actionFields} disabled={busy}>
        <legend>Receipt uploaded {new Date(proof.uploadedAt).toLocaleString()}</legend>
        <RecordedProof applicationId={applicationId} proofId={proof.id} forReview/>
        <p>Use the employer confirmation. A generic thank-you message is insufficient.</p>
        <label>Employer on receipt<input name="employer" autoComplete="off" required maxLength={200}/></label>
        <label>Requisition on receipt<input name="requisition" autoComplete="off" required maxLength={200}/></label>
        <label><input type="checkbox" name="confirmed" value="yes" required/> I inspected this receipt and matched the candidate, posting and submission to attempt {view.attempt}.</label>
        <button type="submit" className={styles.control}>Verify receipt</button>
      </fieldset>
    </form>)}
  </>;
}

type Props={applicationId:string;candidateId:string;jobId:string;run:string|null;attempt:number;stage:string;
  disabled:boolean;onRecorded:(message:string)=>void};
export function HumanProofPanel({applicationId,candidateId,jobId,run,attempt,stage,disabled,onRecorded}:Props){
  const [view,setView]=useState<EvidenceView|null>(null);
  const [error,setError]=useState("");
  const [version,reload]=useState(0);
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const path="/api/applications/"+encodeURIComponent(applicationId)+"/ai-apply-human-proof";
  useEffect(()=>{
    const controller=new AbortController();
    async function load(){
      try{
        const response=await fetch(path,{cache:"no-store",signal:controller.signal});
        if(controller.signal.aborted||[403,404,409].includes(response.status))return;
        if(!response.ok)throw Error();
        const result:EvidenceView=await response.json();
        if(!controller.signal.aborted&&matchesReview(result,run,attempt,stage))setView(result);
      }catch{
        if(!controller.signal.aborted)setError("Proof status unavailable. Check the ticket before taking further action.");
      }
    }
    void load();
    return ()=>controller.abort();
  },[path,attempt,run,stage,version]);
  async function send(action:Action){
    if(!view||lock.current||disabled)return;
    lock.current=true;setBusy(true);setError("");
    try{
      const response=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({...action,candidateId,jobId,requestId:view.requestId,attempt:view.attempt})});
      const result=await response.json();
      const reporting=action.action==="report_submitted";
      if(!response.ok||result?.state!==(reporting?"proof_pending":"staff_verified"))throw Error();
      setView({...view,state:result.state,proofs:[]});
      onRecorded(reporting?"Proof pending. Do not submit again.":"Receipt checked by staff. The ticket stage is unchanged.");
    }catch{
      setView(null);setError("Result unconfirmed. Do not submit again. Refresh the ticket to check the hold.");
    }finally{
      lock.current=false;setBusy(false);
    }
  }
  if(!view&&!error)return null;
  return <section className={styles.nextAction} aria-label="Human submission evidence">
    <h3>Human submission evidence</h3>
    {error&&<p role="alert">{error}</p>}
    {view&&<HumanProofActions applicationId={applicationId} view={view} busy={busy||disabled} send={send}/>}
    <button type="button" className={styles.control} disabled={busy||disabled}
      onClick={()=>{setView(null);setError("");reload(v=>v+1);}}>Refresh evidence</button>
  </section>;
}
