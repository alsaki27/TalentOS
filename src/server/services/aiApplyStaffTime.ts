import { query, queryOne } from "@/server/db/neon";
import { type StaffInterval, validInterval } from "@/lib/aiApplyStaffTime";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";

export function timingEnabled() {
  return isAiApplyQueueEnabled() && process.env.AI_APPLY_STAFF_TIME_ENABLED === "true" &&
    process.env.NEXT_PUBLIC_AI_APPLY_STAFF_TIME === "true";
}

// Bind actor to the session, checkpoint and portal to a specific existing run.
// The client can supply only an interval and references. Never copy a free-text reason.
export async function recordStaffInterval(application: string, actor: string, role: string, input: StaffInterval) {
  if (!validInterval(input)) return false;
  const result = await queryOne<{saved: boolean}>(`
    WITH run AS (
      SELECT q.id, q.status, q.result->>'reason' AS reason, q.browser_policy->>'portal' AS portal,
        CASE WHEN q.status='submission_unknown' THEN 'proof'
             WHEN q.status='prepared' THEN 'review' ELSE 'preparation' END AS checkpoint
        FROM browser_worker_queue_jobs q
        WHERE q.application_id=$1 AND q.id=$2 AND q.queue_lane='ai_apply' AND q.created_at <= to_timestamp($7/1000.0)+interval '5 seconds'
      UNION ALL
      SELECT e.id, 'routing_blocked', e.reason, NULL, 'routing'
        FROM browser_worker_queue_routing_events e WHERE e.application_id=$1 AND e.id=$2
          AND e.created_at <= to_timestamp($7/1000.0)+interval '5 seconds'
    ), saved AS (
      INSERT INTO ai_apply_interventions(id,application_id,run_id,actor_id,actor_role,checkpoint,reason_family,
        portal,outcome,started_at,ended_at)
      SELECT $3,$1,id,$4,$5,checkpoint,
        CASE WHEN checkpoint<>'preparation' THEN checkpoint
          WHEN reason IN ('missing_required_answers','missing_verified_contact','verified_candidate_email_required') THEN 'answers'
          WHEN reason LIKE '%sign_in%' OR reason LIKE '%account%' OR reason LIKE '%captcha%' THEN 'account'
          WHEN reason LIKE '%resume%' OR reason LIKE '%pdf%' THEN 'resume' ELSE 'technical' END,
        CASE WHEN portal IN ('greenhouse','lever','ashby','linkedin','workday','paylocity','actalent','indeed','glassdoor',
          'smartrecruiters','adp','icims','applicantstack','generic') THEN portal ELSE 'other' END,
        status,to_timestamp($6/1000.0),to_timestamp($7/1000.0)
      FROM run WHERE (SELECT count(*) FROM run)=1 ON CONFLICT(id) DO NOTHING RETURNING id
    ) SELECT EXISTS(SELECT FROM saved) OR EXISTS(SELECT FROM ai_apply_interventions
      WHERE id=$3 AND application_id=$1 AND run_id=$2 AND actor_id=$4 AND actor_role=$5
        AND started_at=to_timestamp($6/1000.0) AND ended_at=to_timestamp($7/1000.0)) AS saved`,
    [application,input.runId,input.id,actor,role,input.start,input.end]);
  return result?.saved === true;
}

type StaffTicket = {
  applicationId: string; attempts: number; activeMs: number; queueMs: number; unresolved: boolean;
  intervals: number; ageMs: number; outcome: string; touchedBeforeReview: boolean; byRole: Record<string,number>;
};

// One row per observed ticket, including routing-only stops and zero-touch tickets.
// Merge overlapping ranges per staff member before summing labor. Wall-clock age
// and queue wait are separate measures. No implicit claim of unattended success.
export async function staffTimeReport(days: number) {
  if (!Number.isInteger(days) || days < 1 || days > 31) throw new RangeError("Invalid reporting window");
  return query<StaffTicket>(`
    WITH cohort AS MATERIALIZED (SELECT now()-make_interval(days=>$1) AS since),
    activity AS (
      SELECT q.application_id AS ticket,q.id,q.created_at,q.status,true AS attempt,
        GREATEST(0,extract(epoch FROM (COALESCE(q.started_at,q.completed_at,now())-q.created_at))) AS wait_seconds
      FROM browser_worker_queue_jobs q, cohort w WHERE q.queue_lane='ai_apply' AND q.created_at>=w.since
      UNION ALL
      SELECT application_id,id,created_at,'routing_blocked',false,0 FROM browser_worker_queue_routing_events, cohort w
      WHERE created_at>=w.since AND NOT starts_with(idempotency_key,'browser-grant:')
    ), tickets AS (
      SELECT ticket,min(created_at) AS first_at,(array_agg(status ORDER BY created_at DESC,id DESC))[1] AS outcome,
        count(*) FILTER(WHERE attempt)::int AS attempts,round(sum(wait_seconds)*1000)::float8 AS queue_ms
      FROM activity GROUP BY ticket
    ), staff AS (
      SELECT i.application_id,i.actor_id,i.actor_role,count(*) AS intervals,
        bool_or(i.checkpoint IN ('routing','preparation')) AS early,
        range_agg(tstzrange(i.started_at,i.ended_at,'[)')) AS spans
      FROM ai_apply_interventions i JOIN tickets t ON i.application_id=t.ticket, cohort w
      WHERE i.started_at>=w.since GROUP BY i.application_id,i.actor_id,i.actor_role
    ), roles AS (
      SELECT application_id,actor_role,sum(intervals) AS intervals,bool_or(early) AS early,
        sum(COALESCE((SELECT sum(extract(epoch FROM upper(s)-lower(s))) FROM unnest(spans) s),0))*1000 AS ms
      FROM staff GROUP BY application_id,actor_role
    ), effort AS (
      SELECT application_id,sum(intervals)::int AS intervals,bool_or(early) AS early,
        jsonb_object_agg(actor_role,round(ms)) AS by_role,round(sum(ms))::float8 AS ms FROM roles GROUP BY application_id
    )
    SELECT t.ticket AS "applicationId", t.attempts, t.queue_ms AS "queueMs",coalesce(e.ms,0) AS "activeMs",
      coalesce(e.intervals,0) AS intervals,coalesce(e.by_role,'{}') AS "byRole",coalesce(e.early,false) AS "touchedBeforeReview",
      round(extract(epoch FROM (now()-t.first_at))*1000)::float8 AS "ageMs",
      a.applied_at IS NULL AND a.ae_applied_at IS NULL AS unresolved,t.outcome
    FROM tickets t JOIN applications a ON a.id=t.ticket LEFT JOIN effort e ON e.application_id=t.ticket
    ORDER BY t.first_at,t.ticket`,[days]);
}
