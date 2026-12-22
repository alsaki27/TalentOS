import { queryOne } from "@/server/db/neon";
import { aiApplyDetails, aiCurrentRunReasonSql, currentReviewTabSql } from "./aiApplyQueueProjection";

// The existing queue owns eligibility and receipt precedence. This projection
// adds no permission to claim, reset, upload, release or submit a ticket.
export async function handoffViewAvailable() {
  if(process.env.AI_APPLY_HANDOFF_VIEW_V1!=="true")return false;
  try {
    return (await queryOne<{ready:boolean}>(`SELECT
      to_regclass('ai_apply_manual_packets') IS NOT NULL AND
      to_regclass('ai_apply_visual_rounds') IS NOT NULL AND
      to_regclass('portal_discovery_case_occurrences') IS NOT NULL AND
      to_regclass('portal_discovery_cases') IS NOT NULL AND
      to_regprocedure('ai_visual_uncertain(uuid)') IS NOT NULL AS ready`))?.ready===true;
  } catch {return false;}
}

const sameRun=`ai_issue.application_id IS NULL AND ai_job.application_id=a.id AND
  ai_job.candidate_id=a.candidate_id AND ai_job.job_id=a.job_id`;
const reason=`COALESCE(ai_issue.reason,(${aiCurrentRunReasonSql}))`;
const stage=`CASE
  WHEN ai_state.status IN ('submitted','receipt_sync_pending','submitting') THEN ai_state.status
  WHEN ai_state.status='submission_unknown' THEN 'proof_pending'
  WHEN a.applied_at IS NOT NULL OR a.ae_applied_at IS NOT NULL OR coalesce(a.application_stage,a.ae_stage)='applied' THEN 'applied'
  WHEN packet.state IS NOT NULL THEN packet.state
  WHEN ai_issue.reason='manual_takeover' OR ai_state.status='manual_takeover' THEN 'manual'
  WHEN ai_state.status IN ('pilot_paused','scheduled') THEN ai_state.status
  WHEN ai_state.status='leased' AND vr.completed_at IS NULL AND vr.conflict_at IS NULL AND vr.expires_at>now()
    THEN 'recovering'
  WHEN ai_visual_uncertain(a.id) THEN 'reconcile'
  WHEN ${sameRun} AND ai_job.status='prepared'
    AND ai_job.result @> '{"status":"prepared","reason":"final_review_ready","manualReview":true}'::jsonb
    THEN CASE WHEN ${currentReviewTabSql} THEN 'review_ready' ELSE 'staff_review' END
  WHEN ${sameRun} AND ai_job.status IN ('leased','prepared') AND ai_job.lease_expires_at<=now() THEN 'expired'
  WHEN ai_state.status='leased' THEN 'preparing'
  WHEN ai_state.status='queued' OR ai_issue.reason='review_handoff_pending' THEN 'queued'
  WHEN ai_state.status='checking_answers' THEN 'checking_answers'
  WHEN meta.reason IN ('missing_required_answers','missing_verified_contact','approved_answers_changed')
    OR meta.questions>0 THEN 'waiting_facts'
  WHEN meta.reason IN ('captcha_required','employer_sign_in_required','employer_consent_required',
    'account_verification_required','phone_verification_required','verification_required','mfa_required',
    'human_verification_required','employer_site_verification_required','email_verification_required',
    'account_creation_required','password_reset_required','captcha_or_mfa_requires_human','account_terms_approval_required',
    'employer_account_sign_in_required','employer_account_verification_required','linkedin_sign_in_required')
    OR (ai_issue.application_id IS NULL AND ai_job.status='parked') THEN 'human_challenge'
  WHEN portal.id IS NOT NULL OR meta.reason IN ('application_route_identity_review','portal_permission_required',
    'unsupported_platform','portal_discovery_needed','portal_playbook_behavior_unsupported','application_route_unverified') THEN 'portal_review'
  ELSE 'staff_review' END`;

// Limit every join to one row. A case occurrence belongs to a ticket. A round
// belongs to a specific worker attempt and cannot follow it to another run.
const context=`FROM (SELECT 1) seed
  LEFT JOIN ai_apply_manual_packets packet ON packet.application_id=a.id AND packet.state<>'released'
    AND packet.candidate_id=a.candidate_id AND packet.job_id=a.job_id
  LEFT JOIN LATERAL (
    SELECT d.id,d.owner_label FROM portal_discovery_case_occurrences x
    JOIN portal_discovery_cases d ON d.id=x.case_id
    WHERE x.application_id=a.id AND d.status IN ('open','assigned')
      AND (x.queue_job_id=ai_job.id OR (x.queue_job_id IS NULL AND (ai_job.id IS NULL OR x.observed_at>=ai_job.created_at)))
    ORDER BY x.observed_at DESC,d.id DESC LIMIT 1
  ) portal ON true
  LEFT JOIN LATERAL (
    SELECT r.round,r.outcome,r.completed_at,r.expires_at,r.conflict_at
    FROM ai_apply_visual_rounds r WHERE ${sameRun} AND r.request_id=ai_job.id AND r.attempt=ai_job.attempt
    ORDER BY r.round DESC LIMIT 1
  ) vr ON true
  CROSS JOIN LATERAL (SELECT ${reason} AS reason,CASE WHEN ${sameRun} AND
      jsonb_typeof(ai_job.result->'missingQuestions')='array' THEN jsonb_array_length(ai_job.result->'missingQuestions')
      ELSE 0 END AS questions) meta`;

export const handoffStageSql=`(SELECT ${stage} ${context})`;
const summary=(canOpenCase:boolean)=>`(SELECT jsonb_build_object(
    'stage',h.stage,'owner',NULLIF(owner.display_name,''),'caseId',portal.id,'canOpenCase',${canOpenCase?'portal.id IS NOT NULL':'FALSE'},
    'caseOwner',portal.owner_label,'packetHeld',packet.state IS NOT NULL,
    'reviewUntil',CASE WHEN h.stage='review_ready' THEN (to_jsonb(ai_pc)->'lab_controls'->'reviewPresence'->>'checkedAt')::timestamptz+interval '90 seconds' END,
    'profileCode',CASE WHEN ${sameRun} AND h.stage IN ('preparing','recovering','review_ready','human_challenge')
      THEN (SELECT right(bound.profile_version,8) FROM browser_worker_queue_jobs bound
        WHERE bound.id=ai_job.id AND bound.profile_version ~ '^(owned|existing)-chrome-[0-9]{8}t[0-9]{9}z-[a-f0-9]{8}$') END,
    'round',CASE WHEN h.stage IN ('preparing','recovering','review_ready','reconcile','staff_review','portal_review') THEN vr.round END,
    'outcome',CASE WHEN h.stage IN ('preparing','recovering','review_ready','reconcile','staff_review','portal_review') THEN vr.outcome END,
    'questions',CASE WHEN h.stage='waiting_facts' THEN meta.questions ELSE 0 END,
    'reviewFields',CASE WHEN h.stage='review_ready' AND jsonb_typeof(ai_job.result->'reviewSnapshot')='array'
      THEN jsonb_array_length(ai_job.result->'reviewSnapshot') END,
    'reviewAt',CASE WHEN h.stage='review_ready' THEN ai_job.completed_at END)
  ${context}
  CROSS JOIN LATERAL (SELECT ${stage} AS stage) h
  LEFT JOIN profiles owner ON owner.user_id=coalesce(packet.owner_id,
    CASE WHEN ai_issue.reason='manual_takeover' THEN ai_issue.requested_by END,a.assigned_to_user_id)
    AND owner.is_active)`;

export function currentActivitySql(enabled:boolean,current="true",canOpenCase=false){
  if(!enabled)return aiApplyDetails;
  return `((${aiApplyDetails}) || CASE WHEN (${current}) THEN jsonb_build_object('handoff',${summary(canOpenCase)}) ELSE '{}'::jsonb END)`;
}
