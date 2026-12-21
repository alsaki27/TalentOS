import { sql } from "@/server/db/neon";
import { BrowserWorkerQueueError } from "./browserWorkerQueueService";

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const portal=(value:unknown)=>value==="workday"||value==="greenhouse";
const validId=(value:unknown)=>typeof value==="string" && uuid.test(value);

function validStop(scope:unknown,target:unknown){
  switch(scope){
    case "all":return target==="global";
    case "policy":case "profile":return validId(target);
    case "portal":return portal(target);
    case "handler":return target==="workday_menu_v1"||target==="greenhouse_school_v1";
    case "model":return target==="synthetic-v1";
    default:return false;
  }
}

const stop=`changed AS (
  INSERT INTO ai_apply_visual_stops(scope,target,created_by)
    SELECT $2,$3,user_id FROM staff
    WHERE ($2<>'policy' OR EXISTS(SELECT FROM ai_apply_visual_policies WHERE id::text=$3))
      AND ($2<>'profile' OR EXISTS(SELECT FROM portal_profiles WHERE id::text=$3))
    ON CONFLICT DO NOTHING RETURNING id,scope,target,created_by
), revoked AS (
  UPDATE ai_apply_visual_policies p SET revoked_by=s.created_by,revoked_at=clock_timestamp()
  FROM changed s,portal_playbook_versions b,ai_apply_portal_grants g
  WHERE p.playbook_id=b.id AND g.id=p.access_id AND p.revoked_at IS NULL AND
    ((s.scope,s.target) IN (('all','global'),('policy',p.id::text),('profile',b.profile_id::text),
      ('portal',g.adapter),('handler',p.handler),('model',p.model_revision)))
  RETURNING p.id
)`;
const clear=`changed AS (
  UPDATE ai_apply_visual_stops s SET cleared_by=staff.user_id,cleared_at=clock_timestamp()
    FROM staff WHERE s.id=$2 AND s.cleared_at IS NULL RETURNING s.id
)`;
const lower=`changed AS (
  INSERT INTO ai_apply_visual_limits(portal,cap,created_by)
  SELECT $2,$3::integer,staff.user_id FROM staff
  WHERE $3::integer<COALESCE((SELECT min(cap) FROM ai_apply_visual_limits WHERE portal=$2),60)
  RETURNING id
)`;

export async function manageVisual(actor:string,body:unknown){
  if(process.env.AI_APPLY_VISUAL_CONTROLS_V1!=="true")
    throw new BrowserWorkerQueueError(404,"Recovery controls are off.");
  const invalid=()=>new BrowserWorkerQueueError(400,"Invalid recovery control.");
  if(!validId(actor)||!body||typeof body!=="object"||Array.isArray(body))throw invalid();
  const keys=Object.keys(body).sort().join(",");
  const {action,scope,target,id,cap,portal:site}=body as Record<string,unknown>;
  let change:string,params:unknown[];
  if(action==="stop"&&keys==="action,scope,target"&&validStop(scope,target)){
    change=stop; params=[actor,scope,target];
  }else if(action==="clear"&&keys==="action,id"&&validId(id)){
    change=clear; params=[actor,id];
  }else if(action==="lower"&&keys==="action,cap,portal"&&portal(site)&&Number.isInteger(cap)&&Number(cap)>=1&&Number(cap)<60){
    change=lower; params=[actor,site,cap];
  }else throw invalid();

  // Same lock and fresh statement snapshot as reserve and authorize. A stop
  // never clears holds, rewrites grants, or changes the ordinary queue lease.
  const db=sql();
  const [,rows]=await db.transaction([
    db.query("SELECT pg_advisory_xact_lock(211,1)",[]),
    db.query(`WITH staff AS MATERIALIZED (
      SELECT user_id FROM profiles WHERE user_id=$1 AND is_active AND
        ${action==="clear"?"role='admin' AND role_variant IS NULL":
          "role IN ('manager','admin') AND candidate_application_team_eligible('manager',role::text,role_variant)"} FOR SHARE
    ), ${change}
    SELECT EXISTS(SELECT FROM staff) AS permitted,(SELECT id FROM changed) AS id,
      ${action==="stop"?"(SELECT count(*)::int FROM revoked)":"0"} AS revoked`,params)
  ]);
  const row=rows[0] as {permitted:boolean;id:string|null;revoked:number};
  if(!row?.permitted)throw new BrowserWorkerQueueError(403,"Insufficient staff permission.");
  if(!row.id)throw new BrowserWorkerQueueError(409,"Control changed or unavailable. Refresh the controls.");
  return {id:row.id,revoked:row.revoked};
}
