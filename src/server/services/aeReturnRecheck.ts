import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { query } from "@/server/db/neon";
import { museHandedOverSql } from "@/server/repositories/museStuckSql";
import { aiApplyEnrollmentSql } from "./aiApplyEnrollment";
import { dispatchPendingAiReset, pickupRoute } from "./aiApplyRoutingService";
import { configuredBrowserRoutePolicies, preparationCapabilitySql } from "./browserWorkerEmployerPolicy";
import { isAtsPreparationOnly, PREPARATION_SCOPE_HEADER, registeredAtsPreparationOrigins, workerHash } from "./browserWorkerQueueService";
import { enabledLabCount, labPreparationProfileFree, labPreparationSlot, labProfileEnabled } from "./labControlSql";
import { handoverBlockers, museHandoverIsAutomatic, sendToLabWorker } from "./museHandoverService";
import { AUTOMATIC_RETURN_CLOSED_JOB, AUTOMATIC_RETURN_HUMAN_HOLD, automaticReturnStateSql, recheckDuplicateSql, recheckLabSql, recheckRoster } from "./aeReturnPolicy";
import { isAiApplyPaused, isAutomationEffective, refreshAutomationSnapshot } from "./automationControls";
export { recheckRoster } from "./aeReturnPolicy";

interface ReturnRow {
  id: string; reviewer: string; candidate: string; job: string; returned: string; revision: string; stopReason: string;
}

// Only called on an authenticated idle preparation poll, after existing work.
// Re-evaluate eligibility, never reset a run or generate a new attempt for a blocker.
export async function recheckReturnedTicket(request: Request, input: unknown): Promise<boolean> {
  const roster = recheckRoster();
  if (!roster.length || !museHandoverIsAutomatic() || !isAiApplyQueueEnabled() ||
      request.headers.has(PREPARATION_SCOPE_HEADER) || !isAtsPreparationOnly(input)) return false;
  const profiles = (input as { profiles?: {candidateId:string; busy?:boolean}[] }).profiles;
  const candidates = profiles?.filter(p => !p.busy).map(p => p.candidateId);
  if (!candidates?.length) return false;
  await refreshAutomationSnapshot();
  if (await isAiApplyPaused() || !await isAutomationEffective("ats_preparation")) return false;
  const route = pickupRoute("$4");
  const rows = await query<ReturnRow>(`
    WITH worker AS MATERIALIZED (
      UPDATE browser_worker_queue_workers w SET lab_controls=jsonb_set(COALESCE(w.lab_controls,'{}'::jsonb),
        '{aeReturnRecheckAt}',to_jsonb(extract(epoch FROM clock_timestamp())))
      WHERE w.credential_hash=$1 AND w.revoked_at IS NULL
        AND EXISTS (SELECT FROM candidates c WHERE c.id=ANY($2::uuid[]) AND c.candidate_number=ANY($3::bigint[])
          AND ${recheckLabSql("w","c.id")} AND ${labPreparationSlot("w")} AND ${labPreparationProfileFree("w","c.id")})
        AND CASE WHEN jsonb_typeof(w.lab_controls->'aeReturnRecheckAt')='number'
          THEN (w.lab_controls->>'aeReturnRecheckAt')::numeric < extract(epoch FROM now())-60 ELSE true END
      RETURNING w.*
    ) SELECT a.id, reviewer.user_id AS reviewer, a.candidate_id AS candidate, a.job_id AS job,
      pass.changed_at::text AS returned, a.xmin::text AS revision, pass.reason AS "stopReason"
    FROM worker w
    JOIN applications a ON a.candidate_id=ANY($2::uuid[]) AND a.candidate_id=ANY(w.advertised_candidate_ids)
    JOIN candidates c ON c.id=a.candidate_id AND c.candidate_number=ANY($3::bigint[])
    JOIN profiles reviewer ON reviewer.is_active AND reviewer.user_id=COALESCE(a.ae_reviewed_by_user_id,a.reviewed_by_user_id)
    JOIN jobs j ON j.id=a.job_id AND j.is_active
    JOIN LATERAL (SELECT h.changed_at,h.to_stage,h.from_stage,h.reason FROM application_stage_history h
      WHERE h.application_id=a.id
      ORDER BY h.changed_at DESC LIMIT 1) pass ON pass.from_stage='ready_for_muse' AND pass.to_stage='grunter_apply'
    ${route.join}
    WHERE w.credential_hash=$1 AND w.revoked_at IS NULL AND (w.next_claim_at IS NULL OR w.next_claim_at<=now())
      AND ${automaticReturnStateSql("a")}
      AND NOT ${recheckDuplicateSql("a.candidate_id","a.id","a.job_id")}
      AND a.applied_at IS NULL AND a.ae_applied_at IS NULL AND a.status NOT IN ('applied','withdrawn','rejected','closed')
      AND NULLIF(btrim(pass.reason),'') IS NOT NULL AND NOT ${museHandedOverSql("a")}
      AND pass.reason !~* '${AUTOMATIC_RETURN_HUMAN_HOLD}'
      AND pass.reason !~* '${AUTOMATIC_RETURN_CLOSED_JOB}'
      AND ${aiApplyEnrollmentSql("a")} AND ${labProfileEnabled("w","a.candidate_id")} AND ${enabledLabCount("a.candidate_id")}=1
      AND ${recheckLabSql("w","a.candidate_id")}
      AND ${labPreparationSlot("w")} AND ${labPreparationProfileFree("w","a.candidate_id")}
      AND site.policy->>'kind'='ats_preparation'
      AND ${preparationCapabilitySql("site.policy")}=ANY($5::text[])
      AND ${preparationCapabilitySql("site.policy")}=ANY(w.ats_preparation_origins)
      ${route.external ? "AND (application_route.id IS NULL OR w.application_route_support IS TRUE)" : ""}
      AND NOT EXISTS (SELECT FROM muse_claims mc WHERE mc.application_id=a.id)
      AND NOT EXISTS (SELECT FROM browser_worker_submission_attempts s WHERE s.application_id=a.id)
      AND NOT EXISTS (SELECT FROM browser_worker_queue_handoffs h WHERE h.application_id=a.id AND h.reason='staff_reset_waiting_worker')
    ORDER BY (a.id::text>coalesce(w.lab_controls->>'aeReturnRecheckCursor','')) DESC,a.id LIMIT 32`,
  [workerHash(request), candidates, roster, JSON.stringify(configuredBrowserRoutePolicies()), registeredAtsPreparationOrigins(input)]);
  if (!rows.length) return false;
  const blockers = await handoverBlockers(rows.map(row => row.id));
  const ticket = rows.find(row => blockers.get(row.id) === null);
  // Rotate past the attempted ticket even if its locked recheck fails. Advancing
  // past the entire page would repeatedly select its first row after wraparound.
  await query(`UPDATE browser_worker_queue_workers SET lab_controls=jsonb_set(COALESCE(lab_controls,'{}'::jsonb),
    '{aeReturnRecheckCursor}',to_jsonb($2::text)) WHERE credential_hash=$1 AND revoked_at IS NULL`,
  [workerHash(request),ticket?.id ?? rows[rows.length-1].id]);
  if (!ticket) return false;
  const result = await sendToLabWorker(ticket.id, {userId:ticket.reviewer,name:"Automatic lab handoff"}, ticket);
  return result.sent && dispatchPendingAiReset(request, input);
}
