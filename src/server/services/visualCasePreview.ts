import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { SUBMISSION_UUID } from "@/lib/submissionRecords";
import { query } from "@/server/db/neon";
import { aiApplyManualTakeoverSql } from "../repositories/aiApplyQueueProjection";
import { aiApplyEnrollmentSql } from "./aiApplyEnrollment";
import { answerEvidenceSql, scopedQuestionsEnabled } from "./aiApplyRecoveryEvidence";
import { isAiApplyPaused, refreshAutomationSnapshot } from "./automationControls";
import { configuredAtsPreparationPolicies, currentBrowserPolicySql, preparationCapabilitySql } from "./browserWorkerEmployerPolicy";
import { aiLeaseCapacitySql, browserQueueBoundSql, browserQueueSnapshotSql, BrowserWorkerQueueError,
  pcCompletingAiSubmissionSql } from "./browserWorkerQueueService";
import { labProfileEnabled } from "./labControlSql";
import { glassdoorEvidenceSql, portalPermission } from "./portalPermission";
import { isPinnedPortalPlaybookApproved } from "./portalProfileResolver";

const pageSize=10;
const unavailable=()=>new BrowserWorkerQueueError(404,"Portal retry preview unavailable.");
export const casePreviewEnabled=()=>isAiApplyQueueEnabled() && scopedQuestionsEnabled() &&
  process.env.AI_APPLY_VISUAL_CASES_V1==="true" && process.env.AI_APPLY_PORTAL_PLAYBOOKS_ENABLED==="true";

type Selection={caseId:string;actor:string;applicationId?:string;after?:string};
type Row={applicationId:string;runId:string;workerId:string;profileId:string;profileKey:string;bookId:string;version:number|null;
  jobUrl:string;portal:string;accessId:string;revision:string;createdAt:string;reason:string|null};

// Used again under lock on release. Caller values are always bound parameters.
// The original immutable AI run identifies the exact PC, profile, document,
// route and application. A new version may change only its reviewed behavior.
export function visualCandidateSql(params:unknown[], selection:Selection){
  const bind=(v:unknown)=>"$"+params.push(v);
  const id=bind(selection.caseId),actor=bind(selection.actor),sites=bind(JSON.stringify(configuredAtsPreparationPolicies()));
  const filter=selection.applicationId ? `AND o.application_id=${bind(selection.applicationId)}::uuid` :
    selection.after ? `AND o.application_id>${bind(selection.after)}::uuid` : "";
  return `SELECT a.id AS "applicationId", q.id AS "runId", q.worker_id AS "workerId",
      to_jsonb(q.created_at)#>>'{}' AS "createdAt",q.portal_access_id AS "accessId",
      q.job_url AS "jobUrl",q.browser_policy->>'portal' AS portal,q.profile_version,
      t.id AS "profileId", t.profile_key AS "profileKey", b.id AS "bookId", d.linked_playbook_version AS version,
      facts.digest AS answer_pin,
      encode(sha256(convert_to(jsonb_build_array(d.id,d.updated_at,d.linked_playbook_version,o.observed_at,
        ${actor}::uuid,a.id,a.assigned_to_user_id,a.review_status,a.ae_reviewed_at,q.id,q.profile_version,q.result_hash,
        q.portal_access_id,q.application_route_id,q.application_route_version,q.resume_revision,q.export_id,
        q.worker_id,b.id,b.step_form_fingerprints,b.behaviors,b.approved_at,facts.digest)::text,'UTF8')),'hex') AS revision,
      CASE
        WHEN a.applied_at IS NOT NULL OR a.ae_applied_at IS NOT NULL OR coalesce(a.application_stage,a.ae_stage)='applied'
          OR EXISTS(SELECT FROM browser_worker_submission_attempts s WHERE s.application_id=a.id)
          OR EXISTS(SELECT FROM browser_worker_queue_jobs s WHERE s.application_id=a.id
            AND s.status IN ('submission_unknown','submitted')) THEN 'submission_hold'
        WHEN ai_visual_uncertain(a.id) THEN 'uncertain'
        WHEN ai_apply_packet_held(a.id) OR ${aiApplyManualTakeoverSql("a")} OR EXISTS(
          SELECT FROM browser_worker_queue_handoffs h WHERE h.application_id=a.id AND h.reason='manual_takeover') THEN 'manual_hold'
        WHEN EXISTS(SELECT FROM browser_worker_queue_jobs s WHERE s.application_id=a.id
          AND (s.status IN ('queued','parked') OR (s.status IN ('leased','prepared') AND s.lease_expires_at>now()))) THEN 'active'
        WHEN q.id IS NULL OR q.status IN ('leased','prepared') OR q.result->>'reason' IN
          ('worker_lease_expired','worker_lease_exhausted','worker_pickup_timed_out') THEN 'expired'
        WHEN q.status NOT IN ('needs_human','failed') OR q.completed_at IS NULL
          OR coalesce(q.result->>'reason','') NOT IN ('unsupported_portal_step','ats_form_unverified',
            'step_controls_changed','portal_form_fingerprint_changed','portal_control_fingerprint_changed',
            'portal_playbook_behavior_unsupported','unsupported_advance_control') THEN 'human_decision'
        WHEN NOT EXISTS(SELECT FROM ai_apply_visual_rounds v JOIN portal_discovery_case_events e
            ON e.case_id=d.id AND e.event_type='visual_stop' AND e.details->>'roundId'=v.id::text
            WHERE v.request_id=q.id AND v.attempt=q.attempt AND v.outcome='no_progress' AND v.conflict_at IS NULL)
          OR EXISTS(SELECT FROM browser_worker_queue_handoffs h WHERE h.application_id=a.id)
          OR EXISTS(SELECT FROM browser_worker_queue_jobs s WHERE s.application_id=a.id
            AND (s.created_at,s.id)>(q.created_at,q.id)) THEN 'run_changed'
        WHEN d.status NOT IN ('assigned','open') OR (d.assigned_to IS NOT NULL AND d.assigned_to<>${actor}::uuid)
          THEN 'case_unavailable'
        WHEN (t.status='approved' AND t.profile_key=q.portal_profile_key AND t.id=q.portal_profile_id
          AND t.origin=d.origin AND t.route_prefix=d.route_prefix AND t.active_playbook_version=b.version
          AND b.version>q.portal_playbook_version AND b.status='approved' AND b.account_policy='human_only'
          AND b.created_by<>b.approved_by AND b.approved_at IS NOT NULL
          AND b.behaviors=ARRAY[(q.browser_policy->>'portal')||'_apply_v1']
          AND cap.status='approved' AND cap.source='synthetic_sandbox' AND cap.origin=t.origin AND cap.route_prefix=t.route_prefix
          AND cap.reviewed_by<>cap.submitted_by AND cap.step_form_fingerprints=b.step_form_fingerprints) IS NOT TRUE
          THEN 'version_unavailable'
        WHEN (r.id=q.application_route_id AND r.route_version=q.application_route_version
          AND r.job_id=a.job_id AND r.destination_status='verified' AND r.destination_url=q.job_url
          AND r.posting_key=q.application_route_posting_key AND r.route_kind IN ('external','direct_site')
          AND ${glassdoorEvidenceSql("r")}) IS NOT TRUE THEN 'route_changed'
        WHEN (g.application_id=a.id AND g.candidate_id=a.candidate_id AND g.job_id=a.job_id
          AND g.destination=q.job_url AND g.route_id=r.id AND g.route_version=r.route_version
          AND g.source_authorized AND g.candidate_authorized AND g.revoked_at IS NULL
          AND g.expires_at>clock_timestamp() AND g.approved_at<=now() AND 'request'=ANY(g.operations)
          AND 'claim'=ANY(g.operations) AND g.adapter IN ('greenhouse','workday')
          AND g.adapter=q.browser_policy->>'portal' AND q.browser_policy->>'kind'='ats_preparation'
          AND EXISTS(SELECT FROM profiles reviewer WHERE reviewer.user_id=g.approved_by AND reviewer.is_active)) IS NOT TRUE
          THEN 'permission_expired'
        WHEN (${aiApplyEnrollmentSql("a")}) IS NOT TRUE OR a.source_type='custom_interview'
          OR (a.review_status='not_required' AND a.ae_reviewed_at IS NULL)
          OR NOT EXISTS(SELECT FROM profiles reviewer WHERE reviewer.user_id=coalesce(a.ae_reviewed_by_user_id,a.reviewed_by_user_id) AND reviewer.is_active)
          OR ai_apply_route_issue(a.id,q.id) IS NOT NULL THEN 'not_ready'
        WHEN NOT EXISTS(SELECT FROM applications a ${browserQueueSnapshotSql.sourceJoins}
           WHERE a.id=q.application_id AND ${browserQueueBoundSql()} AND ${currentBrowserPolicySql(sites)}
           AND ((x.storage_provider='sharepoint' AND nullif(btrim(x.storage_url),'') IS NOT NULL)
             OR nullif(btrim(x.file_path),'') IS NOT NULL)) THEN 'evidence_changed'
        WHEN EXISTS(SELECT FROM portal_discovery_case_events e WHERE e.case_id=d.id AND e.event_type='retry_requested'
          AND e.details ? 'releaseKey' AND e.created_at>clock_timestamp()-interval '1 minute') THEN 'rate_limited'
        WHEN (w.revoked_at IS NULL AND w.application_route_support AND w.portal_playbook_support
          AND q.profile_version IS NOT NULL AND w.last_seen_at>now()-interval '5 minutes'
          AND w.max_ai_apply_concurrent_jobs=1 AND (w.next_claim_at IS NULL OR w.next_claim_at<=now())
          AND q.candidate_id=ANY(w.advertised_candidate_ids) AND ${labProfileEnabled("w","a.candidate_id")}
          AND ${preparationCapabilitySql("q.browser_policy")}=ANY(w.ats_preparation_origins)
          AND ${aiLeaseCapacitySql("a.candidate_id")} AND NOT ${pcCompletingAiSubmissionSql}
          AND NOT EXISTS(SELECT FROM browser_worker_queue_jobs s WHERE s.worker_id=w.id AND
            (s.status IN ('parked','queued') OR (s.status='prepared' AND s.lease_expires_at>now())))) IS NOT TRUE
          THEN 'worker_unavailable'
      END AS reason
    FROM portal_discovery_cases d JOIN portal_discovery_case_occurrences o ON o.case_id=d.id
    JOIN applications a ON a.id=o.application_id
    LEFT JOIN browser_worker_queue_jobs q ON q.id=o.queue_job_id AND q.application_id=a.id AND q.queue_lane='ai_apply'
    LEFT JOIN portal_profiles t ON t.id=d.profile_id
    LEFT JOIN portal_playbook_versions b ON b.profile_id=d.profile_id AND b.version=d.linked_playbook_version
    LEFT JOIN portal_step_fingerprint_captures cap ON cap.id=b.capture_id
    LEFT JOIN job_application_routes r ON r.id=q.application_route_id
    LEFT JOIN ai_apply_portal_grants g ON g.id=q.portal_access_id
    LEFT JOIN browser_worker_queue_workers w ON w.id=q.worker_id
    CROSS JOIN LATERAL (SELECT ${answerEvidenceSql("a.candidate_id")} AS digest) facts
    WHERE d.id=${id}::uuid AND d.evidence->>'reasonCode'='visual_technical_stop' ${filter}
      AND EXISTS(SELECT FROM profiles staff WHERE staff.user_id=${actor}::uuid AND staff.role IN ('admin','manager') AND staff.is_active)
    ORDER BY o.application_id LIMIT ${selection.applicationId?1:pageSize+1}`;
}

export async function visualCandidates(selection:Selection){
  if(!casePreviewEnabled() || ![selection.caseId,selection.actor,...(selection.applicationId?[selection.applicationId]:[]),
    ...(selection.after?[selection.after]:[])].every(v=>SUBMISSION_UUID.test(v)))throw unavailable();
  await refreshAutomationSnapshot();
  const values:unknown[]=[];
  const rows=await query<Row>(visualCandidateSql(values,selection),values);
  if(!rows.length && !selection.after)throw unavailable();
  const paused=await isAiApplyPaused();
  for(const row of rows.slice(0,pageSize)){
    if(row.reason)continue;
    if(paused){row.reason="paused";continue;}
    if((await portalPermission(row.applicationId,"request"))?.id!==row.accessId){row.reason="permission_expired";continue;}
    if(!await isPinnedPortalPlaybookApproved({profileId:row.profileId,profileKey:row.profileKey,
      playbookId:row.bookId,playbookVersion:row.version!,jobUrl:row.jobUrl,preparationPortal:row.portal})){
      row.reason="version_unavailable";
    }
  }
  return {rows:rows.slice(0,pageSize),more:rows.length>pageSize};
}

// The staff response intentionally omits worker IDs, profile versions, raw
// evidence and applicant details. A preview revision is not authorization.
export async function previewVisualCase(caseId:string,actor:string,after?:string){
  const {rows,more}=await visualCandidates({caseId,actor,after});
  const items=rows.map(({applicationId,reason,version,revision})=>({
    applicationId,reason,version,revision:reason?null:revision,
  }));
  return {items,next:more ? items[items.length-1].applicationId : null};
}
