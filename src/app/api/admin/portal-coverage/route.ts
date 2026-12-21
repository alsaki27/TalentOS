import { SUBMISSION_UUID } from "@/lib/submissionRecords";
import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { query, queryOne } from "@/server/db/neon";
import { PortalCoverageError, normalizeRoutePrefix, validatePortalTenantScope } from "@/server/services/portalCoverageService";
import { employerBrowserOrigin } from "@/server/services/browserWorkerEmployerPolicy";
import { assertPortalCoverageSameOrigin, readPortalCoverageJson } from "@/server/services/portalCoverageHttp";

import { genericPreparationOrigins } from "@/server/services/portalPermission";

export const dynamic = "force-dynamic";

async function portalCoverageSchemaReady() {
  const row = await queryOne<{ready:boolean}>(`WITH required_columns(table_name,column_name) AS (VALUES
      ('portal_profiles','id'),('portal_profiles','profile_key'),('portal_profiles','origin'),('portal_profiles','route_prefix'),
      ('portal_profiles','status'),('portal_profiles','owner_label'),('portal_profiles','active_playbook_version'),('portal_profiles','created_at'),
      ('portal_playbook_versions','id'),('portal_playbook_versions','profile_id'),('portal_playbook_versions','version'),
      ('portal_playbook_versions','status'),('portal_playbook_versions','behaviors'),('portal_playbook_versions','account_policy'),
      ('portal_playbook_versions','step_form_fingerprints'),('portal_playbook_versions','capture_id'),
      ('portal_playbook_versions','change_summary'),('portal_playbook_versions','approved_at'),
      ('portal_step_fingerprint_captures','id'),('portal_step_fingerprint_captures','capture_key'),
      ('portal_step_fingerprint_captures','source'),('portal_step_fingerprint_captures','origin'),
      ('portal_step_fingerprint_captures','route_prefix'),('portal_step_fingerprint_captures','worker_version'),
      ('portal_step_fingerprint_captures','step_form_fingerprints'),('portal_step_fingerprint_captures','status'),
      ('portal_step_fingerprint_captures','submitted_by'),('portal_step_fingerprint_captures','reviewed_by'),
      ('portal_step_fingerprint_captures','review_note'),('portal_step_fingerprint_captures','created_at'),
      ('portal_step_fingerprint_captures','reviewed_at'),
      ('portal_discovery_cases','id'),('portal_discovery_cases','case_type'),('portal_discovery_cases','origin'),
      ('portal_discovery_cases','route_prefix'),('portal_discovery_cases','profile_key'),
      ('portal_discovery_cases','observed_route_fingerprint'),('portal_discovery_cases','observed_control_fingerprint'),
      ('portal_discovery_cases','observed_form_fingerprint'),('portal_discovery_cases','evidence'),
      ('portal_discovery_cases','status'),('portal_discovery_cases','owner_label'),('portal_discovery_cases','assigned_to'),
      ('portal_discovery_cases','manual_disposition'),('portal_discovery_cases','resolution_note'),
      ('portal_discovery_cases','created_at'),('portal_discovery_cases','updated_at'),
      ('portal_discovery_case_occurrences','case_id'),('portal_discovery_case_occurrences','application_id'),
      ('portal_discovery_case_occurrences','queue_job_id'),('portal_discovery_case_occurrences','observed_at'),
      ('browser_worker_queue_workers','id'),('browser_worker_queue_workers','label'),
      ('browser_worker_queue_workers','portal_playbook_support'),('browser_worker_queue_workers','last_seen_at'),
      ('browser_worker_queue_workers','revoked_at')
    )
    SELECT pg_catalog.to_regclass('portal_profiles') IS NOT NULL
      AND pg_catalog.to_regclass('portal_playbook_versions') IS NOT NULL
      AND pg_catalog.to_regclass('portal_step_fingerprint_captures') IS NOT NULL
      AND pg_catalog.to_regclass('portal_discovery_cases') IS NOT NULL
      AND pg_catalog.to_regclass('portal_discovery_case_occurrences') IS NOT NULL
      AND pg_catalog.to_regclass('browser_worker_queue_workers') IS NOT NULL
      AND (SELECT count(*)=56 FROM required_columns r JOIN pg_catalog.pg_attribute a
        ON a.attrelid=pg_catalog.to_regclass(r.table_name) AND a.attname=r.column_name
        AND a.attnum>0 AND NOT a.attisdropped) AS ready`);
  return row?.ready === true;
}

export async function GET(request:Request) {
  const { response } = await requireCurrentUser(["admin","manager"]);
  if (response) return response;
  try {
    const search=new URL(request.url).searchParams;
    const caseId=search.get("caseId");
    if(caseId!==null && (!SUBMISSION_UUID.test(caseId) || search.getAll("caseId").length!==1 || search.has("offset"))){
      return NextResponse.json({error:"Use one valid portal case ID without a page offset."},{status:400});
    }
    const parsedOffset=Number(search.get("offset")??0);
    const offset=Number.isInteger(parsedOffset)&&parsedOffset>=0&&parsedOffset<=100000?parsedOffset:0;
    const limit=100;
    if (!await portalCoverageSchemaReady()) {
      return NextResponse.json({ available:false, unavailableReason:"portal_coverage_schema_not_ready", profiles:[], cases:[], captures:[],
        pagination:{offset,limit,nextOffset:null}, playbooksEnabled:process.env.AI_APPLY_PORTAL_PLAYBOOKS_ENABLED==="true", workers:[] },
      { headers:{"Cache-Control":"no-store, private"} });
    }
    const [profiles, cases, captures, workers] = await Promise.all([
      query(`SELECT p.id,p.profile_key,p.origin,p.route_prefix,p.status,p.owner_label,p.active_playbook_version,p.created_at,
          (SELECT json_agg(json_build_object('id',b.id,'version',b.version,'status',b.status,'behaviors',b.behaviors,'accountPolicy',b.account_policy,
            'stepFingerprints',b.step_form_fingerprints,
            'captureId',b.capture_id,'captureSource',fc.source,'changeSummary',b.change_summary,'approvedAt',b.approved_at) ORDER BY b.version DESC)
           FROM portal_playbook_versions b LEFT JOIN portal_step_fingerprint_captures fc ON fc.id=b.capture_id WHERE b.profile_id=p.id) AS playbooks,
          (SELECT count(*)::int FROM portal_discovery_cases c WHERE c.origin=p.origin AND c.route_prefix=p.route_prefix AND c.status IN ('open','assigned')) AS open_cases
        FROM portal_profiles p ORDER BY p.origin,p.route_prefix`),
      query(`SELECT c.id,c.case_type AS "type",c.origin,c.route_prefix AS "routePrefix",c.profile_key AS "profileKey",
          c.observed_route_fingerprint AS "routeFingerprint",c.observed_control_fingerprint AS "controlFingerprint",
          c.observed_form_fingerprint AS "formFingerprint",
          c.evidence,c.status,c.owner_label AS "ownerLabel",c.assigned_to AS "assignedTo",c.manual_disposition AS "manualDisposition",
          c.resolution_note AS "resolutionNote",c.created_at AS "createdAt",c.updated_at AS "updatedAt",
          (SELECT count(*)::int FROM portal_discovery_case_occurrences o WHERE o.case_id=c.id) AS "occurrenceCount",
          (SELECT json_agg(json_build_object('applicationId',o.application_id,'queueJobId',o.queue_job_id,'observedAt',o.observed_at)
            ORDER BY o.observed_at DESC) FROM (SELECT * FROM portal_discovery_case_occurrences WHERE case_id=c.id ORDER BY observed_at DESC LIMIT 50) o) AS occurrences
        FROM portal_discovery_cases c ${caseId?"WHERE c.id=$3::uuid":""}
        ORDER BY CASE WHEN c.status IN ('open','assigned') THEN 0 ELSE 1 END,c.updated_at DESC,c.id LIMIT $1 OFFSET $2`,
        caseId?[limit,offset,caseId]:[limit,offset]),
      query(`SELECT id,capture_key AS "captureId",source,origin,route_prefix AS "routePrefix",worker_version AS "workerVersion",
          step_form_fingerprints AS "stepFingerprints",status,submitted_by AS "submittedBy",reviewed_by AS "reviewedBy",
          review_note AS "reviewNote",created_at AS "createdAt",reviewed_at AS "reviewedAt"
        FROM portal_step_fingerprint_captures ORDER BY created_at DESC LIMIT 250`),
      query(`SELECT id,label,portal_playbook_support AS "portalPlaybookSupport",last_seen_at AS "lastSeenAt"
        FROM browser_worker_queue_workers WHERE revoked_at IS NULL ORDER BY label`),
    ]);
    const genericOrigins=genericPreparationOrigins();
    return NextResponse.json({ available:true, ...(genericOrigins.length && {genericOrigins}), profiles, cases,captures,pagination:{offset,limit,nextOffset:cases.length===limit?offset+limit:null},
      playbooksEnabled:process.env.AI_APPLY_PORTAL_PLAYBOOKS_ENABLED==="true",workers }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    return NextResponse.json({ error: "Portal coverage is temporarily unavailable" }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const { context, response } = await requireCurrentUser(["admin"]);
  if (response) return response;
  try {
    assertPortalCoverageSameOrigin(request);
    const body = await readPortalCoverageJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(k => !["profileKey","origin","routePrefix","ownerLabel"].includes(k))) {
      throw new PortalCoverageError(400,"Invalid portal profile");
    }
    const { profileKey, origin, routePrefix } = body;
    const ownerLabel = body.ownerLabel ?? "Portal Operations";
    if (typeof profileKey !== "string" || !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(profileKey) ||
        typeof origin !== "string" || employerBrowserOrigin(origin) !== origin || typeof ownerLabel !== "string" || !ownerLabel.trim() || ownerLabel.length > 120) {
      throw new PortalCoverageError(400,"Invalid portal profile fields");
    }
    const prefix = normalizeRoutePrefix(routePrefix);
    if(!validatePortalTenantScope(origin,prefix))throw new PortalCoverageError(400,"This shared ATS host requires an explicit employer/tenant path scope");
    const rows = await query<{id:string}>(`INSERT INTO portal_profiles(profile_key,origin,route_prefix,owner_label,created_by)
      VALUES ($1,$2,$3,$4,$5::uuid) RETURNING id`, [profileKey,origin,prefix,ownerLabel.trim(),context.user.id]);
    return NextResponse.json({ profile: rows[0] }, { status: 201 });
  } catch (error) {
    const status = error instanceof PortalCoverageError ? error.status : 409;
    return NextResponse.json({ error: error instanceof PortalCoverageError ? error.message : "Could not create portal profile" }, { status });
  }
}
