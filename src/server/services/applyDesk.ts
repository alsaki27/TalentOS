import { query, queryOne } from "@/server/db/neon";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { browserQueueSnapshotSql } from "./browserWorkerQueueService";
import { deskPolicies, deskRowsSql } from "./applyDeskSql";
import { explainPreparation, routeAiApplyTicket } from "./aiApplyRoutingService";
import { isAiApplyPaused, refreshAutomationSnapshot } from "./automationControls";
import { exactPublicHttpsUrl } from "./jobApplicationRouteService";
import { approvedLoginEmail } from "./candidateAccountEmail";
import { recoveryAvailableForDesk } from "./accountRecoveryBroker";
import { isWorkdayAccountAutomationAllowed } from "./workdayAccounts";
import { requirePortalAccess } from "./portalPermission";
import { aeQueueScopeSql, museStuckSql } from "@/server/repositories/museStuckSql";
import { AE_QUEUE_LABEL, isAeQueueStage } from "@/lib/museQueue";
import { isJobBoardUrl } from "@/lib/museHandover";
import { isExcludedRecoveryPortal } from "@/lib/ai/ai-apply-agents/recoveryLinkSelector";

export const deskEnabled = () => process.env.AI_APPLY_DESK_ENABLED === "true" && isAiApplyQueueEnabled();
export const deskUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export class DeskError extends Error {
  constructor(message: string, readonly status=409) { super(message); }
}

const decisions = {
  reconcile: ["ae","Inspect the submission evidence. Do not start another application."],
  review: ["ae","Open the verified review tab. Check the candidate, employer, requisition and PDF before submitting."],
  inspect_draft: ["ae","Check the existing browser draft and employer receipt before taking any action."],
  inspect_queue: ["ae","Check enrollment and the existing worker request. Do not queue another attempt."],
  assigned_elsewhere: ["ae","The assigned application engineer owns the handoff. A supervisor can inspect it."],
  verify: ["ae","Inspect the existing attempt. Complete any human verification in the assigned browser."],
  answer: ["assistant","Check the ticket for an approved answer. If missing, draft the exact question for staff. Resume only after approval."],
  research: ["assistant","Research the employer careers page and exact requisition. Check the URL against TalentOS before handoff."],
  account: ["assistant","Check the broker status. Wait for confirmed access on the same employer origin before retrying."],
  account_review: ["assistant","Diagnose the broker stop and send the AE to the existing run for any required verification. No new run is authorized."],
  capacity: ["assistant","Wait for a free registered candidate profile. Do not create a competing worker request."],
  resume: ["ae","Approve the correct PDF revision for this ticket before preparation."],
  working: ["lab","Track the existing request. The worker stops at review."],
  ae_return: ["ae","Check this returned ticket in the AE Queue. Resolve the blocker there before any handoff."],
  waiting_lab: ["lab","Already handed off. Wait for the registered candidate PC to pick it up. Do not send it again."],
  ambiguous_pc: ["ae","Multiple PCs have this candidate enabled. Confirm the dedicated PC in Lab Controls before handoff."],
  no_pc: ["ae","No enabled PC has this candidate. Check the dedicated profile in Lab Controls."],
  existing_handoff: ["ae","Inspect the existing TalentOS handoff. It already has a routing decision."],
  outside_pilot: ["ae","The ticket is outside the enabled rollout."],
  review_required: ["ae","Check job availability and finish the application review."],
  duplicate: ["ae","Resolve the matching opening before assigning a browser."],
  staff_hold: ["ae","Respect the existing staff hold or assignment."],
  confirmed: ["ae","A submission receipt is recorded. No further attempt."],
  reported: ["ae","Application marked applied. No independent worker receipt is shown."],
  paused: ["ae","Automation is paused. Keep the existing ticket and attempt."],
  check_preparation: ["assistant","Check the current application, profile, PDF and portal eligibility."],
  blocked: ["assistant","Resolve the eligibility check before requesting a new preview."],
  prepare: ["ae","Review the exact preparation handoff in TalentOS. The lab worker stops before final submission."],
} as const;

type Decision = keyof typeof decisions;
type Row = {
  id: string; candidate_id: string; candidate_name:string|null; app_number: number|null; assigned_to_user_id: string|null;
  title: string|null; company: string|null; location: string|null; stage: string; decision: Decision;
  run_id: string|null; run_status: string|null; run_reason: string|null; handoff: string|null;
  worker_id: string|null; available_worker: string|null; revision_key: string;
  verified_url: string|null; route_id: string|null; original_url: string|null;
  policy: {origin: string; portal:string; jobUrl:string}|null;
  recovery_state: string|null; recovery_kind: string|null; export_id: string|null;
  viewer:string; staff_id:string|null; portal_access_id:string|null; playbook_required:boolean|null;
  registered_pcs:number; returned:boolean; pending_return:boolean;
  recovering:boolean; recovery_limited:boolean; review_live:boolean;
};
const safeCode = (s: string|null) => s && /^[a-z_]{1,80}$/.test(s) ? s : null;
const clean = (s: string|null) => s?.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0,150) || null;

async function rows(actor: string, id?: string, cursor?: string, limit = 1, queue="all") {
  if (!deskEnabled()) throw new DeskError("Apply Desk is disabled.",404);
  if (!deskUuid.test(actor) || (id!==undefined && !deskUuid.test(id)) || (cursor!==undefined && !deskUuid.test(cursor)))
    throw new DeskError("Invalid ticket or cursor.",400);
  await refreshAutomationSnapshot();
  const group = queue==="all" ? "" : queue==="returned" ? `AND ${museStuckSql("a")}` : `AND NOT ${museStuckSql("a")}`;
  const filter = id ? "a.id=$3" : `${aeQueueScopeSql} ${group} AND ($3::uuid IS NULL OR a.id>$3)`;
  const statement=deskRowsSql(browserQueueSnapshotSql,"$1","$2",filter,!id);
  return query<Row>(`SELECT * FROM (${statement}) desk ORDER BY id`,
    [actor,JSON.stringify(deskPolicies()),id ?? cursor ?? null,...(id ? [] : [limit])]);
}

async function one(actor:string,id:string) {
  if(!id) throw new DeskError("Missing ticket.",400);
  const row=(await rows(actor,id))[0];
  if (!row) throw new DeskError("Ticket unavailable for this operator.",404);
  return row;
}

// Only public, structured identifiers. Do not expose arbitrary posting URLs,
// tracking parameters, candidate attributes or employer account identifiers.
function requisition(row: Row) {
  const url=row.verified_url ?? row.original_url;
  if (!exactPublicHttpsUrl(url) || !url || isJobBoardUrl(url)) return null;
  const {hostname,pathname}=new URL(url);
  if(/(^|\.)greenhouse\.io$/.test(hostname)) return pathname.match(/\/jobs\/(\d{1,20})\/?$/)?.[1] ?? null;
  if(/(^|\.)(lever\.co|ashbyhq\.com)$/.test(hostname)) return pathname.split("/").find(s=>deskUuid.test(s)) ?? null;
  if(hostname.endsWith(".myworkdayjobs.com")) return pathname.match(/_([A-Za-z0-9-]{2,40})\/?$/)?.[1] ?? null;
  return null;
}

function describe(row: Row, decision:Decision=row.decision) {
  const [owner,next]=decisions[decision];
  return { application_id:row.id, app_number:row.app_number, employer:clean(row.company), title:clean(row.title),
    location:clean(row.location), requisition:requisition(row), stage:isAeQueueStage(row.stage) ? AE_QUEUE_LABEL : row.stage, owner, next, decision,
    queue:row.returned?"returned":"ready",
    lab_profile:row.registered_pcs>1?"ambiguous":row.registered_pcs===0?"unavailable":"registered",
    assigned:!!row.assigned_to_user_id, assigned_to_me:row.assigned_to_user_id===row.viewer,
    review_tab_current:!!row.review_live,
    run_id:row.run_id, run_status:row.run_status, reason:safeCode(row.handoff ?? row.run_reason),
    approved_pdf:!!row.export_id, portal:row.policy?.portal ?? null, revision:row.revision_key };
}

export async function deskInbox(actor:string, limit=10, cursor?:string, queue="all") {
  if (!["all","ready","returned"].includes(queue)) throw new DeskError("Invalid queue.",400);
  if(!Number.isSafeInteger(limit) || limit<1 || limit>25) throw new DeskError("Limit must be 1 to 25.",400);
  const page=await rows(actor,undefined,cursor,limit+1,queue);
  const paused=await isAiApplyPaused();
  return { paused, tickets:page.slice(0,limit).map(r=>describe(r,paused && r.decision==="check_preparation"?"paused":r.decision)),
    next_cursor:page.length>limit?page[limit-1].id:null };
}

// A match is an identity check, never a write grant. No user URL is fetched.
export async function deskCheckLink(actor:string,id:string,url:string) {
  const row=await one(actor,id);
  if(!exactPublicHttpsUrl(url) || isJobBoardUrl(url) || isExcludedRecoveryPortal(new URL(url).origin) || new URL(url).hash ||
      [...new URL(url).searchParams.keys()].some(k=>/token|session|password|email|auth|secret|signature|code/i.test(k)))
    throw new DeskError("Use a public HTTPS employer posting.",400);
  const verified=row.verified_url===url;
  const saved=!row.route_id && row.original_url===url && row.policy?.jobUrl===url;
  return {application_id:id, match:verified?"verified_route":saved?"saved_posting":"unverified",
    eligible_site:(verified || saved) && row.policy?.jobUrl===url,
    next:verified || saved ? "Check ticket readiness separately." : "Route evidence requires independent verification in TalentOS."};
}

async function broker(row:Row) {
  // Eligibility is provisional. The worker rechecks its lease, mailbox, account grant,
  // recovery limits, portal scope and encryption before any external operation.
  const site=row.policy;
  let supported=false;
  if (site && !row.recovery_limited && !row.recovering && !requirePortalAccess() && !row.portal_access_id && !row.playbook_required &&
      process.env.ACCOUNT_RECOVERY_ENABLED==="true" && !await isAiApplyPaused() &&
      await recoveryAvailableForDesk(site.origin)) {
    const ticket={queueLane:"ai_apply",jobUrl:site.jobUrl,policyOrigin:site.origin,policyPortal:site.portal,
      accountEmail:await approvedLoginEmail(row.candidate_id)};
    supported=site.portal==="workday" ? await isWorkdayAccountAutomationAllowed(ticket)
      : !!ticket.accountEmail && ["greenhouse","lever","ashby"].includes(site.portal);
  }
  return {status:row.recovery_state,operation:row.recovery_kind, recovery_in_progress:row.recovering,
    access:row.recovering?"existing_recovery":row.recovery_limited?"rate_limited":
      supported?"worker_lease_required":"no_automatic_access_indicated",
    boundary:"Worker configuration, current lease, rate limits and portal grants govern recovery. Never ask for passwords, links or codes."};
}

async function evaluate(actor:string,row:Row) {
  let decision=row.decision, blocker:string|null=null;
  if (decision==="ae_return") {
    // Never include the free-text reason. Reuse the exact decision behind the
    // AE Queue button, which also checks earlier work and possible submission.
    const {handoverBlockers}=await import("./museHandoverService");
    const check=await handoverBlockers([row.id]);
    blocker=check.has(row.id)?check.get(row.id) ?? null:"staff_review";
  }
  if (decision==="check_preparation") {
    if(await isAiApplyPaused()) decision="paused";
    else if (!row.policy || !exactPublicHttpsUrl(row.policy.jobUrl) || isJobBoardUrl(row.policy.jobUrl)) decision="research";
    else {
      const recovery=row.run_id && row.run_reason ? {runId:row.run_id,reason:row.run_reason}:undefined;
      const check=await explainPreparation(row.id,{actor,worker:row.available_worker!,recovery});
      blocker=check.reason;
      if(!check.checks.policy || !check.checks.pdf || !check.checks.enrolled || !check.checks.reviewer ||
         !check.checks.review || !check.checks.job || !check.checks.candidate || !check.checks.stage || check.checks.paused)
        blocker=blocker || "eligibility_changed";
      decision=blocker?"blocked":"prepare";
    }
  }
  const account=await broker(row);
  const returnedNext=decision==="ae_return" ? blocker===null
    ? "Open the AE Queue to review the returned ticket and use Send to lab worker once if still eligible."
    : "Resolve the listed blocker in the AE Queue. Do not resend the ticket." : undefined;
  return {...describe(row,decision),...(returnedNext?{next:returnedNext}:{}),blocker:safeCode(blocker),account,
    destination_host:row.policy ? new URL(row.policy.origin).hostname : null,
    change: row.decision!=="check_preparation"?null : row.run_reason==="employer_sign_in_required"?"confirmed_login_after_stop":
      row.run_reason==="approved_pdf_unavailable"?"new_approved_export":row.handoff?"verified_route_after_stop":"first_preparation",
    can_prepare:decision==="prepare"};
}

export async function deskDetail(actor:string,id:string) {
  return evaluate(actor,await one(actor,id));
}

export async function deskStaffPreview(actor:string,id:string) {
  const row=await one(actor,id);
  return {...await evaluate(actor,row), candidate:clean(row.candidate_name), candidate_id:row.candidate_id,
    pdf_export:row.export_id, worker:row.registered_pcs===1?row.available_worker:null, staff_id:row.staff_id, destination:row.policy?.jobUrl ?? null};
}

export async function deskConfirm(actor:string,id:string,revision:string) {
  if(!/^[0-9a-f]{64}$/.test(revision)) throw new DeskError("Invalid preview.",400);
  const row=await one(actor,id);
  const key="desk:"+revision;
  const prior=()=>queryOne<{id:string;status:string}>(`SELECT id,status FROM browser_worker_queue_jobs
    WHERE application_id=$1 AND requested_by=$2 AND idempotency_key=$3 AND queue_lane='ai_apply'`,[id,actor,"ai:"+key]);
  const seen=await prior();
  if(seen) return {request_id:seen.id,status:seen.status,replayed:true};
  if (row.revision_key!==revision || !row.available_worker || !row.policy || !(await evaluate(actor,row)).can_prepare)
    throw new DeskError("The ticket or its evidence changed. Refresh the preview.");
  const recovery=row.run_id && row.run_reason ? {runId:row.run_id,reason:row.run_reason}:undefined;
  const result=await routeAiApplyTicket(id,actor,key,row.available_worker,false,false,recovery,undefined,
    "ae",[row.policy.origin],{deskRevision:revision});
  if(!result.requestId) {
    const raced=await prior();
    if(raced) return {request_id:raced.id,status:raced.status,replayed:true};
    throw new DeskError("The worker did not accept this handoff. Check the current ticket.");
  }
  return {request_id:result.requestId,status:result.status,replayed:false};
}
