"use client";

import Link from "next/link";
import { PortalRetryPreview } from "./PortalRetryPreview";
import { useCallback, useEffect, useState } from "react";
import { EMBEDDED_GREENHOUSE_BEHAVIOR, embeddedGreenhouseScopeAllowed } from "@/lib/greenhouseEmbeddedPolicy";
import styles from "./page.module.css";

type Profile = { id:string;profile_key:string;origin:string;route_prefix:string;status:string;owner_label:string;active_playbook_version:number|null;
  playbooks:Array<{id:string;version:number;status:string;behaviors:string[];stepFingerprints:string[];accountPolicy:string;captureId:string|null;captureSource:string|null;changeSummary:string;approvedAt:string|null}>;open_cases:number };
type Occurrence = { applicationId:string|null;queueJobId:string|null;observedAt:string };
type Capture = {id:string;captureId:string;source:string;origin:string;routePrefix:string;workerVersion:string;stepFingerprints:string[];status:string;submittedBy:string|null;reviewedBy:string|null;reviewNote:string|null;createdAt:string};
type PortalCase = { id:string;type:string;origin:string;routePrefix:string;profileKey:string|null;routeFingerprint:string;controlFingerprint:string|null;
  formFingerprint:string|null;occurrenceCount:number;evidence:Record<string,string>;status:string;ownerLabel:string;assignedTo:string|null;manualDisposition:string|null;
  resolutionNote:string|null;createdAt:string;updatedAt:string;occurrences:Occurrence[] };
type Data = {available:boolean;genericOrigins?:string[];unavailableReason?:string;profiles:Profile[];cases:PortalCase[];captures:Capture[];playbooksEnabled:boolean;
  workers:Array<{id:string;label:string;portalPlaybookSupport:boolean;lastSeenAt:string|null}>;pagination:{offset:number;limit:number;nextOffset:number|null}};
const headers={"Content-Type":"application/json"};
const behaviors=["greenhouse_apply_v1","lever_apply_v1","ashby_apply_v1","workday_apply_v1","paycom_apply_v1","paylocity_apply_v1","generic_form_inspect_v1"];
export function portalBehaviorOptions(origin:string,enabled:readonly string[]=[]){
  return enabled.includes(origin) ? [...behaviors,"generic_form_apply_v1"] : behaviors;
}
const scopeMatches=(casePrefix:string,profilePrefix:string)=>profilePrefix==="/"||casePrefix===profilePrefix||casePrefix.startsWith(`${profilePrefix}/`);

type AccountPolicy="human_only"|"bot_account_v1";
export const accountPolicyLabel=(policy:string)=>policy==="bot_account_v1"?"bot signs up and signs in (bot_account_v1)":policy==="human_only"?"human only":policy;

export function AccountPolicySelect({ value, onChange }: { value:AccountPolicy; onChange:(policy:AccountPolicy)=>void }) {
  return <label>Account<select value={value} onChange={e=>onChange(e.target.value==="bot_account_v1"?"bot_account_v1":"human_only")}>
    <option value="human_only">Human only</option><option value="bot_account_v1">Bot signs up and signs in</option></select></label>;
}

export function PlaybookVersionRow({ book }: { book:Profile["playbooks"][number] }) {
  return <div className={styles.help}>v{book.version} · {book.status} · {book.changeSummary} · account policy: {accountPolicyLabel(book.accountPolicy)} · behaviors: {book.behaviors.join(", ")||"none"} · {book.stepFingerprints.length} reviewed step fingerprints · capture {book.captureId??"none"} ({book.captureSource??"unknown source"})</div>;
}

async function json(response:Response){try{return await response.json();}catch{return {};}}

export function PortalCoveragePanel({ canEdit, needsYouOnly=false, caseId }: { canEdit:boolean; needsYouOnly?:boolean; caseId?:string }) {
  const [data,setData]=useState<Data|null>(null),[error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState<string|null>(null);
  const [profileKey,setProfileKey]=useState(""),[origin,setOrigin]=useState(""),[routePrefix,setRoutePrefix]=useState("/"),[owner,setOwner]=useState("Portal Operations");
  const [drafts,setDrafts]=useState<Record<string,{behaviors:string[];captureId:string;summary:string;accountPolicy?:AccountPolicy}>>({});
  const [captureExport,setCaptureExport]=useState("");
  const [attendedCases,setAttendedCases]=useState<Record<string,boolean>>({});
  const refresh=useCallback(async()=>{const response=await fetch(caseId ? `/api/admin/portal-coverage?caseId=${encodeURIComponent(caseId)}` : "/api/admin/portal-coverage?offset=0",{cache:"no-store"});const result=await json(response);
    if(!response.ok)throw new Error(result.error||"Could not load portal coverage.");setData(result as Data);setError("");},[caseId]);
  useEffect(()=>{void refresh().catch(cause=>setError(cause instanceof Error?cause.message:"Could not load portal coverage."));},[refresh]);
  async function send(key:string,url:string,method:string,body:unknown){setBusy(key);setError("");setNotice("");try{const response=await fetch(url,{method,headers,body:JSON.stringify(body)});const result=await json(response);
      if(!response.ok)throw new Error(result.error||"Portal coverage update failed.");setNotice("Portal coverage updated.");await refresh();}
    catch(cause){setError(cause instanceof Error?cause.message:"Portal coverage update failed.");}finally{setBusy(null);}}
  async function loadMore(){if(!data?.pagination?.nextOffset)return;setBusy("load-more");try{const response=await fetch(`/api/admin/portal-coverage?offset=${data.pagination.nextOffset}`,{cache:"no-store"});const result=await json(response);
    if(!response.ok)throw new Error(result.error||"Could not load more portal cases.");setData(current=>current?{...result,profiles:current.profiles,cases:[...current.cases,...result.cases]}:result);}
    catch(cause){setError(cause instanceof Error?cause.message:"Could not load more portal cases.");}finally{setBusy(null);}}
  const cases=(data?.cases??[]).filter(item=>caseId ? item.id===caseId : !needsYouOnly||["open","assigned"].includes(item.status));
  const compatibleWorkers=(data?.workers??[]).filter(worker=>worker.portalPlaybookSupport&&worker.lastSeenAt&&Date.now()-Date.parse(worker.lastSeenAt)<5*60_000);
  return <div>
    {error&&<p className={styles.error} role="alert">{error}</p>}{notice&&<p className={styles.notice} role="status">{notice}</p>}
    {data&&!data.available&&<p className={styles.help} role="status">Portal Coverage is unavailable until migration 190 is installed. No profile or case actions are available.</p>}
    {(!data||data.available)&&!caseId&&!needsYouOnly&&<p className={styles.help}>Managed portal playbooks: <strong>{!data?.playbooksEnabled?"Off":compatibleWorkers.length?"Ready":"Waiting for a compatible worker"}</strong>.
      Server switch {data?.playbooksEnabled?"on":"off"}; {compatibleWorkers.length} compatible worker{compatibleWorkers.length===1?"":"s"} checked in during the last 5 minutes. Existing routing stays in place while off; managed tickets hold if no compatible worker is available.</p>}
    {(!data||data.available)&&<>
    {!caseId&&!needsYouOnly&&canEdit&&<section className={styles.section} aria-label="Reviewed portal captures">
      <div className={styles.heading}><h2>Step fingerprint captures</h2><span>{data?.captures.length??0} captures</span></div>
      <p className={styles.help}>Import a local synthetic sandbox or attended capture export. It contains only an exact origin/scope, worker version, capture ID, and an ordered list of SHA-256 step fingerprints.</p>
      <form className={styles.filters} onSubmit={event=>{event.preventDefault();let capture:unknown;try{capture=JSON.parse(captureExport);}catch{setError("Capture export is not valid JSON.");return;}
        void send("import-capture","/api/admin/portal-coverage/captures","POST",capture);}}>
        <label>Local capture export<textarea value={captureExport} onChange={e=>setCaptureExport(e.target.value)} placeholder="Paste the bounded JSON export from the local worker" required /></label>
        <button disabled={busy!==null}>{busy==="import-capture"?"Importing…":"Import for review"}</button>
      </form>
      {data?.captures.map(capture=><article className={styles.ticket} key={capture.id}>
        <div className={styles.ticketHead}><div><strong>{capture.captureId}</strong><span>{capture.source} · {capture.origin}{capture.routePrefix}</span></div><span className={styles.status}>{capture.status} · {capture.stepFingerprints.length} steps</span></div>
        <p className={styles.help}>Worker {capture.workerVersion} · submitted {new Date(capture.createdAt).toLocaleString()}{capture.reviewedBy?` · reviewed by ${capture.reviewedBy}`:""}</p>
        {capture.status==="pending"&&<div className={styles.actions}><button disabled={busy!==null} onClick={()=>void send(`approve-capture-${capture.id}`,`/api/admin/portal-coverage/captures/${capture.id}`,"PATCH",{decision:"approved",reviewNote:"Reviewed exact origin, route scope, and ordered fingerprints"})}>Approve capture</button>
          <button className={styles.secondary} disabled={busy!==null} onClick={()=>void send(`reject-capture-${capture.id}`,`/api/admin/portal-coverage/captures/${capture.id}`,"PATCH",{decision:"rejected",reviewNote:"Capture not approved"})}>Reject capture</button></div>}
      </article>)}
    </section>}
    {!caseId&&!needsYouOnly&&<section className={styles.section} aria-label="Enrolled portal routes">
      <div className={styles.heading}><h2>Portal coverage</h2><span>{data?.profiles.length??0} enrolled routes</span></div>
      <p className={styles.help}>Each route is an exact HTTPS origin and path scope. Only the current approved, versioned profile can be returned to a worker.</p>
      {canEdit&&<form className={styles.filters} onSubmit={event=>{event.preventDefault();void send("create-profile","/api/admin/portal-coverage","POST",{profileKey,origin,routePrefix,ownerLabel:owner});}}>
        <label>Profile key<input value={profileKey} onChange={e=>setProfileKey(e.target.value)} placeholder="greenhouse_acme" required /></label>
        <label>Exact origin<input value={origin} onChange={e=>setOrigin(e.target.value)} placeholder="https://boards.greenhouse.io" required /></label>
        <label>Route scope<input value={routePrefix} onChange={e=>setRoutePrefix(e.target.value)} placeholder="/acme" required /></label>
        <label>Owner<input value={owner} onChange={e=>setOwner(e.target.value)} required /></label>
        <button disabled={busy!==null}>{busy==="create-profile"?"Creating…":"Enroll route"}</button>
      </form>}
      {!data&&<p role="status">Loading portal routes…</p>}{data&&!data.profiles.length&&<p>No portal routes are enrolled.</p>}
      {data?.profiles.map(profile=><article className={styles.ticket} key={profile.id}>
        <div className={styles.ticketHead}><div><strong>{profile.profile_key}</strong><span>{profile.origin}{profile.route_prefix}</span></div>
          <span className={styles.status}>{profile.status}{profile.active_playbook_version?` · v${profile.active_playbook_version}`:" · no approved version"}</span></div>
        <p className={styles.help}>Owner: {profile.owner_label} · {profile.open_cases} open cases</p>
        {(profile.playbooks??[]).map(book=><PlaybookVersionRow key={book.id} book={book} />)}
        {canEdit&&<form className={styles.filters} onSubmit={event=>{event.preventDefault();const draft=drafts[profile.id]??{behaviors:[],captureId:"",summary:""};
          const accountPolicy=draft.accountPolicy??"human_only";
          if(draft.behaviors.includes("generic_form_apply_v1") && (draft.behaviors.length!==1 || accountPolicy!=="human_only")){
            setError("Select generic preparation by itself and keep account handling human only.");return;
          }
          const capture=data?.captures.find(item=>item.id===draft.captureId&&item.status==="approved");if(!capture){setError("Select an approved capture for this exact route scope.");return;}
          void send(`draft-${profile.id}`,`/api/admin/portal-coverage/profiles/${profile.id}/playbooks`,"POST",{behaviors:draft.behaviors,changeSummary:draft.summary,
            stepFingerprints:capture.stepFingerprints,captureId:capture.id,accountPolicy});}}>
          <label>Approved route capture<select value={drafts[profile.id]?.captureId??""} onChange={e=>setDrafts(old=>({...old,[profile.id]:{...old[profile.id],behaviors:old[profile.id]?.behaviors??[],captureId:e.target.value,summary:old[profile.id]?.summary??""}}))} required><option value="">Select reviewed capture</option>{data?.captures.filter(capture=>capture.status==="approved"&&capture.origin===profile.origin&&capture.routePrefix===profile.route_prefix).map(capture=><option key={capture.id} value={capture.id}>{capture.captureId} · {capture.source} · {capture.stepFingerprints.length} steps</option>)}</select></label>
          <label>Change summary<input value={drafts[profile.id]?.summary??""} onChange={e=>setDrafts(old=>({...old,[profile.id]:{...old[profile.id],behaviors:old[profile.id]?.behaviors??[],captureId:old[profile.id]?.captureId??"",summary:e.target.value}}))} required /></label>
          <label>Typed behaviors<select multiple value={drafts[profile.id]?.behaviors??[]} onChange={e=>setDrafts(old=>({...old,[profile.id]:{...old[profile.id],behaviors:Array.from(e.target.selectedOptions).map(o=>o.value),captureId:old[profile.id]?.captureId??"",summary:old[profile.id]?.summary??""}}))}>{portalBehaviorOptions(profile.origin,profile.route_prefix==="/"?[]:data?.genericOrigins).map(id=>
            <option key={id} value={id}>{id==="generic_form_apply_v1"?"Prepare reviewed generic forms (separate approval required)":id}</option>)}{embeddedGreenhouseScopeAllowed(profile.origin,profile.route_prefix)&&<option value={EMBEDDED_GREENHOUSE_BEHAVIOR}>{EMBEDDED_GREENHOUSE_BEHAVIOR}</option>}</select></label>
          {drafts[profile.id]?.behaviors.includes(EMBEDDED_GREENHOUSE_BEHAVIOR)&&<p className={styles.help}>Select generic_form_inspect_v1 as well, one reviewed step fingerprint and Human only accounts.</p>}
          <AccountPolicySelect value={drafts[profile.id]?.accountPolicy??"human_only"} onChange={accountPolicy=>setDrafts(old=>({...old,[profile.id]:{behaviors:old[profile.id]?.behaviors??[],captureId:old[profile.id]?.captureId??"",summary:old[profile.id]?.summary??"",accountPolicy}}))} />
          <button disabled={busy!==null}>Save draft</button>
        </form>}
        {canEdit&&(profile.playbooks??[]).filter(book=>book.status==="draft").map(book=><button key={book.id} disabled={busy!==null}
          onClick={()=>void send(`approve-${book.id}`,`/api/admin/portal-coverage/profiles/${profile.id}/playbooks`,"PATCH",{playbookId:book.id})}>Approve v{book.version} and make current</button>)}
      </article>)}
    </section>}
    <section className={styles.section} aria-label="Portal cases needing review">
      <div className={styles.heading}><h2>{caseId?"Case details":needsYouOnly?"Portal cases needing you":"Portal discovery cases"}</h2><span>{cases.filter(item=>["open","assigned"].includes(item.status)).length} open</span></div>
      {!data&&!error&&<p role="status">Loading portal cases…</p>}
      {data&&!cases.length&&<p>{caseId?"This portal case is unavailable.":"No portal cases are waiting."}</p>}
      {cases.map(item=><article className={styles.ticket} key={item.id}>
        <div className={styles.ticketHead}><div><strong>{item.type.replaceAll("_"," ")}</strong><span>{item.origin}{item.routePrefix} · {item.profileKey??"unmanaged route"}</span></div>
          <span className={styles.status}>{item.status} · owner {item.ownerLabel}{item.assignedTo?` · assigned` : ""}</span></div>
        <p className={styles.help}>Case {item.id} · {new Date(item.createdAt).toLocaleString()} · route {item.routeFingerprint}</p>
        {item.controlFingerprint&&<p className={styles.help}>Control fingerprint: {item.controlFingerprint}</p>}
        {item.formFingerprint&&<p className={styles.help}>Observed form fingerprint: {item.formFingerprint}</p>}
        <p className={styles.help}>Evidence: {Object.entries(item.evidence??{}).map(([key,value])=>`${key}=${value}`).join(" · ")||"fingerprints only"}</p>
        <p className={styles.help}>Affected tickets ({item.occurrenceCount} total; latest {item.occurrences?.length??0} shown): {(item.occurrences??[]).map((occ,index)=><span key={`${occ.queueJobId}-${index}`}>{occ.applicationId?`Application ${occ.applicationId}`:"Application unavailable"}{occ.queueJobId?` · Queue ${occ.queueJobId}`:""}{index+1<item.occurrences.length?"; ":""}</span>)}</p>
        {(item.manualDisposition||item.resolutionNote)&&<p className={styles.help}>Resolution: {item.manualDisposition??"—"}{item.resolutionNote?` · ${item.resolutionNote}`:""}</p>}
        {caseId&&(item.occurrences??[]).filter(occ=>!occ.queueJobId&&occ.applicationId).map(occ=><p key={occ.applicationId}>
          <Link href={`/application-queue?applicationId=${encodeURIComponent(occ.applicationId!)}`}>Open application ticket {occ.applicationId}</Link>
        </p>)}
        {(item.occurrences??[]).filter(occ=>occ.queueJobId&&occ.applicationId).map(occ=><p key={`${occ.queueJobId}-${occ.applicationId}`}>
          <Link href={`/ai-apply-queue?tab=needs-attention&applicationId=${encodeURIComponent(occ.applicationId!)}`}>Open exact ticket for controlled retry</Link>
          <span className={styles.help}> · Queue {occ.queueJobId}</span></p>)}
        {canEdit&&item.type==="novel_route"&&["open","assigned"].includes(item.status)&&item.formFingerprint&&
          item.evidence?.adapterId===EMBEDDED_GREENHOUSE_BEHAVIOR&&data?.profiles.some(profile=>
            profile.origin===item.origin&&profile.route_prefix===item.routePrefix&&profile.status!=="retired")&&<div className={styles.actions}>
          <label><input type="checkbox" checked={attendedCases[item.id]??false} onChange={event=>
            setAttendedCases(previous=>({...previous,[item.id]:event.target.checked}))}/>
            I inspected the exact employer form recorded in this observation.</label>
          <button disabled={busy!==null||!attendedCases[item.id]} onClick={()=>void send(`capture-${item.id}`,
            `/api/admin/portal-coverage/cases/${item.id}/capture`,"POST",{reviewed:true})}>Prepare attended capture</button>
          <p className={styles.help}>Uses the worker's original structural fingerprint. Review the pending capture above, then select it in this route's playbook.</p>
        </div>}
        {canEdit&&item.evidence?.reasonCode==="visual_technical_stop"&&["open","assigned"].includes(item.status)&&
          (caseId ? <PortalRetryPreview key={item.id+item.updatedAt} caseId={item.id}/> :
            <Link href={`/automation/portal-cases/${item.id}`}>Review affected tickets</Link>)}
        {canEdit&&["open","assigned"].includes(item.status)&&<div className={styles.actions}>
          <button disabled={busy!==null} onClick={()=>void send(`assign-${item.id}`,`/api/admin/portal-coverage/cases/${item.id}`,"PATCH",{action:"assign_to_me"})}>Assign to me</button>
          {data?.profiles.filter(profile=>profile.status==="approved"&&profile.origin===item.origin&&scopeMatches(item.routePrefix,profile.route_prefix)).flatMap(profile=>profile.playbooks.filter(book=>book.status==="approved"&&book.version===profile.active_playbook_version).map(book=><button key={book.id} disabled={busy!==null}
            onClick={()=>void send(`link-${item.id}`,`/api/admin/portal-coverage/cases/${item.id}`,"PATCH",{action:"link_playbook",playbookId:book.id})}>Link approved v{book.version}</button>))}
          <select id={`disposition-${item.id}`} defaultValue=""><option value="" disabled>Manual disposition…</option>{["known_behavior","unsupported_portal","duplicate_signal","unsafe_route","other"].map(value=><option key={value}>{value}</option>)}</select>
          <button className={styles.secondary} disabled={busy!==null} onClick={()=>{const el=document.getElementById(`disposition-${item.id}`) as HTMLSelectElement|null;
            if(!el?.value){setError("Select a manual disposition before closing the case.");return;}
            void send(`resolve-${item.id}`,`/api/admin/portal-coverage/cases/${item.id}`,"PATCH",{action:"resolve",manualDisposition:el.value});}}>Resolve with disposition</button>
          <button className={styles.secondary} disabled={busy!==null} onClick={()=>void send(`dismiss-${item.id}`,`/api/admin/portal-coverage/cases/${item.id}`,"PATCH",{action:"dismiss",note:"Reviewed in Portal Coverage"})}>Dismiss</button>
        </div>}
      </article>)}
      {!caseId&&!needsYouOnly&&data?.pagination?.nextOffset!==null&&data?.pagination?.nextOffset!==undefined&&<button className={styles.secondary} disabled={busy!==null} onClick={()=>void loadMore()}>{busy==="load-more"?"Loading…":"Load more cases"}</button>}
    </section>
    </>}
  </div>;
}
