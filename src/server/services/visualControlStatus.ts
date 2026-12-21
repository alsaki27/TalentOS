import { queryOne } from "@/server/db/neon";
import { isAiApplyPaused } from "./automationControls";
import { visualCeiling } from "./visualRecoveryService";

type Policy={
  id:string;version:number;profile:string;portal:string;origin:string;worker:string;
  compatible:boolean;lastSeen:string|null;playbook:number;model:string;handler:string;mode:string;cap:number;
  revoked:boolean;approvalCurrent:boolean;expiresAt:string;calls:number;aborted:number;noProgress:number;completed:number;verified:number;
  costMicros:number;pending:number;holds:number;source:string|null;
};
type Snapshot={
  asOf:string;portals:{portal:string;used:number;cap:number}[];
  stops:{id:string;scope:string;target:string;createdAt:string}[];policies:Policy[];
};
export type VisualStatus=Snapshot & {ceiling:string;paused:boolean;next:string|null};

// Only approved operational metadata. Do not expose destinations, capture
// contents, answers, attempts, observation keys or candidate identifiers.
export async function visualControlStatus(after?:string):Promise<VisualStatus>{
  const snapshot=await queryOne<Snapshot>(`WITH portals AS (
    SELECT name AS portal,COALESCE((SELECT min(cap) FROM ai_apply_visual_limits l WHERE l.portal=name),60) AS cap,
      (SELECT count(*)::int FROM ai_apply_visual_rounds x
        WHERE x.portal=name AND x.reserved_at>now()-interval '1 hour') AS used
    FROM (VALUES ('workday'),('greenhouse')) AS sites(name)
  ), page AS MATERIALIZED (
    SELECT p.* FROM ai_apply_visual_policies p WHERE ($1::uuid IS NULL OR p.id>$1)
      AND ((p.revoked_at IS NULL AND p.expires_at>now()) OR p.revoked_at>now()-interval '1 day'
        OR EXISTS(SELECT FROM ai_apply_visual_rounds r WHERE r.policy_id=p.id AND
          (r.reserved_at>now()-interval '1 day' OR r.conflict_at IS NOT NULL OR r.outcome='uncertain'
            OR (r.action IN ('reopen','dismiss') AND r.completed_at IS NULL))))
    ORDER BY p.id LIMIT 21
  ), policies AS (
    SELECT p.id,p.version,b.profile_id AS profile,g.adapter AS portal,t.origin,w.label AS worker,
      COALESCE(w.revoked_at IS NULL AND w.max_ai_apply_concurrent_jobs=1 AND w.application_route_support
        AND w.portal_playbook_support AND t.origin=ANY(w.ats_preparation_origins),false) AS compatible,
      w.last_seen_at AS "lastSeen",b.version AS playbook,p.model_revision AS model,p.handler,p.mode,
      least(p.hourly_cap,z.cap) AS cap,p.revoked_at IS NOT NULL AS revoked,p.expires_at AS "expiresAt",
      COALESCE(g.revoked_at IS NULL AND g.expires_at>now() AND g.source_authorized AND g.candidate_authorized
        AND 'capture'=ANY(g.operations) AND p.revoked_at IS NULL AND p.approved_at<=now() AND p.expires_at>now()
        AND t.status='approved' AND t.active_playbook_version=b.version AND b.status='approved'
        AND b.approved_by<>b.created_by AND c.status='approved' AND c.reviewed_by<>c.submitted_by
        AND c.source='synthetic_sandbox' AND c.step_form_fingerprints=b.step_form_fingerprints
        AND NOT visual_stopped(p.id,b.profile_id,g.adapter,p.handler,p.model_revision),false) AS "approvalCurrent",
      c.source,stats.*
    FROM page p JOIN ai_apply_portal_grants g ON g.id=p.access_id JOIN portals z ON z.portal=g.adapter
      JOIN portal_playbook_versions b ON b.id=p.playbook_id JOIN portal_profiles t ON t.id=b.profile_id
      JOIN browser_worker_queue_workers w ON w.id=p.worker_id
      LEFT JOIN portal_step_fingerprint_captures c ON c.id=b.capture_id
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS calls,COALESCE(sum(x.cost_micros),0)::int AS "costMicros",
          count(*) FILTER(WHERE x.outcome IN ('paused','timeout','stale','unavailable') OR
            (x.authorized_at IS NULL AND x.completed_at IS NULL AND x.expires_at<=now()))::int AS aborted,
          count(*) FILTER(WHERE x.completed_at IS NULL AND x.expires_at>now())::int AS pending,
          count(*) FILTER(WHERE x.outcome='no_progress')::int AS "noProgress",
          count(*) FILTER(WHERE x.outcome IN ('verified','no_progress'))::int AS completed,
          count(*) FILTER(WHERE y.verified AND NOT y.critical AND x.conflict_at IS NULL AND x.outcome='verified')::int AS verified,
          count(*) FILTER(WHERE x.conflict_at IS NOT NULL OR x.outcome='uncertain' OR
            (x.action IN ('reopen','dismiss') AND x.completed_at IS NULL))::int AS holds
        FROM ai_apply_visual_rounds x LEFT JOIN ai_apply_visual_reviews y ON y.round_id=x.id WHERE x.policy_id=p.id
      ) stats
  ) SELECT now() AS "asOf",(SELECT jsonb_agg(z ORDER BY portal) FROM portals z) AS portals,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'scope',scope,'target',target,'createdAt',created_at)
      ORDER BY created_at DESC) FROM ai_apply_visual_stops WHERE cleared_at IS NULL),'[]') AS stops,
    COALESCE((SELECT jsonb_agg(p ORDER BY id) FROM policies p),'[]') AS policies`,[after??null]);
  if(!snapshot) throw Error("Unavailable snapshot");
  const policies=snapshot.policies.slice(0,20);
  return {...snapshot,policies,next:snapshot.policies.length>20?policies[19].id:null,
    ceiling:visualCeiling()??"off",paused:await isAiApplyPaused()};
}
