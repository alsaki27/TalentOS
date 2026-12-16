import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { query } from "@/server/db/neon";
import { PortalCoverageError, normalizeRoutePrefix, validatePortalTenantScope } from "@/server/services/portalCoverageService";
import { employerBrowserOrigin } from "@/server/services/browserWorkerEmployerPolicy";
import { assertPortalCoverageSameOrigin, readPortalCoverageJson } from "@/server/services/portalCoverageHttp";

export const dynamic = "force-dynamic";

export async function GET(request:Request) {
  const { response } = await requireCurrentUser(["admin","manager"]);
  if (response) return response;
  try {
    const parsedOffset=Number(new URL(request.url).searchParams.get("offset")??0);
    const offset=Number.isInteger(parsedOffset)&&parsedOffset>=0&&parsedOffset<=100000?parsedOffset:0;
    const limit=100;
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
        FROM portal_discovery_cases c ORDER BY CASE WHEN c.status IN ('open','assigned') THEN 0 ELSE 1 END,c.updated_at DESC LIMIT $1 OFFSET $2`,[limit,offset]),
      query(`SELECT id,capture_key AS "captureId",source,origin,route_prefix AS "routePrefix",worker_version AS "workerVersion",
          step_form_fingerprints AS "stepFingerprints",status,submitted_by AS "submittedBy",reviewed_by AS "reviewedBy",
          review_note AS "reviewNote",created_at AS "createdAt",reviewed_at AS "reviewedAt"
        FROM portal_step_fingerprint_captures ORDER BY created_at DESC LIMIT 250`),
      query(`SELECT id,label,portal_playbook_support AS "portalPlaybookSupport",last_seen_at AS "lastSeenAt"
        FROM browser_worker_queue_workers WHERE revoked_at IS NULL ORDER BY label`),
    ]);
    return NextResponse.json({ profiles, cases,captures,pagination:{offset,limit,nextOffset:cases.length===limit?offset+limit:null},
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
