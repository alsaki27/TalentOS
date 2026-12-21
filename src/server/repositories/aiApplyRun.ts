import { queryOne } from "@/server/db/neon";
import type { LinkedAiApplyTicket } from "@/lib/aiApplyQueueDisplay";
import { APPLICATION_QUEUE_TICKET_SOURCE_SQL } from "./applicationsRepository";
import { aiApplyEnrollmentSql } from "../services/aiApplyEnrollment";
import { currentActivitySql, handoffViewAvailable } from "./aiApplyHandoffView";
import { jobApplicationRouteProjectionSql, jobApplicationRoutesEnabled } from "@/server/services/jobApplicationRouteProjection";
import { aiApplyDetailsJoins, aiApplyStateJoins, aiHandoffEventId, aiRunStatusSql } from "./aiApplyQueueProjection";
import { aiApplyJobSourceSql } from "./aiApplyQueueFiltersSql";
import { answerChecksEnabled } from "../services/aiApplyAgents/answerHandoff";

// A notification can outlive its run. Look up that immutable worker request or
// routing event first, then determine whether the ticket is still at that event.
export async function getAiApplyRun(runId: string, canOpenCase=false) {
  const checkAnswers = await answerChecksEnabled();
  const handoff=await handoffViewAvailable();
  const current=`CASE WHEN matched.worker_run IS NOT NULL THEN latest.worker_run=matched.worker_run AND latest.status<>'routing_blocked'
          AND latest.handoff_reason IS DISTINCT FROM 'staff_reset_waiting_worker'
        ELSE (latest.status='routing_blocked' OR latest.handoff_reason='staff_reset_waiting_worker')
          AND latest.routing_event=matched.routing_event END IS TRUE`;
  return queryOne<LinkedAiApplyTicket>(`
    WITH matched AS (
      SELECT application_id, id AS worker_run, NULL::uuid AS routing_event FROM browser_worker_queue_jobs
        WHERE id=$1 AND queue_lane='ai_apply'
      UNION ALL
      SELECT application_id, NULL::uuid, id FROM browser_worker_queue_routing_events WHERE id=$1
    )
    SELECT a.id, a.app_number, coalesce(a.application_stage,a.ae_stage) AS effective_application_stage,
      a.applied_at, a.ae_applied_at, jsonb_build_object('id',c.id,'name',c.name) AS candidates,
      jsonb_build_object('id',j.id,'title',j.title,'company',j.company,'source_url',j.source_url,'apply_url',j.apply_url,
        'listing_platform_id',to_jsonb(j)->>'listing_platform_id','listing_platform_status',to_jsonb(j)->>'listing_platform_status',
        'listing_platform_source',to_jsonb(j)->>'listing_platform_source','application_platform_id',to_jsonb(j)->>'application_platform_id',
        'application_platform_status',to_jsonb(j)->>'application_platform_status','source',${aiApplyJobSourceSql}
        ${handoff && jobApplicationRoutesEnabled()?`, 'application_routes_enabled',true,'application_route',${jobApplicationRouteProjectionSql("j")}`:""}) AS jobs,
      ${currentActivitySql(handoff,current,canOpenCase)} AS ai_apply,
      CASE WHEN latest.status='routing_blocked' OR latest.handoff_reason='staff_reset_waiting_worker'
        THEN latest.routing_event ELSE latest.worker_run END AS "currentRunId",
      ${current} AS current
    FROM matched JOIN applications a ON a.id=matched.application_id
    JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id
    LEFT JOIN browser_worker_queue_jobs ai_job ON ai_job.id=matched.worker_run
    LEFT JOIN browser_worker_queue_routing_events ai_issue ON ai_issue.id=matched.routing_event
    LEFT JOIN browser_worker_queue_workers ai_pc ON ai_pc.id=ai_job.worker_id
    LEFT JOIN browser_worker_submission_attempts ai_attempt ON ai_attempt.request_id=ai_job.id
    ${aiApplyDetailsJoins}
    CROSS JOIN LATERAL (SELECT CASE WHEN ai_issue.reason='staff_reset_waiting_worker' AND NOT (${aiApplyEnrollmentSql("a")}) THEN 'pilot_paused'
      WHEN ai_issue.reason='staff_reset_waiting_worker' THEN 'queued'
      WHEN matched.routing_event IS NOT NULL THEN 'routing_blocked'
      ELSE ${aiRunStatusSql(checkAnswers)} END AS status) ai_state
    CROSS JOIN LATERAL (
      SELECT ai_state.status, ai_issue.reason AS handoff_reason, ai_job.id AS worker_run, (${aiHandoffEventId}) AS routing_event
      FROM applications a ${aiApplyStateJoins(checkAnswers)} WHERE a.id=matched.application_id
    ) latest
    WHERE ${APPLICATION_QUEUE_TICKET_SOURCE_SQL}
      AND (matched.worker_run IS NULL OR (ai_job.candidate_id=c.id AND ai_job.job_id=j.id))
  `, [runId]);
}
