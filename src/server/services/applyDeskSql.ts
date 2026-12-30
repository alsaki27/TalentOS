import { currentReviewTabSql, aiApplyManualTakeoverSql, unconfirmedSubmissionSql } from "@/server/repositories/aiApplyQueueProjection";
import { museStuckHeldSql, museStuckSql } from "@/server/repositories/museStuckSql";
import { aiApplyEnrollmentSql } from "./aiApplyEnrollment";
import { browserPolicySiteJoin, configuredAtsPreparationPolicies, preparationCapabilitySql } from "./browserWorkerEmployerPolicy";
import { applicationRouteUrlSql, jobApplicationRouteJoinSql, jobApplicationRoutesEnabled, verifiedExternalRoutesOnly } from "./jobApplicationRouteProjection";
import { enabledLabCount, labPreparationProfileFree, labPreparationSlot, labProfileEnabled } from "./labControlSql";
import { sameOpeningSql } from "./ticketGate";
import { glassdoorEvidenceSql } from "./portalPermission";
import type { browserQueueSnapshotSql } from "./browserWorkerQueueService";

// One projection for the inbox, the dashboard and the final write under lock.
// Never accept client-supplied evidence, owner, ATS origin or URL for dispatch.
export function deskPolicies() {
  // Restrict this lane to the worker's implemented native form adapters.
  return configuredAtsPreparationPolicies().filter(p => ["greenhouse","lever","ashby","workday"].includes(p.portal));
}

export function deskRowsSql(snapshot: typeof browserQueueSnapshotSql, actor: string, policies: string,
  filter: string, page = false) {
  const routes = jobApplicationRoutesEnabled();
  const external = verifiedExternalRoutesOnly();
  const destination = routes ? applicationRouteUrlSql("j","application_route") : undefined;
  const direct = "COALESCE(NULLIF(BTRIM(j.apply_url),''), NULLIF(BTRIM(j.source_url),''))";
  const posting = external ? `CASE WHEN application_route.id IS NULL THEN ${direct} ELSE ${destination} END` : destination ?? direct;
  const ready = "COALESCE(a.application_stage,a.ae_stage)";
  const verified = routes ? `CASE WHEN application_route.destination_status='verified'
    AND application_route.route_kind IN ('external','direct_site')
    AND application_route.source_url=COALESCE(NULLIF(BTRIM(j.source_url),''),NULLIF(BTRIM(j.apply_url),''))
    AND (application_route.evidence_source,application_route.observation_method) IN
      (('staff_review','staff_review'),('background_verifier','verified_final_main_frame_url'))
    AND ${glassdoorEvidenceSql("application_route")}
    AND NOT EXISTS (SELECT FROM job_application_route_cases rc
      WHERE rc.route_id=application_route.id AND rc.status IN ('open','assigned'))
    AND ai_apply_route_issue(a.id) IS NULL THEN application_route.destination_url END` : "NULL::text";
  // Bound the expensive per-ticket evidence reads to the authorized page.
  return `WITH visible AS MATERIALIZED (
    SELECT a.id,reviewer.user_id AS viewer FROM applications a
    JOIN profiles reviewer ON reviewer.user_id=${actor}::uuid AND reviewer.is_active
      AND reviewer.role IN ('admin','manager','application_engineer')
      AND ((reviewer.role IN ('admin','manager') AND COALESCE(reviewer.role_variant,'') NOT IN
        ('application_engineer_reviewer','application_engineer_grunter')) OR reviewer.user_id=a.assigned_to_user_id)
    JOIN candidates c ON c.id=a.candidate_id AND c.status='active' AND c.pipeline_stage='applying'
    JOIN jobs j ON j.id=a.job_id
    WHERE ${filter} AND a.source_type IS DISTINCT FROM 'custom_interview'
      AND ${ready} IN ('ready_for_application','grunter_apply','applied')
    ORDER BY a.id LIMIT ${page ? "$4" : "1"}
  ), scoped AS MATERIALIZED (
    SELECT a.id, a.candidate_id, a.job_id, a.assigned_to_user_id, a.app_number, a.review_status, a.ae_reviewed_at,
      ${ready} AS stage, a.applied_at, a.ae_applied_at, a.status, a.application_stage_changed_at,
      j.title, j.company, j.location, j.is_active AS job_open, site.policy, visible.viewer,
      COALESCE(a.assigned_to_user_id,ai_job.requested_by,h.requested_by,a.ae_reviewed_by_user_id,a.reviewed_by_user_id) AS staff_id,
      c.name AS candidate_name, a.ae_reviewed_by_user_id, a.reviewed_by_user_id,
      EXISTS (SELECT FROM profiles p WHERE p.is_active AND p.user_id=COALESCE(
        a.ae_reviewed_by_user_id,a.reviewed_by_user_id,h.requested_by)) AS reviewer_active,
      encode(sha256(convert_to(jsonb_build_array(c.account_email,c.email)::text,'UTF8')),'hex') AS login_revision,
      ${routes ? "application_route.route_version" : "NULL::bigint"} AS route_version,
      ${routes ? "application_route.id" : "NULL::uuid"} AS route_id,
      ${routes ? "application_route.observed_at" : "NULL::timestamptz"} AS route_observed_at,
      ${verified} AS verified_url,
      ${direct} AS original_url, pdf.export_id, pdf.content_sha256, pdf.revision,
      ai_job.id AS run_id, ai_job.worker_id, ai_job.completed_at, ai_job.status AS run_status,
      ai_job.result->>'reason' AS run_reason, ai_job.job_url AS prior_url, ai_job.export_id AS prior_export,
      ai_job.browser_policy->>'kind' AS prior_kind,
      ai_job.portal_access_id, (to_jsonb(ai_job)->>'portal_playbook_required')::boolean AS playbook_required,
      COALESCE(ai_job.pickup_after,ai_job.created_at)<=now()-interval '15 minutes' AS pickup_expired,
      ai_job.result @> '{"manualReview":true}'::jsonb AND ${currentReviewTabSql} AS review_live,
      ai_job.lease_expires_at > now() AS lease_live, attempt.status AS receipt,
      h.reason AS handoff, h.created_at AS handoff_at, recovery.state AS recovery_state,
      recovery.kind AS recovery_kind, recovery.id AS recovery_id,
      credential.id AS credential_id, credential.state AS credential_state, credential.confirmed_at,
      EXISTS (SELECT FROM employer_account_recovery_requests r WHERE r.candidate_id=a.candidate_id
        AND r.portal_origin=site.policy->>'origin' AND r.state IN
          ('requested','email_matched','secret_ready','secret_consumed')) AS recovering,
      (SELECT count(*)>=2 FROM employer_account_recovery_requests r
        WHERE r.candidate_id=a.candidate_id AND r.portal_origin=site.policy->>'origin'
          AND r.requested_at>=now()-interval '24 hours') AS recovery_limited,
      lab.id AS available_worker,
      ${enabledLabCount("a.candidate_id")} AS registered_pcs,
      ${museStuckSql("a")} AS returned,
      ${museStuckHeldSql("a")} AS pending_return,
      (${aiApplyEnrollmentSql("a")}) IS TRUE AS enrolled,
      (${unconfirmedSubmissionSql("a")} OR ai_visual_uncertain(a.id)) AS uncertain,
      (ai_apply_packet_held(a.id) OR ${aiApplyManualTakeoverSql("a")} OR
         EXISTS (SELECT 1 FROM muse_claims k WHERE k.application_id=a.id)) AS held,
      EXISTS (SELECT 1 FROM applications o JOIN jobs oj ON oj.id=o.job_id
        WHERE o.id<>a.id AND o.candidate_id=a.candidate_id
        AND (o.job_id=a.job_id OR ${sameOpeningSql("oj","j")} OR
          COALESCE(NULLIF(BTRIM(oj.apply_url),''),BTRIM(oj.source_url))=site.policy->>'jobUrl'
          ${routes ? "OR EXISTS (SELECT 1 FROM job_application_routes mirror WHERE mirror.job_id=o.job_id AND mirror.destination_status='verified' AND mirror.destination_url=site.policy->>'jobUrl')" : ""})
      ) AS duplicate,
      EXISTS (SELECT 1 FROM browser_worker_queue_jobs other WHERE other.application_id=a.id
        AND other.id IS DISTINCT FROM ai_job.id AND other.status IN ('leased','queued','parked','prepared','submission_unknown')) AS other_attempt
    FROM visible JOIN applications a ON a.id=visible.id
    JOIN candidates c ON c.id=a.candidate_id
    JOIN jobs j ON j.id=a.job_id
    ${external ? `LEFT JOIN job_application_routes application_route ON application_route.job_id=j.id
      AND application_route.posting_key=job_application_posting_key(COALESCE(NULLIF(BTRIM(j.source_url),''),NULLIF(BTRIM(j.apply_url),'')))`
      : jobApplicationRouteJoinSql()}
    ${browserPolicySiteJoin(policies, posting, false)}
    CROSS JOIN LATERAL (SELECT a.id) outer_ticket
    LEFT JOIN LATERAL (SELECT x.id AS export_id,x.content_sha256,${snapshot.resumeVersion} AS revision
      FROM applications a ${snapshot.sourceJoins} WHERE a.id=outer_ticket.id AND v.status='approved') pdf ON true
    LEFT JOIN browser_worker_queue_handoffs h ON h.application_id=a.id
    LEFT JOIN browser_worker_submission_attempts attempt ON attempt.application_id=a.id
    LEFT JOIN LATERAL (SELECT q.* FROM browser_worker_queue_jobs q WHERE q.application_id=a.id AND q.queue_lane='ai_apply'
      ORDER BY q.created_at DESC,q.id DESC LIMIT 1) ai_job ON true
    LEFT JOIN browser_worker_queue_workers ai_pc ON ai_pc.id=ai_job.worker_id
    LEFT JOIN LATERAL (SELECT r.id,r.kind,r.state FROM employer_account_recovery_requests r
      WHERE r.request_id=ai_job.id AND r.application_id=a.id AND r.candidate_id=a.candidate_id
        AND r.worker_id=ai_job.worker_id AND r.portal_origin=ai_job.browser_policy->>'origin'
      ORDER BY r.requested_at DESC,r.id DESC LIMIT 1) recovery ON true
    -- Use the version the leased worker would see, including pending versions that shadow old confirmations.
    LEFT JOIN LATERAL (SELECT v.id,v.state,
      CASE WHEN v.application_id=a.id AND v.state='confirmed' AND v.confirmed_at<=now()
        AND lower(v.login_email)=lower(coalesce(nullif(btrim(c.account_email),''),btrim(c.email)))
        THEN v.confirmed_at END AS confirmed_at
      FROM candidate_employer_credential_versions v
      WHERE v.candidate_id=a.candidate_id AND v.portal_origin=site.policy->>'origin'
        AND v.state IN ('pending','confirmed') AND v.source IN ('ae_signup','ae_reset','ae_login','worker_signup','worker_reset')
      ORDER BY (v.source IN ('ae_signup','ae_reset','ae_login')) DESC,(v.state='pending') DESC,v.created_at DESC,v.id DESC LIMIT 1) credential ON true
    LEFT JOIN LATERAL (SELECT w.id FROM browser_worker_queue_workers w WHERE w.revoked_at IS NULL
      AND a.candidate_id=ANY(w.advertised_candidate_ids) AND ${labProfileEnabled("w","a.candidate_id")}
      AND w.last_seen_at>now()-interval '5 minutes' AND (w.next_claim_at IS NULL OR w.next_claim_at<=now())
      AND ${preparationCapabilitySql("site.policy")}=ANY(w.ats_preparation_origins)
      AND ${labPreparationSlot("w")} AND ${labPreparationProfileFree("w","a.candidate_id")}
      AND (ai_job.id IS NULL OR w.id=ai_job.worker_id)
      ${routes ? "AND (application_route.id IS NULL OR w.application_route_support IS TRUE)" : ""}
      ORDER BY w.id LIMIT 1) lab ON true
  ), classified AS (
    SELECT scoped.*, CASE
      WHEN receipt='submitted' THEN 'confirmed'
      WHEN uncertain OR receipt IS NOT NULL OR other_attempt THEN 'reconcile'
      WHEN applied_at IS NOT NULL OR ae_applied_at IS NOT NULL OR stage='applied' OR status='applied' THEN 'reported'
      WHEN held OR status NOT IN ('ready_for_application','assigned','in_progress','stacked') THEN 'staff_hold'
      WHEN run_status='prepared' THEN CASE WHEN review_live AND run_reason='final_review_ready' THEN 'review' ELSE 'inspect_draft' END
      WHEN run_status='parked' THEN 'verify'
      WHEN run_status='leased' AND lease_live IS NOT TRUE THEN 'inspect_draft'
      WHEN run_status='queued' AND (pickup_expired OR NOT enrolled) THEN 'inspect_queue'
      WHEN run_status IN ('leased','queued') THEN 'working'
      WHEN assigned_to_user_id IS NOT NULL AND assigned_to_user_id<>viewer THEN 'assigned_elsewhere'
      WHEN pending_return OR stage='grunter_apply' THEN 'ae_return'
      WHEN handoff='staff_reset_waiting_worker' AND returned THEN
        CASE WHEN registered_pcs>1 THEN 'ambiguous_pc' WHEN registered_pcs=0 THEN 'no_pc' ELSE 'waiting_lab' END
      WHEN duplicate THEN 'duplicate'
      WHEN job_open IS NOT TRUE OR NOT reviewer_active OR
        (review_status='approved' OR (review_status='not_required' AND ae_reviewed_at IS NOT NULL)) IS NOT TRUE THEN 'review_required'
      WHEN NOT enrolled THEN 'outside_pilot'
      WHEN handoff IS NOT NULL AND handoff NOT IN ('application_route_unresolved','posting_url_missing','unsupported_platform','application_route_platform_not_qualified') THEN 'existing_handoff'
      WHEN handoff IS NOT NULL AND (verified_url IS NULL OR (route_observed_at>handoff_at) IS NOT TRUE) THEN 'research'
      WHEN handoff='unsupported_platform' THEN 'staff_hold'
      WHEN run_id IS NOT NULL AND run_reason IN ('missing_required_answers','missing_verified_contact') THEN 'answer'
      WHEN run_id IS NOT NULL AND run_reason IN ('employer_account_sign_in_required','stored_password_failed',
        'account_recovery_unavailable','recovery_rate_limited','password_reset_required') THEN 'account_review'
      WHEN run_id IS NOT NULL AND (run_reason NOT IN ('employer_sign_in_required','approved_pdf_unavailable')
         OR run_reason IS NULL OR run_status NOT IN ('needs_human','failed') OR prior_kind IS DISTINCT FROM 'ats_preparation'
         OR prior_url IS DISTINCT FROM policy->>'jobUrl' OR handoff IS NOT NULL) THEN 'verify'
      WHEN policy IS NULL OR (route_id IS NOT NULL AND verified_url IS DISTINCT FROM policy->>'jobUrl') THEN 'research'
      WHEN export_id IS NULL THEN 'resume'
      WHEN recovering THEN 'account'
      WHEN run_reason='employer_sign_in_required' AND (confirmed_at>completed_at) IS NOT TRUE
        THEN CASE WHEN recovery_state IN ('failed','expired') THEN 'verify' ELSE 'account' END
      WHEN run_reason='approved_pdf_unavailable' AND (export_id<>prior_export) IS NOT TRUE THEN 'resume'
      WHEN registered_pcs>1 THEN 'ambiguous_pc'
      WHEN registered_pcs=0 THEN 'no_pc'
      WHEN available_worker IS NULL THEN 'capacity'
      ELSE 'check_preparation' END AS decision
    FROM scoped
  ) SELECT classified.*,
    encode(sha256(convert_to(to_jsonb(classified)::text,'UTF8')),'hex') AS revision_key
    FROM classified`;
}
