import { queryOne, sql } from "@/server/db/neon";
import { BrowserWorkerQueueError, leaseHash, workerHash, browserQueueBoundSql, browserQueueSnapshotSql } from "./browserWorkerQueueService";
import { aiApplyQueueEnrollmentSql } from "./aiApplyEnrollment";
import { currentVisualGrant, visualScopeSql, visualBindingSql, visualLiveSql, visualLocksSql } from "./visualRecoveryService";

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const matches=(v:unknown,r:RegExp)=>typeof v==="string" && r.test(v);
const bad=()=>new BrowserWorkerQueueError(400,"Invalid visual recovery request");
const denied=()=>new BrowserWorkerQueueError(409,"Visual permission unavailable or already used");
const issues=["menu_stale","selection_uncommitted","content_delayed","overlay_visible"];
const decisions=["loading","covered","detached","pending","ready","unknown"];
const actions=["wait","reread","scroll","reopen","dismiss"];
const outcomes=["observed","abstained","timeout","paused","stale","unavailable","verified","no_progress","uncertain"];
const member=(v:unknown,options:string[])=>typeof v==="string" && options.includes(v);

function validate(operation:string,body:unknown) {
  if (!body || typeof body!=="object" || Array.isArray(body)) throw bad();
  const b=body as Record<string,unknown>;
  const required=operation==="outcome"?["grant","reservation","decision","outcome","durationMs","costMicros"]:
    ["grant","observation","target","generation","issue",...(operation==="authorize"?["reservation","action"]:[])];
  if(!["reserve","authorize","outcome"].includes(operation) || Object.keys(b).length!==required.length ||
     required.some(k=>!Object.prototype.hasOwnProperty.call(b,k)) || !matches(b.grant,uuid) ||
     (operation!=="reserve" && !matches(b.reservation,uuid))) throw bad();
  if(operation==="outcome"){
    if(!member(b.decision,decisions) || !member(b.outcome,outcomes) || b.costMicros!==0 ||
       !Number.isInteger(b.durationMs) || Number(b.durationMs)<0 || Number(b.durationMs)>20000) throw bad();
  } else if(!matches(b.observation,/^o[a-f0-9]{32}$/) || !matches(b.target,/^[a-f0-9]{64}$/) ||
    !member(b.issue,issues) || !Number.isInteger(b.generation) || Number(b.generation)<0 || Number(b.generation)>2147483647 ||
    (operation==="authorize" && !member(b.action,actions))) throw bad();
  return b;
}

// The release is synthetic and single-slot. One short transaction lock
// serializes the shared hourly budget across workers and attempts. Read the
// locked scope in a subsequent statement for a fresh READ COMMITTED snapshot.
async function write(statement:string,params:unknown[],incidentRound?:unknown) {
  const db=sql();
  const [, , rows]=await db.transaction([
    db.query("SELECT pg_advisory_xact_lock(211,1)",[]),
    db.query(`SELECT q.id FROM browser_worker_queue_jobs q WHERE q.id=$1 FOR UPDATE`,[params[0]]),
    db.query(statement,params),
  ]);
  const row=rows[0] as Record<string,unknown>|undefined;
  // Preserve terminal accounting even when the optional case schema is
  // unavailable. An authenticated repeat can repair a missed case exactly once.
  if(row?.recorded && incidentRound && process.env.AI_APPLY_VISUAL_CASES_V1==="true" &&
      process.env.AI_APPLY_PORTAL_PLAYBOOKS_ENABLED==="true"){
    try {
      await queryOne("SELECT record_visual_case($1::uuid)",[incidentRound]);
    }catch{
      console.warn("Visual outcome saved. Portal case recording unavailable.");
    }
  }
  if (!row || row.conflict) throw denied();
  return row;
}

// Use a second fresh check inside the transaction. Keep the original claim,
// policy, playbook, profile, route, credential, lease and ticket inseparable.
function active() {
  return `WITH live AS MATERIALIZED (
    SELECT q.id,q.application_id,q.attempt,v.id AS grant_id,v.mode,v.expires_at,p.id AS policy_id,
      p.call_ms,p.total_ms,p.round_limit,p.ticket_limit,g.adapter,clock_timestamp() AS ts,
      LEAST(p.hourly_cap,(SELECT min(cap) FROM ai_apply_visual_limits WHERE portal=g.adapter)) AS hourly_cap
    ${visualScopeSql} JOIN ai_apply_visual_grants v ${visualBindingSql}
    WHERE q.id=$1 AND v.id=$2 AND w.credential_hash=$3 AND v.lease_hash=$4 AND ${visualLiveSql}
      AND ${aiApplyQueueEnrollmentSql("q")}
      AND EXISTS(SELECT FROM applications a ${browserQueueSnapshotSql.sourceJoins}
        WHERE a.id=q.application_id AND ${browserQueueBoundSql()})
    ${visualLocksSql}
  )`;
}

function reserveSql(){
  return active()+`, previous AS MATERIALIZED (
    SELECT x.* FROM ai_apply_visual_rounds x JOIN live l ON x.grant_id=l.grant_id
    WHERE x.observation=$5 AND x.target=$6 AND x.generation=$7 AND x.issue=$8
      AND x.expires_at>l.ts AND x.authorized_at IS NULL AND x.completed_at IS NULL AND x.conflict_at IS NULL
  ), fresh AS (
    INSERT INTO ai_apply_visual_rounds(grant_id,request_id,policy_id,attempt,round,observation,target,
      generation,issue,portal,reserved_at,allocated_ms,expires_at)
    SELECT l.grant_id,l.id,l.policy_id,l.attempt,stats.n+1,$5,$6,$7,$8,l.adapter,l.ts,l.call_ms,
      LEAST(l.expires_at,LEAST(l.ts,$9::timestamptz)+l.call_ms*interval '1 millisecond')
    FROM live l CROSS JOIN LATERAL (
      SELECT count(*)::integer n,COALESCE(sum(x.allocated_ms),0) AS spent,
        bool_or(x.expires_at>l.ts AND x.completed_at IS NULL) AS busy
      FROM ai_apply_visual_rounds x WHERE x.request_id=l.id AND x.attempt=l.attempt
    ) stats
    WHERE l.ts<l.expires_at AND l.ts<$9::timestamptz+l.call_ms*interval '1 millisecond'
      AND stats.n<l.round_limit AND stats.spent+l.call_ms<=l.total_ms
      AND stats.busy IS NOT TRUE AND NOT EXISTS(SELECT FROM previous)
      AND (SELECT count(*) FROM ai_apply_visual_rounds x WHERE x.portal=l.adapter
        AND x.reserved_at>l.ts-interval '1 hour')<l.hourly_cap
      AND NOT EXISTS(SELECT FROM ai_apply_visual_rounds x JOIN browser_worker_queue_jobs j ON j.id=x.request_id
        WHERE j.application_id=l.application_id AND (x.conflict_at IS NOT NULL OR
          (x.authorized_at IS NOT NULL AND (x.target=$6 OR x.completed_at IS NULL OR x.outcome='uncertain'))))
    ON CONFLICT DO NOTHING RETURNING *
  ) SELECT id AS reservation,round,expires_at AS "expiresAt" FROM previous
    UNION ALL SELECT id,round,expires_at FROM fresh`;
}

function authorizeSql(){
  return active()+`, issued AS (
    UPDATE ai_apply_visual_rounds x SET action=$10,authorized_at=l.ts FROM live l
    WHERE x.id=$9 AND x.grant_id=l.grant_id AND x.observation=$5 AND x.target=$6 AND x.generation=$7 AND x.issue=$8
      AND x.expires_at>clock_timestamp() AND x.authorized_at IS NULL AND x.completed_at IS NULL AND x.conflict_at IS NULL
      AND l.mode IN ('inspect','recover')
      AND ($10 IN ('wait','reread','scroll') OR (l.mode='recover' AND
        (($10='reopen' AND x.issue IN ('selection_uncommitted','menu_stale')) OR ($10='dismiss' AND x.issue='overlay_visible'))))
      AND (SELECT count(*) FROM ai_apply_visual_rounds other JOIN browser_worker_queue_jobs j ON j.id=other.request_id
        WHERE j.application_id=l.application_id AND other.authorized_at IS NOT NULL)<l.ticket_limit
      AND NOT EXISTS(SELECT FROM ai_apply_visual_rounds other JOIN browser_worker_queue_jobs j ON j.id=other.request_id
        WHERE j.application_id=l.application_id AND (other.conflict_at IS NOT NULL OR
          (other.authorized_at IS NOT NULL AND (other.target=x.target OR other.completed_at IS NULL OR other.outcome='uncertain'))))
    RETURNING x.request_id,x.expires_at,x.action
  ) SELECT true AS authorized,expires_at AS "expiresAt" FROM issued`;
}

// Terminal reporting may outlive the lease, grant or pause. It cannot issue a
// new action. A conflicting message preserves the first record and puts the
// ticket on hold. An old late outcome never clears another round's hold.
const outcomeSql=`WITH prior AS MATERIALIZED (
  SELECT x.id,x.request_id,x.completed_at,x.conflict_at,x.action,
    (x.decision,x.outcome,x.duration_ms,x.cost_micros) IS DISTINCT FROM ($6::text,$7::text,$8::integer,$9::integer) AS differs
  FROM ai_apply_visual_rounds x JOIN ai_apply_visual_grants v ON v.id=x.grant_id
    JOIN ai_apply_visual_policies p ON p.id=v.policy_id
    JOIN browser_worker_queue_workers w ON w.id=p.worker_id AND w.credential_hash=$3 AND w.revoked_at IS NULL
  WHERE x.request_id=$1 AND x.grant_id=$2 AND v.lease_hash=$4 AND x.id=$5
    AND (x.completed_at IS NOT NULL OR (x.authorized_at IS NOT NULL AND $7 IN ('verified','no_progress','uncertain'))
      OR (x.authorized_at IS NULL AND $7 IN ('observed','abstained','timeout','paused','stale','unavailable')))
), closed AS (
  UPDATE ai_apply_visual_rounds x SET decision=$6,outcome=$7,duration_ms=$8,cost_micros=$9,completed_at=clock_timestamp()
  FROM prior y WHERE y.id=x.id AND y.completed_at IS NULL RETURNING x.request_id,x.action,x.id
), conflict AS (
  UPDATE ai_apply_visual_rounds x SET conflict_at=clock_timestamp() FROM prior y
    WHERE y.id=x.id AND y.completed_at IS NOT NULL AND y.differs AND y.conflict_at IS NULL RETURNING x.request_id
) SELECT true AS recorded,(conflict_at IS NOT NULL OR (completed_at IS NOT NULL AND differs)) AS conflict FROM prior`;

export async function handleVisualRound(request:Request,id:string,operation:string,body:unknown):Promise<Record<string,unknown>>{
  const credential=workerHash(request),lease=leaseHash(request);
  if(!matches(id,uuid)) throw bad();
  const b=validate(operation,body);
  const auth=[id,b.grant,credential,lease];
  if(operation==="outcome"){
    await write(outcomeSql,[...auth,b.reservation,b.decision,b.outcome,b.durationMs,b.costMicros],b.reservation);
    return {recorded:true};
  }
  // Scope checks and lock waits consume the round's deadline too. Only the
  // server sets this timestamp. A replay keeps the first expiration unchanged.
  const arrived=new Date().toISOString();
  if(!await currentVisualGrant(request,id,String(b.grant))) throw denied();
  const target=[...auth,b.observation,b.target,b.generation,b.issue];
  return operation==="reserve"?write(reserveSql(),[...target,arrived]):write(authorizeSql(),[...target,b.reservation,b.action]);
}
