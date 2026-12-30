import { labPreparationProfileFree, labPreparationSlot, labProfileEnabled } from "./labControlSql";
import { preparationCapabilitySql } from "./browserWorkerEmployerPolicy";
import { BROWSER_QUEUE_JOB_URL_SQL } from "@/lib/browserWorkerQueuePosting";
import { isEasyApplyTagsEnabled } from "@/lib/easyApply";
import { queryOne } from "@/server/db/neon";
import { recheckDuplicateSql, recheckHoldSql, recheckLabSql, recheckRoster, rosterCandidateSql, rosterLabSql } from "./aeReturnPolicy";
import { museStuckHeldSql } from "@/server/repositories/museStuckSql";
import { easyApplyProjectionSql } from "@/server/repositories/jobEasyApplyRepository";
import { postingNotHeldSql } from "./aiApplyAgents/postingLiveness";
import { aiApplyEnrollmentSql } from "./aiApplyEnrollment";
import { dispatchReviewedAiTicket, pickupRoute } from "./aiApplyRoutingService";
import { deliverAiApplyStaffNotices } from "./aiApplyStaffNotifications";
import { configuredBrowserRoutePolicies, linkedInBrowserEnabled } from "./browserWorkerEmployerPolicy";
import { browserQueueSnapshotSql as snapshot, pcCompletingAiSubmissionSql, isAtsPreparationOnly, registeredAtsPreparationOrigins, workerHash } from "./browserWorkerQueueService";

// Only pre-claim routing problems may be revisited without a new staff decision.
const recoverable = "('candidate_profile_not_registered','linkedin_submit_worker_unavailable','employer_worker_unavailable','linkedin_browser_submission_unavailable','multiple_candidate_workers','approved_pdf_unavailable','review_incomplete','reviewer_unavailable','ticket_not_ready','candidate_not_applying','candidate_inactive','posting_closed','posting_url_missing','posting_company_unverified')";

// The claims service authenticates the PC and validates its advertised profile list before calling this.
export async function discoverReviewedTicket(request: Request, input: unknown): Promise<boolean> {
  const enrollment = aiApplyEnrollmentSql("a");
  if (enrollment === "FALSE") return false;
  const body = input as { profiles?: { candidateId: string; busy?: boolean }[] };
  if (!body?.profiles?.length) return false;
  const atsOnly = isAtsPreparationOnly(input);
  const candidateIds = body.profiles.filter(p => !atsOnly || !p.busy).map(p => p.candidateId);
  if (!candidateIds.length) return false;
  const atsOrigins = atsOnly ? registeredAtsPreparationOrigins(input) : [];
  // A row held for a closed posting cannot be claimed, so it must not keep the PC from finding other work.
  const agentsOn = process.env.AI_APPLY_AGENTS_ENABLED === "true";
  const linkedinEnabled = linkedInBrowserEnabled();
  const prioritizeLinkedInEasyApply = linkedinEnabled && isEasyApplyTagsEnabled();
  const route = pickupRoute("$3");
  // A ticket with a verified route is judged by its destination, never as a LinkedIn posting.
  const routeless = route.external ? " AND application_route.id IS NULL" : "";
  // Only a newer verified employer route can release an untouched routing stop.
  const restoredRoute = route.external ? `(h.reason IN ('unsupported_platform','application_route_platform_not_qualified')
    AND ${rosterCandidateSql("a.candidate_id")} AND ${recheckLabSql("w","a.candidate_id")}
    AND application_route.destination_status='verified' AND application_route.updated_at>h.created_at
    AND site.policy->>'kind'='ats_preparation')` : "FALSE";
  const recoverableHandoff = `(h.reason IN ${recoverable} OR ${restoredRoute})`;
  const holds = recheckRoster().length ? `(NOT (${rosterCandidateSql("a.candidate_id")}) OR ${await recheckHoldSql("a")})` : "TRUE";
  const discovered = await queryOne<{ application_id: string | null; reported_ids: string[] }>(`
    WITH worker AS MATERIALIZED (
      SELECT w.id,w.label,w.revoked_at,w.registered_by,to_jsonb(w)->'lab_controls' AS lab_controls,w.advertised_candidate_ids,w.browser_submission_origins,w.ats_preparation_origins FROM browser_worker_queue_workers w
      WHERE w.credential_hash=$1 AND w.revoked_at IS NULL
        AND (w.next_claim_at IS NULL OR w.next_claim_at<=now())
        AND NOT ${pcCompletingAiSubmissionSql}
        ${atsOnly ? `AND ${labPreparationSlot("w")}` : ""}
        AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_jobs busy
          WHERE busy.worker_id=w.id AND (${atsOnly ? "" : "busy.status='leased' OR "}(busy.status='queued'
            AND ${labProfileEnabled("w","busy.candidate_id")} AND busy.candidate_id=ANY($2::uuid[]) AND (busy.pickup_after IS NULL OR busy.pickup_after<=now())
            ${atsOnly ? `AND ${labPreparationProfileFree("w","busy.candidate_id")}` : ""}
            ${atsOnly ? `AND busy.queue_lane='ai_apply' AND busy.browser_policy->>'kind'='ats_preparation' AND ${preparationCapabilitySql("busy.browser_policy")}=ANY($4::text[])` : ""}
            AND (busy.browser_policy IS NULL OR
              (busy.browser_policy->>'kind'='ats_preparation' AND (${preparationCapabilitySql("busy.browser_policy")})=ANY(w.ats_preparation_origins)) OR
              (busy.browser_policy->>'kind' IS DISTINCT FROM 'ats_preparation' AND
                (busy.browser_policy->>'origin')=ANY(w.browser_submission_origins)))
            ${agentsOn ? `AND EXISTS (SELECT 1 FROM jobs busy_posting WHERE busy_posting.id=busy.job_id AND ${postingNotHeldSql("busy","busy_posting")})` : ""})))
      FOR NO KEY UPDATE OF w SKIP LOCKED
    ), reviewed AS MATERIALIZED (
      SELECT a.id,a.ae_reviewed_at,reviewer.user_id,coalesce(reviewer.user_id,w.registered_by) AS diagnostic_actor,h.reason AS previous_reason,
        h.created_at AS previous_created_at,
        j.company,c.status AS candidate_status,c.pipeline_stage,j.is_active AS posting_active,
        coalesce(nullif(btrim(j.apply_url),''),nullif(btrim(j.source_url),'')) AS posting_url,
        ${BROWSER_QUEUE_JOB_URL_SQL} IS NOT NULL${routeless} AS linkedin,site.policy,
        ${route.external ? "application_route.id IS NOT NULL AS routed," : ""}
        pcs.total AS pc_count,pcs.this_pc
        ${prioritizeLinkedInEasyApply ? `,CASE WHEN site.policy->>'kind'='linkedin_easy_apply'
          THEN (${easyApplyProjectionSql()} @> '{"platform":"linkedin","mode":"native"}'::jsonb) IS TRUE
          ELSE false END AS confirmed_linkedin_easy_apply` : ""}
      FROM worker w JOIN applications a ON a.candidate_id=ANY(w.advertised_candidate_ids) AND ${labProfileEnabled("w","a.candidate_id")} AND a.candidate_id=ANY($2::uuid[])
        ${atsOnly ? `AND ${labPreparationProfileFree("w","a.candidate_id")}` : ""}
      JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id
      ${route.join}
      LEFT JOIN browser_worker_queue_handoffs h ON h.application_id=a.id
      LEFT JOIN profiles reviewer ON reviewer.is_active AND reviewer.user_id=CASE WHEN h.reason='review_handoff_pending'
        THEN h.requested_by ELSE coalesce(a.ae_reviewed_by_user_id,a.reviewed_by_user_id,
          CASE WHEN h.reason<>'reviewer_unavailable' THEN h.requested_by END) END
      CROSS JOIN LATERAL (
        SELECT count(*) AS total,bool_or(pc.id=w.id) AS this_pc FROM browser_worker_queue_workers pc
        WHERE pc.revoked_at IS NULL AND a.candidate_id=ANY(pc.advertised_candidate_ids) AND ${labProfileEnabled("pc","a.candidate_id")}
          AND (site.policy->>'kind' IS DISTINCT FROM 'ats_preparation' OR pc.last_seen_at>now()-interval '5 minutes')
          ${route.external ? `AND (application_route.id IS NULL OR
            (pc.application_route_support IS TRUE AND pc.last_seen_at>now()-interval '5 minutes'))` : ""}
          AND ((site.policy->>'kind'='ats_preparation' AND ${preparationCapabilitySql("site.policy")}=ANY(pc.ats_preparation_origins)) OR
            (site.policy->>'kind' IS DISTINCT FROM 'ats_preparation' AND site.policy->>'origin'=ANY(pc.browser_submission_origins)))
      ) pcs
      WHERE ${enrollment} AND coalesce(a.application_stage,a.ae_stage)='ready_for_application'
        AND ${rosterLabSql("w","a.candidate_id")}
        ${atsOnly ? `AND site.policy->>'kind'='ats_preparation' AND ${preparationCapabilitySql("site.policy")}=ANY($4::text[])` : ""}
        AND NOT EXISTS (SELECT FROM browser_worker_queue_routing_events m WHERE m.application_id=a.id AND m.reason='manual_takeover')
        AND NOT ${museStuckHeldSql("a")}
        AND a.status IN ('ready_for_application','assigned','in_progress','stacked') AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
        AND coalesce(a.source_type,'')<>'custom_interview'
        AND (a.review_status='approved' OR (a.review_status='not_required' AND a.ae_reviewed_at IS NOT NULL))
        AND (h.application_id IS NULL OR h.reason='review_handoff_pending' OR ${recoverableHandoff})
        AND ${holds}
        AND (NOT (${rosterCandidateSql("a.candidate_id")}) OR NOT ${recheckDuplicateSql("a.candidate_id","a.id","a.job_id")})
        AND NOT EXISTS (SELECT FROM browser_worker_queue_routing_events held WHERE held.application_id=a.id
          AND held.reason='approved_pdf_restored_hold')
        AND NOT EXISTS (SELECT 1 FROM browser_worker_submission_attempts s WHERE s.application_id=a.id)
        AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_jobs q WHERE q.application_id=a.id AND
          (q.status IN ('queued','leased','parked','submission_unknown') OR (q.queue_lane='ai_apply' AND
            NOT (q.status='failed' AND q.attempt=0 AND q.started_at IS NULL AND
              coalesce(q.result->>'reason','')='worker_pickup_timed_out'))))
    ), assessed AS MATERIALIZED (
      SELECT r.*,CASE
        WHEN r.user_id IS NULL THEN 'reviewer_unavailable'
        WHEN r.candidate_status IS DISTINCT FROM 'active' THEN 'candidate_inactive'
        WHEN r.pipeline_stage IS DISTINCT FROM 'applying' THEN 'candidate_not_applying'
        WHEN r.posting_active IS DISTINCT FROM true THEN 'posting_closed'
        WHEN r.posting_url IS NULL THEN 'posting_url_missing'
        ${linkedinEnabled ? "" : "WHEN r.linkedin AND r.policy IS NULL THEN 'linkedin_browser_submission_unavailable'"}
        ${route.external ? "WHEN r.routed AND r.policy IS NULL THEN 'application_route_platform_not_qualified'" : ""}
        WHEN r.policy IS NULL THEN 'unsupported_platform'
        WHEN r.company IS NULL OR octet_length(btrim(r.company)) NOT BETWEEN 1 AND 160 OR r.company ~ '[[:cntrl:]]'
          THEN 'posting_company_unverified'
        WHEN NOT EXISTS (SELECT 1 FROM applications a ${snapshot.sourceJoins} WHERE a.id=r.id AND v.status='approved')
          THEN 'approved_pdf_unavailable'
        WHEN r.pc_count=0 THEN CASE WHEN r.linkedin THEN 'linkedin_submit_worker_unavailable' ELSE 'employer_worker_unavailable' END
        WHEN r.pc_count>1 THEN 'multiple_candidate_workers'
      END AS blocker FROM reviewed r
    ), changed_blockers AS MATERIALIZED (
      SELECT id,diagnostic_actor,blocker FROM assessed
      WHERE blocker IS NOT NULL AND previous_reason IS DISTINCT FROM blocker
      ORDER BY ae_reviewed_at NULLS LAST,id LIMIT 32
    ), locked_blockers AS MATERIALIZED (
      SELECT b.* FROM changed_blockers b JOIN applications a ON a.id=b.id FOR UPDATE OF a SKIP LOCKED
    ), reported AS (
      INSERT INTO browser_worker_queue_handoffs AS h(application_id,requested_by,reason)
      SELECT id,diagnostic_actor,blocker FROM locked_blockers
      ON CONFLICT(application_id) DO UPDATE SET reason=EXCLUDED.reason,requested_by=EXCLUDED.requested_by,created_at=clock_timestamp()
        WHERE h.reason IS DISTINCT FROM EXCLUDED.reason AND (h.reason='review_handoff_pending' OR h.reason IN ${recoverable})
      RETURNING application_id,requested_by,reason,created_at
    ), history AS (
      INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason)
      SELECT application_id,requested_by,'backlog:'||application_id::text||':'||extract(epoch FROM created_at)::text,reason FROM reported
      ON CONFLICT DO NOTHING
    ), picked AS MATERIALIZED (
      SELECT id,user_id,previous_reason,previous_created_at,previous_reason='review_handoff_pending' AS pending FROM assessed
      WHERE blocker IS NULL AND this_pc IS TRUE
      ORDER BY ${prioritizeLinkedInEasyApply ? "confirmed_linkedin_easy_apply DESC," : ""}
        (previous_reason IS NOT DISTINCT FROM 'review_handoff_pending') DESC,ae_reviewed_at NULLS LAST,id LIMIT 1
    ), locked AS MATERIALIZED (
      SELECT picked.* FROM picked JOIN applications a ON a.id=picked.id FOR UPDATE OF a SKIP LOCKED
    ), created AS (
      INSERT INTO browser_worker_queue_handoffs AS h(application_id,requested_by)
      SELECT id,user_id FROM locked WHERE pending IS DISTINCT FROM true
      ON CONFLICT(application_id) DO UPDATE SET reason='review_handoff_pending',requested_by=EXCLUDED.requested_by,created_at=clock_timestamp()
        WHERE h.reason IN ${recoverable} OR (h.reason IN ('unsupported_platform','application_route_platform_not_qualified')
          AND h.created_at=(SELECT previous_created_at FROM locked WHERE id=h.application_id)
          AND h.reason=(SELECT previous_reason FROM assessed WHERE id=h.application_id))
      RETURNING application_id
    ) SELECT (SELECT application_id FROM created UNION ALL SELECT id FROM locked WHERE pending IS TRUE LIMIT 1) AS application_id,
      ARRAY(SELECT application_id FROM reported) AS reported_ids`,
    [workerHash(request),candidateIds,JSON.stringify(configuredBrowserRoutePolicies()),...(atsOnly ? [atsOrigins] : [])]);
  if (discovered?.reported_ids?.length) await deliverAiApplyStaffNotices({applications:discovered.reported_ids});
  if (!discovered?.application_id) return false;
  // Recheck the staff decision, current policy, candidate, PDF and PC under the canonical ticket lock.
  await dispatchReviewedAiTicket(discovered.application_id, atsOnly ? atsOrigins : undefined);
  return true;
}
