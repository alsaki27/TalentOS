import { createHash } from "node:crypto";
import { queryOne, sql } from "@/server/db/neon";
import { aiApplyManualTakeoverSql } from "../repositories/aiApplyQueueProjection";
import { aiApplyEnrollmentSql } from "./aiApplyEnrollment";
import { isAiApplyPaused } from "./automationControls";
import { registeredPreparationSites } from "./browserWorkerEmployerPolicy";
import { portalDestination, scopedBoardPath } from "./portalAccessPolicy";
import { glassdoorEvidenceSql, portalAccessEnabled } from "./portalPermission";

const digest=(parts:string[])=>createHash("sha256").update(parts.join("\0")).digest("hex");
const segment=/^(jobs?|positions?|openings?|careers?|opportunities|requisitions?|apply|vacancies|view|detail|en[-_]us)$/i;

// Labels from a URL may contain names or tokens. Retain static path vocabulary
// only, and separate tenant/firm groups with a private fingerprint.
export function inspectionScope(target:string,company:string) {
  if (portalDestination(target)!=="employer" || !company.trim()) return null;
  const url=new URL(target);
  const parts=url.pathname.split("/").filter(Boolean);
  if (!parts.length || parts.length>20 || /\/(login|sign[-_]?in|logout|register|auth|account|reset|delete|confirm|submit|withdraw)(\/|$)/i.test(url.pathname)) return null;
  const prefix="/"+parts.map(part=>segment.test(part)?part.toLowerCase():"~").join("/");
  const tenant=parts.length>1 && !segment.test(parts[0]) ? parts[0] : "";
  const route=digest([url.origin,prefix,company.trim().toLowerCase(),tenant,"metadata_v1"]);
  return {origin:url.origin,prefix,route,key:digest([url.origin,prefix,"novel_route",route,"",""]),path:url.pathname};
}

export function portalInspectionEnabled() {
  return portalAccessEnabled() && process.env.AI_APPLY_PORTAL_INSPECTION_V1==="true" &&
    process.env.AI_APPLY_PORTAL_PLAYBOOKS_ENABLED==="true";
}

type Source={ticket:string;target:string;company:string;source:string;kind:string|null;posting_key:string|null};
type Case={id:string;status:string;owner:string};

// This branch runs before a worker request. Never join a PDF, answer or browser profile.
export async function discoveryIntake(ticket:string, manual:boolean, record:boolean) {
  if (!portalInspectionEnabled() || await isAiApplyPaused()) return null;
  const sourceSql=`SELECT a.id AS ticket,j.company,src.url AS source,r.posting_key,r.route_kind AS kind,
    CASE WHEN r.id IS NULL OR r.route_kind='unknown' THEN src.url
      WHEN r.destination_status='verified' AND r.route_kind IN ('external','direct_site')
        AND r.source_url=src.url AND ${glassdoorEvidenceSql("r")}
        AND (r.evidence_source,r.observation_method) IN (('staff_review','staff_review'),('background_verifier','verified_final_main_frame_url'))
        THEN r.destination_url END AS target
    FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id
    CROSS JOIN LATERAL (SELECT coalesce(nullif(btrim(j.source_url),''),nullif(btrim(j.apply_url),'')) AS url) src
    LEFT JOIN job_application_routes r ON r.job_id=j.id AND r.posting_key=job_application_posting_key(src.url)
    WHERE a.id=$1 AND ${manual?"TRUE":aiApplyEnrollmentSql("a")}
      AND j.is_active AND nullif(btrim(j.company),'') IS NOT NULL AND c.status='active' AND c.pipeline_stage='applying'
      AND coalesce(a.application_stage,a.ae_stage)='ready_for_application' AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
      AND a.status IN ('ready_for_application','assigned','in_progress','stacked') AND a.source_type IS DISTINCT FROM 'custom_interview'
      AND (a.review_status='approved' OR (a.review_status='not_required' AND a.ae_reviewed_at IS NOT NULL))
      AND NOT (${aiApplyManualTakeoverSql("a")}) AND NOT ai_apply_packet_held(a.id)
      AND NOT EXISTS (SELECT FROM browser_worker_submission_attempts t WHERE t.application_id=a.id)
      AND NOT EXISTS (SELECT FROM browser_worker_queue_jobs q WHERE q.application_id=a.id
        AND q.status IN ('queued','leased','parked','prepared','submission_unknown','submitted'))
      AND NOT EXISTS (SELECT FROM ai_apply_portal_grants g WHERE g.application_id=a.id AND g.revoked_at IS NULL)
      AND NOT EXISTS (SELECT FROM job_application_route_cases rc WHERE rc.route_id=r.id AND rc.status IN ('open','assigned')
        AND rc.reason_code NOT IN ('application_route_platform_not_qualified','application_route_worker_unavailable'))`;
  const source=await queryOne<Source>(sourceSql,[ticket]);
  if (!source?.target) return null;
  const board=scopedBoardPath(source.source,source.posting_key,source.kind,true,source.target);
  if (board && board!=="employer") return null;
  const scope=inspectionScope(source.target,source.company);
  if (!scope || registeredPreparationSites().some(site=>site.origin===scope.origin &&
    (!site.jobUrls || site.jobUrls.includes(source.target)))) return null;
  const {origin,prefix,route,key,path}=scope;
  const unmanaged=`NOT EXISTS (SELECT FROM portal_profiles p WHERE p.origin=$2 AND
    (p.route_prefix='/' OR p.route_prefix=$3 OR left($3,length(p.route_prefix)+1)=p.route_prefix||'/'))`;
  const current=await queryOne<{managed:boolean;id:string|null;owner:string|null;status:string|null}>(`
    SELECT NOT (${unmanaged}) AS managed,d.id,d.status,d.owner_label AS owner
      FROM (SELECT 1) base LEFT JOIN portal_discovery_cases d ON d.idempotency_key=$1`,[key,origin,path]);
  if (!current || current.managed) return null;
  if (!record) return {id:current.id,owner:current.owner ?? "Portal Operations",status:current.status};
  const db=sql();
  const rows=await db.transaction<Case[]>([
    db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[key]),
    db.query(`WITH eligible AS MATERIALIZED (
      SELECT ticket FROM (${sourceSql}) s WHERE target=$4 AND company=$5 AND source=$6 AND ${unmanaged}
    ), added AS (
      INSERT INTO portal_discovery_cases(idempotency_key,case_type,origin,route_prefix,first_application_id,observed_route_fingerprint,evidence)
      SELECT $7,'novel_route',$2,$8,ticket,$9,'{"reasonCode":"portal_novel_route","routeKind":"metadata"}'::jsonb FROM eligible
      ON CONFLICT(idempotency_key) DO NOTHING RETURNING id,status,owner_label
    ), selected AS (
      SELECT * FROM added UNION ALL SELECT id,status,owner_label FROM portal_discovery_cases
       WHERE idempotency_key=$7 AND origin=$2 AND route_prefix=$8 AND observed_route_fingerprint=$9
        AND NOT EXISTS (SELECT FROM added) AND EXISTS (SELECT FROM eligible)
    ), occurrences AS (
      INSERT INTO portal_discovery_case_occurrences(case_id,application_id)
        SELECT id,ticket FROM selected CROSS JOIN eligible ON CONFLICT DO NOTHING
    ), event AS (
      INSERT INTO portal_discovery_case_events(case_id,event_type,details)
        SELECT id,'created','{"reasonCode":"portal_novel_route"}'::jsonb FROM added
    ) SELECT id,status,owner_label AS owner FROM selected`,[ticket,origin,path,source.target,source.company,source.source,key,prefix,route]),
  ]);
  return rows[1][0] ?? null;
}
