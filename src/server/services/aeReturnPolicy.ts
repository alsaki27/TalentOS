import { enabledLabCount, labProfileEnabled } from "./labControlSql";
import { queryOne } from "@/server/db/neon";
import { sameOpeningSql } from "./ticketGate";
import { jobApplicationRoutesEnabled } from "./jobApplicationRouteProjection";

export const AUTOMATIC_RETURN_HUMAN_HOLD = "captcha|authenticator|\\m(mfa|sms|otp)\\M|verif(y|ication)|one[- ]time|phone.{0,20}code|\\mdo[[:space:]]+not[[:space:]]+(claim|apply|submit|retry|route|send|continue)\\M|\\mdon.?t[[:space:]]+(claim|apply|submit|retry|route|send|continue)\\M|\\m(?:requires?|needs?)[[:space:]]+(?:a[[:space:]]+)?(?:human|AE)[[:space:]]+review\\M|\\m(?:human|AE)[[:space:]-]hold\\M|\\m(?:held|hold)[[:space:]]+for[[:space:]]+(?:a[[:space:]]+)?(?:human|AE)\\M";
export const AUTOMATIC_RETURN_CLOSED_JOB = "no[[:space:]]+longer[[:space:]]+available|no[[:space:]]+opening|(?:job|posting|opening|position|role).{0,80}(expired|closed|filled)|(expired|closed|filled).{0,80}(job|posting|opening|position|role)";

/** Automation must not reconcile conflicting stages or ignore a later staff decision. */
export function automaticReturnStateSql(alias: string): string {
  return `(${alias}.application_stage='grunter_apply' AND ${alias}.ae_stage='grunter_apply'
    AND EXISTS (SELECT FROM application_stage_history current_return
      WHERE current_return.application_id=${alias}.id AND current_return.from_stage='ready_for_muse'
        AND current_return.to_stage='grunter_apply' AND NULLIF(btrim(current_return.reason),'') IS NOT NULL
        AND current_return.changed_at=(SELECT max(latest.changed_at) FROM application_stage_history latest
          WHERE latest.application_id=${alias}.id)
        AND 1=(SELECT count(*) FROM application_stage_history tied WHERE tied.application_id=${alias}.id
          AND tied.changed_at=current_return.changed_at)))`;
}

export function recheckDuplicateSql(candidate: string, application: string, job: string, posting = "j"): string {
  // Older preparation schemas may not have description_text yet.
  const same = sameOpeningSql("other_posting",posting)
    .replaceAll("other_posting.description_text","(to_jsonb(other_posting)->>'description_text')")
    .replaceAll(`${posting}.description_text`,`(to_jsonb(${posting})->>'description_text')`);
  const sameDestination = jobApplicationRoutesEnabled() ? ` OR EXISTS (
    SELECT FROM job_application_routes current_route JOIN job_application_routes peer_route
      ON peer_route.job_id=other_ticket.job_id AND peer_route.destination_status='verified'
      AND peer_route.route_kind IN ('external','direct_site')
    WHERE current_route.job_id=${job} AND current_route.destination_status='verified'
      AND current_route.route_kind IN ('external','direct_site')
      AND current_route.source_url=coalesce(nullif(btrim(${posting}.source_url),''),nullif(btrim(${posting}.apply_url),''))
      AND current_route.posting_key=job_application_posting_key(current_route.source_url)
      AND peer_route.source_url=coalesce(nullif(btrim(other_posting.source_url),''),nullif(btrim(other_posting.apply_url),''))
      AND peer_route.posting_key=job_application_posting_key(peer_route.source_url)
      AND (peer_route.destination_url=current_route.destination_url
        OR job_application_posting_key(peer_route.destination_url,true)=job_application_posting_key(current_route.destination_url,true)))` : "";
  return `EXISTS (SELECT FROM applications other_ticket JOIN jobs other_posting ON other_posting.id=other_ticket.job_id
    WHERE other_ticket.id<>${application} AND other_ticket.candidate_id=${candidate}
      AND (other_ticket.job_id=${job} OR ${same}${sameDestination})
      AND (other_ticket.applied_at IS NOT NULL OR other_ticket.ae_applied_at IS NOT NULL
        OR coalesce(other_ticket.application_stage,other_ticket.ae_stage) IN ('applied','ready_for_muse','grunter_apply')
        OR EXISTS (SELECT FROM browser_worker_queue_jobs other_run WHERE other_run.application_id=other_ticket.id
          AND other_run.status IN ('queued','leased','parked','prepared','submission_unknown'))))`;
}

export async function recheckHoldSql(alias: string): Promise<string> {
  const schema = await queryOne<{ready:boolean}>(`SELECT to_regprocedure('ai_apply_packet_held(uuid)') IS NOT NULL
    AND to_regprocedure('ai_visual_uncertain(uuid)') IS NOT NULL AS ready`,[]);
  return schema?.ready ? `(NOT ai_apply_packet_held(${alias}.id) AND NOT ai_visual_uncertain(${alias}.id))` : "FALSE";
}

export function recheckRoster(): string[] {
  const setting = process.env.AI_APPLY_RETURN_RECHECK_CANDIDATES ?? "";
  return /^[1-9]\d{0,8}(,[1-9]\d{0,8}){0,49}$/.test(setting) ? [...new Set(setting.split(","))] : [];
}

// SQL literals contain deployment configuration only, never worker input.
export function recheckLabSql(worker: string, candidate: string): string {
  const label = process.env.AI_APPLY_RETURN_RECHECK_LAB_LABEL;
  if (!label || label.length > 160 || /[\x00-\x1f]/.test(label)) return "FALSE";
  const literal = "'" + label.replaceAll("'", "''") + "'";
  return `(${worker}.revoked_at IS NULL AND ${worker}.label=${literal}
    AND ${candidate}=ANY(${worker}.advertised_candidate_ids) AND ${labProfileEnabled(worker,candidate)}
    AND ${enabledLabCount(candidate)}=1 AND NOT EXISTS (
      SELECT FROM browser_worker_queue_workers other_lab WHERE other_lab.id<>${worker}.id
      AND other_lab.revoked_at IS NULL AND lower(btrim(other_lab.label))=lower(btrim(${literal}))))`;
}

export function rosterCandidateSql(candidate: string): string {
  const roster = recheckRoster();
  return roster.length ? `EXISTS (SELECT FROM candidates recheck_candidate WHERE recheck_candidate.id=${candidate}
    AND recheck_candidate.candidate_number IN (${roster.join(",")}))` : "FALSE";
}

export function rosterLabSql(worker: string, candidate: string): string {
  return `(NOT (${rosterCandidateSql(candidate)}) OR ${recheckLabSql(worker,candidate)})`;
}
