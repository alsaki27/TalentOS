import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { AI_APPLY_MANUAL_REASONS } from "@/lib/aiApplyStaffHandoff";
import { handoverBlocker, HANDOVER_BLOCKERS, type HandoverBlocker, type HandoverFacts } from "@/lib/museHandover";
import { reviewedPublicFormPosting } from "@/lib/reviewedPublicForms";
import { isOnCompanyList, STARTING_VERY_LARGE_COMPANIES } from "@/lib/veryLargeCompanies";
import { query, sql } from "@/server/db/neon";
import { aiApplyManualTakeoverSql, unconfirmedSubmissionSql } from "@/server/repositories/aiApplyQueueProjection";
import { museHandedOverSql, museStuckReasonSql, museStuckSql } from "@/server/repositories/museStuckSql";
import { aiApplyEnrollmentSql } from "@/server/services/aiApplyEnrollment";
import { pickupRoute } from "@/server/services/aiApplyRoutingService";
import { isAiApplyPaused, isAutomationEffective, refreshAutomationSnapshot } from "@/server/services/automationControls";
import { configuredBrowserRoutePolicies, preparationCapabilitySql } from "@/server/services/browserWorkerEmployerPolicy";
import { browserQueueSnapshotSql as snapshot } from "@/server/services/browserWorkerQueueService";
import { enabledLabCount, labProfileEnabled } from "@/server/services/labControlSql";
import { AUTOMATIC_RETURN_CLOSED_JOB, AUTOMATIC_RETURN_HUMAN_HOLD, automaticReturnStateSql, recheckDuplicateSql, recheckHoldSql, recheckRoster, rosterCandidateSql, rosterLabSql } from "./aeReturnPolicy";
import { APPLIED_OR_QUEUED_ELSEWHERE, linkedInEasyApply } from "@/server/services/museQueueService";
import { listVeryLargeCompanies } from "@/server/services/veryLargeCompanyService";

/** Off unless the environment says so. The buttons on the AE Queue work either way. */
export function museHandoverIsAutomatic(): boolean {
  return process.env.AI_APPLY_MUSE_STUCK_HANDOVER === "true";
}

export interface HandoverActor { userId: string; name: string }
export interface HandoverResult { sent: boolean; reason: HandoverBlocker | null; message: string }

const STAGE = "COALESCE(a.application_stage, a.ae_stage)";
const OPEN = `a.applied_at IS NULL AND a.ae_applied_at IS NULL
  AND a.status NOT IN ('applied','rejected','withdrawn','closed') AND a.source_type IS DISTINCT FROM 'custom_interview'`;
/** A run that was queued and never picked up is not a try. */
const EARLIER_RUN = `EXISTS (SELECT 1 FROM browser_worker_queue_jobs r WHERE r.application_id = a.id AND r.queue_lane = 'ai_apply'
  AND NOT (r.status = 'failed' AND r.attempt = 0 AND r.started_at IS NULL
    AND COALESCE(r.result->>'reason', '') = 'worker_pickup_timed_out'))`;

/** Why each of these tickets may or may not go to a lab PC. Read only. */
export async function handoverBlockers(applicationIds: string[]): Promise<Map<string, HandoverBlocker | null>> {
  const result = new Map<string, HandoverBlocker | null>();
  if (!applicationIds.length || !isAiApplyQueueEnabled()) return result;
  await refreshAutomationSnapshot();
  const [paused, atsOn] = await Promise.all([isAiApplyPaused(), isAutomationEffective("ats_preparation")]);
  // The same site match a lab PC's pickup uses, so this never promises what pickup would refuse.
  const route = pickupRoute("$2");
  const posting = "COALESCE(NULLIF(BTRIM(j.apply_url),''), NULLIF(BTRIM(j.source_url),''))";
  const pcs = (site: boolean) => `(SELECT count(*)::int FROM browser_worker_queue_workers w
    WHERE w.revoked_at IS NULL AND a.candidate_id = ANY(w.advertised_candidate_ids) AND ${labProfileEnabled("w", "a.candidate_id")}
    ${site ? `AND ${preparationCapabilitySql("site.policy")} = ANY(w.ats_preparation_origins)
      ${route.external ? "AND (application_route.id IS NULL OR w.application_route_support IS TRUE)" : ""}` : ""})`;
  type Row = Omit<HandoverFacts, "veryLargeCompany" | "paused" | "atsOff" | "reviewedPublicForm"> & { id: string; company: string | null };
  const rows = await query<Row>(
    `SELECT a.id, j.company, ${museStuckSql("a")} AS stuck, ${museStuckReasonSql("a")} AS reason,
        (${STAGE} IN ('grunter_apply', 'ready_for_application') AND ${OPEN}) AS open,
        ${museHandedOverSql("a")} AS "alreadySent", ${unconfirmedSubmissionSql("a")} AS unconfirmed,
        ${APPLIED_OR_QUEUED_ELSEWHERE} AS duplicate, ${EARLIER_RUN} AS "earlierRun",
        (${aiApplyManualTakeoverSql("a")} OR EXISTS (SELECT 1 FROM browser_worker_queue_handoffs h WHERE h.application_id = a.id
          AND (h.reason LIKE 'external\\_apply\\_%' OR h.reason = ANY($3::text[])))) AS "takenOver",
        ${linkedInEasyApply()} AS "easyApply",
        (c.status = 'active' AND c.pipeline_stage = 'applying') IS TRUE AS "candidateApplying",
        (${aiApplyEnrollmentSql("a")}) IS TRUE AS enrolled,
        (a.review_status = 'approved' OR (a.review_status = 'not_required' AND a.ae_reviewed_at IS NOT NULL)) IS TRUE AS reviewed,
        j.is_active IS TRUE AS "jobOpen",
        EXISTS (SELECT 1 FROM applications a ${snapshot.sourceJoins} WHERE a.id = ticket.id AND v.status = 'approved') AS "hasPdf",
        COALESCE(site.policy->>'jobUrl', ${route.external ? "application_route.destination_url," : ""} ${posting}) AS url,
        site.policy->>'portal' AS portal, ${pcs(false)} AS "candidatePcs", ${pcs(true)} AS "sitePcs"
      FROM applications a
      CROSS JOIN LATERAL (SELECT a.id) ticket
      LEFT JOIN candidates c ON c.id = a.candidate_id
      LEFT JOIN jobs j ON j.id = a.job_id
      ${route.join}
      WHERE a.id = ANY($1::uuid[])`,
    [applicationIds, JSON.stringify(configuredBrowserRoutePolicies()), AI_APPLY_MANUAL_REASONS],
  );
  const big = await listVeryLargeCompanies().catch(() => STARTING_VERY_LARGE_COMPANIES);
  for (const row of rows) {
    result.set(row.id, handoverBlocker({
      ...row, paused, atsOff: !atsOn, veryLargeCompany: isOnCompanyList(row.company, big),
      reviewedPublicForm: row.portal === "public" && reviewedPublicFormPosting(row.url ?? ""),
    }));
  }
  return result;
}

const refused = (reason: HandoverBlocker): HandoverResult => ({ sent: false, reason, message: HANDOVER_BLOCKERS[reason] });

/**
 * Moves a Muse-stuck ticket back to Ready for AE Application and leaves it waiting for the first free
 * lab PC that may take it, the same way a staff Reset waits. It is one try for one Muse stop.
 */
export async function sendToLabWorker(applicationId: string, actor: HandoverActor,
  recheck?: {candidate:string; job:string; returned:string; revision:string; stopReason:string}, automatic = false,
  targetWorkerId?: string): Promise<HandoverResult> {
  const blockers = await handoverBlockers([applicationId]);
  const blocker = blockers.has(applicationId) ? blockers.get(applicationId)! : "not_open";
  if (blocker) return refused(blocker);
  const connection = sql();
  const route = pickupRoute("$" + (recheck ? "9" : "4"));
  // A manual PC choice must be enforced in the same locked write that records the handoff.
  // The current dedicated roster permits one eligible PC per candidate; do not silently
  // send to another PC if the binding changes between the preview and this click.
  const targetParameter = recheck ? 11 : 5;
  const holds = recheckRoster().length || recheck
    ? `(NOT (${rosterCandidateSql("a.candidate_id")}) OR ${await recheckHoldSql("a")})` : "TRUE";
  const results = await connection.transaction<{ id: string }[]>([
    connection.query("SELECT id FROM applications WHERE id = $1 FOR UPDATE", [applicationId]),
    // Checked again here: Muse, another click or a PC may have moved it since.
    connection.query(
      `WITH ticket AS (
         SELECT a.id, ${STAGE} AS stage FROM applications a
          JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id ${route.join}
          WHERE a.id = $1 AND ${STAGE} IN ('grunter_apply', 'ready_for_application') AND ${OPEN}
            ${recheck || automatic ? `AND ${automaticReturnStateSql("a")}` : ""}
            AND ${museStuckSql("a")} AND NOT ${museHandedOverSql("a")} AND NOT ${unconfirmedSubmissionSql("a")}
            AND NOT ${EARLIER_RUN} AND NOT (${aiApplyManualTakeoverSql("a")})
            AND ${enabledLabCount("a.candidate_id")}=1
            ${recheck || automatic ? `AND (NOT (${rosterCandidateSql("a.candidate_id")})
              OR (coalesce(${museStuckReasonSql("a")},'') !~* '${AUTOMATIC_RETURN_HUMAN_HOLD}'
                AND coalesce(${museStuckReasonSql("a")},'') !~* '${AUTOMATIC_RETURN_CLOSED_JOB}'))` : ''}
            AND EXISTS (SELECT FROM browser_worker_queue_workers w WHERE ${rosterLabSql("w","a.candidate_id")}
              AND w.revoked_at IS NULL AND a.candidate_id=ANY(w.advertised_candidate_ids)
              AND ${labProfileEnabled("w","a.candidate_id")}
              AND ($${targetParameter}::uuid IS NULL OR w.id=$${targetParameter}::uuid))
            AND c.status='active' AND c.pipeline_stage='applying' AND j.is_active IS TRUE
            AND (a.review_status='approved' OR (a.review_status='not_required' AND a.ae_reviewed_at IS NOT NULL))
            AND ${aiApplyEnrollmentSql("a")} AND NOT ${APPLIED_OR_QUEUED_ELSEWHERE}
            AND (NOT (${rosterCandidateSql("a.candidate_id")}) OR NOT ${recheckDuplicateSql("a.candidate_id","a.id","a.job_id")})
            AND ${holds}
            AND NOT EXISTS (SELECT FROM browser_worker_queue_routing_events held WHERE held.application_id=a.id
              AND held.reason='approved_pdf_restored_hold')
            AND NOT EXISTS (SELECT FROM browser_worker_queue_jobs held WHERE held.application_id=a.id
              AND held.status IN ('queued','leased','parked','prepared','submission_unknown'))
            AND EXISTS (SELECT FROM applications a ${snapshot.sourceJoins} WHERE a.id=$1 AND v.status='approved')
            AND site.policy->>'kind'='ats_preparation'
            AND NOT EXISTS (SELECT FROM muse_claims mc WHERE mc.application_id=a.id)
            ${recheck ? `AND a.candidate_id=$4 AND a.job_id=$5 AND a.xmin::text=$6 AND ${STAGE}='grunter_apply'
              AND ${rosterCandidateSql("a.candidate_id")}
              AND EXISTS (SELECT FROM application_stage_history pass WHERE pass.application_id=a.id AND pass.changed_at=$7::timestamptz
                AND pass.from_stage='ready_for_muse' AND pass.to_stage='grunter_apply' AND pass.reason=$10)
              AND (SELECT max(h.changed_at) FROM application_stage_history h WHERE h.application_id=a.id)=$7::timestamptz
              AND NOT EXISTS (SELECT FROM browser_worker_submission_attempts s WHERE s.application_id=a.id)
              AND NOT EXISTS (SELECT FROM browser_worker_queue_handoffs h WHERE h.application_id=a.id
                AND (h.reason='staff_reset_waiting_worker' OR h.reason LIKE 'external\\_apply\\_%' OR h.reason=ANY($8::text[])))
            AND NOT EXISTS (SELECT FROM jobs j WHERE j.id=a.job_id AND (j.is_active IS NOT TRUE OR ${APPLIED_OR_QUEUED_ELSEWHERE}))` : ""}
       ), moved AS (
         UPDATE applications a SET application_stage = 'ready_for_application', ae_stage = 'ready_for_application',
           status = 'in_progress', application_stage_changed_at = now(), application_stage_changed_by_user_id = $2,
           application_stage_changed_by_name = $3, ae_stage_updated_at = now(), ae_stage_updated_by_user_id = $2,
           ae_stage_updated_by_name = $3, updated_at = now()
          FROM ticket WHERE a.id = ticket.id
          RETURNING a.id, ticket.stage AS from_stage
       ), history AS (
         INSERT INTO application_stage_history (application_id, from_stage, to_stage, changed_by_user_id, changed_by_name, reason, source)
         SELECT id, from_stage, 'ready_for_application', $2, $3, '${recheck ? "Automatic recheck sent to the lab worker" : "Sent to the lab worker"}', 'muse_handover' FROM moved
       ), waiting AS (
         INSERT INTO browser_worker_queue_handoffs AS h (application_id, requested_by, reason, created_at)
         SELECT id, $2, 'staff_reset_waiting_worker', clock_timestamp() FROM moved
         ON CONFLICT (application_id) DO UPDATE SET requested_by = EXCLUDED.requested_by, reason = EXCLUDED.reason,
           created_at = EXCLUDED.created_at
         RETURNING application_id, requested_by, reason, created_at
       ), logged AS (
         INSERT INTO browser_worker_queue_routing_events (application_id, requested_by, idempotency_key, reason, created_at)
         SELECT application_id, requested_by, 'muse-stuck:${recheck ? "recheck:" : ""}' || extract(epoch FROM created_at)::text
           || CASE WHEN $${targetParameter}::uuid IS NULL THEN '' ELSE ':pc:' || $${targetParameter}::text END,
           reason, created_at FROM waiting
         ON CONFLICT (application_id, requested_by, idempotency_key) DO NOTHING
       )
       SELECT id FROM moved`,
      [applicationId, actor.userId, actor.name, ...(recheck ? [recheck.candidate, recheck.job, recheck.revision,
        recheck.returned, AI_APPLY_MANUAL_REASONS] : []),JSON.stringify(configuredBrowserRoutePolicies()),...(recheck ? [recheck.stopReason] : []), targetWorkerId ?? null],
    ),
  ]);
  if (!results[results.length - 1][0]) return refused("not_open");
  return { sent: true, reason: null, message: "Sent to the lab worker. It starts when the candidate's PC is free." };
}

export interface HandoverSkip { reason: HandoverBlocker; message: string; count: number }
export interface HandoverBatch { eligible: string[]; sent: number; skipped: HandoverSkip[] }

export const HANDOVER_BATCH_LIMIT = 500;

/**
 * "Send eligible to lab worker". Without send it only says what would happen, for the confirmation.
 * Each ticket is checked again as it is sent.
 */
export async function sendEligibleToLabWorker(applicationIds: string[], actor: HandoverActor, send: boolean): Promise<HandoverBatch> {
  const ids = [...new Set(applicationIds)].slice(0, HANDOVER_BATCH_LIMIT);
  const blockers = await handoverBlockers(ids);
  const eligible = ids.filter(id => blockers.has(id) && !blockers.get(id));
  const skips = new Map<HandoverBlocker, number>();
  const skip = (reason: HandoverBlocker) => skips.set(reason, (skips.get(reason) ?? 0) + 1);
  for (const id of ids) {
    const blocker = blockers.has(id) ? blockers.get(id) : "not_open";
    if (blocker) skip(blocker);
  }
  let sent = 0;
  if (send) {
    for (const id of eligible) {
      const result = await sendToLabWorker(id, actor);
      if (result.sent) sent++;
      else skip(result.reason!);
    }
  }
  return {
    eligible, sent,
    skipped: [...skips].map(([reason, count]) => ({ reason, message: HANDOVER_BLOCKERS[reason], count })).sort((a, b) => b.count - a.count),
  };
}

/** Called after Muse sends a ticket on. A failure leaves the ticket in the AE queue, which still shows it. */
export async function autoHandOver(applicationId: string, actor: HandoverActor): Promise<HandoverResult | null> {
  if (!museHandoverIsAutomatic() || !isAiApplyQueueEnabled()) return null;
  try {
    return await sendToLabWorker(applicationId, actor, undefined, true);
  } catch (error) {
    console.warn("[muse-handover] Ticket stays in the AE queue", applicationId,
      error instanceof Error ? error.message : typeof error);
    return null;
  }
}
