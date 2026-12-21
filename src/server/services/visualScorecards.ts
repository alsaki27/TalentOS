import {query,queryOne} from "@/server/db/neon";

export type VisualScorecard={
  portal:string;tenant:string;handler:string;model:string;mode:string;version:number;playbookVersion:number;
  synthetic:boolean;tickets:number;opportunities:number;eligibleSteps:number;timeouts:number;
  abstentions:number;unavailable:number;unresolved:number;labels:number;negative:number;ambiguous:number;
  actionable:number;correct:number;falsePositives:number;missed:number;precision:number|null;
  p95Ms:number|null;timedCalls:number;costMicros:number;verifiedSteps:number;recoveryYield:number|null;
  staffMinutes:number|null;timedTickets:number;critical:number;conflicts:number;
  repeats:{issue:string;fingerprint:string;count:number}[];
};

const truth=["loading","covered","detached","pending","ready","negative","ambiguous"];
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// The client cannot claim progress in Shadow. A worker read-back alone is
// never sufficient for an independently verified recovery.
export async function reviewVisualRound(actor:string,input:unknown){
  if(!uuid.test(actor)||!input||typeof input!=="object"||Array.isArray(input))return false;
  const data=input as Record<string,unknown>;
  if(Object.keys(data).sort().join(",")!=="critical,expected,round,verified" ||
    typeof data.round!=="string" || !uuid.test(data.round) || typeof data.expected!=="string" || !truth.includes(data.expected) ||
    typeof data.critical!=="boolean" || typeof data.verified!=="boolean" || (data.critical && data.verified))return false;
  const saved=await queryOne<{saved:boolean}>(`WITH inserted AS (
    INSERT INTO ai_apply_visual_reviews(round_id,reviewer,expected,verified,critical)
    SELECT x.id,$1,$3,$4,$5 FROM ai_apply_visual_rounds x JOIN ai_apply_visual_policies p ON p.id=x.policy_id
      JOIN profiles staff ON staff.user_id=$1 AND staff.is_active AND staff.role IN ('admin','manager')
    WHERE x.id=$2 AND p.approved_by<>$1 AND x.completed_at IS NOT NULL AND x.conflict_at IS NULL
      AND (NOT $4::boolean OR (x.action IS NOT NULL AND x.outcome='verified' AND $3 NOT IN ('negative','ambiguous')))
    ON CONFLICT DO NOTHING RETURNING round_id
  ) SELECT EXISTS(SELECT FROM inserted) AS saved`,[actor,data.round,data.expected,data.verified,data.critical]);
  return !!saved?.saved;
}

// Every reserved observation contributes, including missing terminal records.
// Count recovered steps separately, once per ticket and stable target. Merge
// overlapping staff intervals before joining effort to one row per run.
export async function visualScorecards(days:number) {
  if(!Number.isInteger(days)||days<1||days>31)throw new RangeError("Invalid reporting window");
  return query<VisualScorecard>(`WITH cohort AS MATERIALIZED (
    SELECT x.*,q.application_id,g.tenant,p.handler,p.version,p.model_revision,v.mode,b.version AS book,
      y.expected,y.verified,y.critical,
      dense_rank() OVER(ORDER BY x.portal,g.tenant,p.handler,p.version,p.model_revision,v.mode,b.version) AS bucket
    FROM ai_apply_visual_rounds x JOIN browser_worker_queue_jobs q ON q.id=x.request_id
      JOIN ai_apply_visual_policies p ON p.id=x.policy_id
      JOIN ai_apply_visual_grants v ON v.id=x.grant_id AND v.policy_id=p.id AND v.request_id=q.id
      JOIN portal_playbook_versions b ON b.id=p.playbook_id JOIN ai_apply_portal_grants g ON g.id=p.access_id
      LEFT JOIN ai_apply_visual_reviews y ON y.round_id=x.id
    WHERE x.reserved_at>=now()-make_interval(days=>$1)
  ), labor AS (
    SELECT a.bucket,i.application_id,i.actor_id,range_agg(tstzrange(i.started_at,i.ended_at,'[)')) AS spans
    FROM (SELECT DISTINCT bucket,request_id,application_id FROM cohort) a
    JOIN ai_apply_interventions i ON i.run_id=a.request_id AND i.application_id=a.application_id
    WHERE i.started_at>=now()-make_interval(days=>$1)
    GROUP BY a.bucket,i.application_id,i.actor_id
  ), staff AS (
    SELECT bucket,count(DISTINCT application_id)::int AS timed,
      round(sum(extract(epoch FROM upper(span)-lower(span)))/60,3)::float8 AS minutes
    FROM labor CROSS JOIN LATERAL unnest(spans) span GROUP BY bucket
  ), recurring AS (
    SELECT bucket,issue,target,count(*)::int AS n FROM cohort GROUP BY bucket,issue,target HAVING count(*)>1
  ), summary AS (
    SELECT bucket,portal,tenant,handler,version,model_revision AS model,mode,book AS "playbookVersion",
      model_revision='synthetic-v1' AS synthetic,count(DISTINCT application_id)::int AS tickets,
      count(*)::int AS opportunities,count(DISTINCT (application_id,target))::int AS "eligibleSteps",
      count(*) FILTER(WHERE outcome='timeout' OR (outcome IS NULL AND expires_at<=now() AND authorized_at IS NULL))::int AS timeouts,
      count(*) FILTER(WHERE outcome='abstained')::int AS abstentions,
      count(*) FILTER(WHERE outcome='unavailable')::int AS unavailable,
      count(*) FILTER(WHERE outcome IS NULL OR outcome='uncertain')::int AS unresolved,
      count(*) FILTER(WHERE conflict_at IS NOT NULL)::int AS conflicts,
      count(expected)::int AS labels,count(*) FILTER(WHERE expected='negative')::int AS negative,
      count(*) FILTER(WHERE expected='ambiguous')::int AS ambiguous,
      count(*) FILTER(WHERE critical)::int AS critical,
      count(*) FILTER(WHERE decision<>'unknown')::int AS actionable,
      count(*) FILTER(WHERE decision=expected AND conflict_at IS NULL)::int AS correct,
      count(*) FILTER(WHERE decision<>'unknown' AND expected IS NOT NULL AND
        (decision<>expected OR conflict_at IS NOT NULL))::int AS "falsePositives",
      count(*) FILTER(WHERE expected NOT IN ('negative','ambiguous') AND decision IS DISTINCT FROM expected)::int AS missed,
      percentile_disc(0.95) WITHIN GROUP(ORDER BY duration_ms) AS "p95Ms",
      count(duration_ms)::int AS "timedCalls",coalesce(sum(cost_micros),0)::float8 AS "costMicros",
      count(DISTINCT (application_id,target)) FILTER(WHERE outcome='verified' AND verified AND conflict_at IS NULL
        AND action IS NOT NULL AND mode<>'shadow')::int AS "verifiedSteps"
    FROM cohort GROUP BY bucket,portal,tenant,handler,version,model_revision,mode,book
  )
  SELECT s.*,s.correct::float8/nullif(s.correct+s."falsePositives",0) AS precision,
    s."verifiedSteps"::float8/nullif(s."eligibleSteps",0) AS "recoveryYield",staff.minutes AS "staffMinutes",
    coalesce(staff.timed,0) AS "timedTickets",
    coalesce((SELECT jsonb_agg(jsonb_build_object('issue',z.issue,'fingerprint',z.target,'count',z.n)
        ORDER BY z.n DESC,z.target) FROM (SELECT * FROM recurring r WHERE r.bucket=s.bucket
          ORDER BY n DESC,target LIMIT 10) z),'[]'::jsonb) AS repeats
  FROM summary s LEFT JOIN staff USING(bucket) ORDER BY s.bucket`,[days]);
}

// A coded stop with no reservation is a review lead. There is no evidence
// that it was a recoverable menu, so keep it outside the measured yield.
export async function visualCoverageGaps(days:number){
  if(!Number.isInteger(days)||days<1||days>31)throw new RangeError("Invalid reporting window");
  return query<{portal:string;tenant:string;handler:string;stops:number}>(`SELECT g.adapter AS portal,g.tenant,
    p.handler,p.version,v.mode,p.model_revision AS model,count(*)::int AS stops
    FROM browser_worker_queue_jobs q JOIN ai_apply_visual_grants v ON v.request_id=q.id AND v.attempt=q.attempt
    JOIN ai_apply_visual_policies p ON p.id=v.policy_id JOIN ai_apply_portal_grants g ON g.id=p.access_id
    WHERE q.completed_at>=now()-make_interval(days=>$1) AND q.status IN ('failed','needs_human')
      AND q.result->>'reason' IN ('unsupported_question_control','filled_value_not_verified','step_controls_changed')
      AND NOT EXISTS(SELECT FROM ai_apply_visual_rounds x WHERE x.grant_id=v.id)
    GROUP BY g.adapter,g.tenant,p.handler,p.version,v.mode,p.model_revision
    ORDER BY g.adapter,g.tenant,p.handler,p.version,v.mode`,[days]);
}
