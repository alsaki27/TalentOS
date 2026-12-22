import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { query, queryOne } from "@/server/db/neon";
import { PORTAL_BEHAVIOR_IDS, PortalCoverageError } from "@/server/services/portalCoverageService";
import { assertPortalCoverageSameOrigin, readPortalCoverageJson } from "@/server/services/portalCoverageHttp";
import { PORTAL_ACCOUNT_POLICIES, type PortalAccountPolicy } from "@/server/services/portalProfileResolver";
import { EMBEDDED_GREENHOUSE_BEHAVIOR, embeddedGreenhousePlaybookAllowed } from "@/lib/greenhouseEmbeddedPolicy";

import { genericPreparationOrigins } from "@/server/services/portalPermission";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const { context, response } = await requireCurrentUser(["admin"]);
  if (response) return response;
  try {
    assertPortalCoverageSameOrigin(request);
    if (!/^[a-f0-9-]{36}$/i.test(params.id)) throw new PortalCoverageError(400,"Invalid profile ID");
    const body = await readPortalCoverageJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(k => !["behaviors","changeSummary","stepFingerprints","captureId","accountPolicy"].includes(k)) ||
        !Array.isArray(body.behaviors) || body.behaviors.length<1 || body.behaviors.length > 32 || body.behaviors.some((id: unknown) => !PORTAL_BEHAVIOR_IDS.includes(id as never)) ||
        typeof body.changeSummary !== "string" || !body.changeSummary.trim() || body.changeSummary.length > 500 ||
        !Array.isArray(body.stepFingerprints) || body.stepFingerprints.length < 1 || body.stepFingerprints.length > 20 ||
        body.stepFingerprints.some((fp:unknown)=>typeof fp!=="string"||!/^[a-f0-9]{64}$/.test(fp)) ||
        typeof body.captureId!=="string"||!/^[a-f0-9-]{36}$/i.test(body.captureId) ||
        (body.accountPolicy!==undefined&&!PORTAL_ACCOUNT_POLICIES.includes(body.accountPolicy as PortalAccountPolicy))) {
      throw new PortalCoverageError(400,"Invalid typed portal playbook draft");
    }
    const accountPolicy:PortalAccountPolicy=body.accountPolicy===undefined?"human_only":body.accountPolicy;
    // The change summary is the audit trail of the draft, so a non-default policy is written into it.
    const policyNote=accountPolicy==="human_only"?"":` [account policy: ${accountPolicy}]`;
    const changeSummary=body.changeSummary.trim()+policyNote;
    if(changeSummary.length>500)throw new PortalCoverageError(400,"Invalid typed portal playbook draft");
    const profile = await queryOne<{origin:string;route_prefix:string}>(`SELECT origin,route_prefix FROM portal_profiles WHERE id=$1::uuid AND status<>'retired'`,[params.id]);
    if(!profile)throw new PortalCoverageError(404,"Portal profile not found or retired");
    const generic=body.behaviors.includes("generic_form_apply_v1");
    if (generic && (body.behaviors.length!==1 || accountPolicy!=="human_only" ||
        profile.route_prefix==="/" || !genericPreparationOrigins().includes(profile.origin)))
      throw new PortalCoverageError(400,"Generic preparation requires a configured tenant, human account control and a separate write playbook");
    if(body.behaviors.includes(EMBEDDED_GREENHOUSE_BEHAVIOR) && !embeddedGreenhousePlaybookAllowed({
      origin:profile.origin,routePrefix:profile.route_prefix,behaviors:body.behaviors,
      stepFingerprints:body.stepFingerprints,accountPolicy}))
      throw new PortalCoverageError(400,"Embedded Greenhouse requires the supported employer scope, generic form inspection, human-only accounts and one reviewed fingerprint");
    const capture=await queryOne<{step_form_fingerprints:string[]}>(`SELECT step_form_fingerprints FROM portal_step_fingerprint_captures
      WHERE id=$3::uuid AND ($4::boolean IS FALSE OR (submitted_by<>reviewed_by AND reviewed_at IS NOT NULL)) AND source IN ('synthetic_sandbox','attended_capture') AND status='approved' AND origin=$1 AND route_prefix=$2`,[profile.origin,profile.route_prefix,body.captureId,generic]);
    if(!capture||JSON.stringify(capture.step_form_fingerprints)!==JSON.stringify(body.stepFingerprints))throw new PortalCoverageError(409,"Bind drafts to an approved capture for this exact origin and route scope");
    const result = await queryOne<{id:string;version:number}>(`INSERT INTO portal_playbook_versions(profile_id,version,behaviors,step_form_fingerprints,capture_id,change_summary,created_by,account_policy)
      SELECT p.id,COALESCE(max(b.version),0)+1,$2::text[],$3::text[],$4::uuid,$5,$6::uuid,$7::text
      FROM portal_profiles p LEFT JOIN portal_playbook_versions b ON b.profile_id=p.id
      WHERE p.id=$1::uuid AND p.status<>'retired' GROUP BY p.id RETURNING id,version`,
      [params.id,body.behaviors,body.stepFingerprints,body.captureId,changeSummary,context.user.id,accountPolicy]);
    if (!result) throw new PortalCoverageError(404,"Portal profile not found or retired");
    return NextResponse.json({ playbook: result }, { status: 201 });
  } catch (error) {
    const status = error instanceof PortalCoverageError ? error.status : 409;
    return NextResponse.json({ error: error instanceof PortalCoverageError ? error.message : "Could not create playbook" }, { status });
  }
}

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const { context, response } = await requireCurrentUser(["admin"]);
  if (response) return response;
  try {
    assertPortalCoverageSameOrigin(request);
    const body = await readPortalCoverageJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(k => k !== "playbookId") ||
        typeof body.playbookId !== "string" || !/^[a-f0-9-]{36}$/i.test(body.playbookId)) throw new PortalCoverageError(400,"Invalid playbook approval");
    const embedded = await queryOne<{origin:string;route_prefix:string;behaviors:string[];step_form_fingerprints:string[];account_policy:string;reviewed_capture:boolean}>(
      `SELECT p.origin,p.route_prefix,b.behaviors,b.step_form_fingerprints,b.account_policy,
        EXISTS(SELECT 1 FROM portal_step_fingerprint_captures c WHERE c.id=b.capture_id
          AND c.status='approved' AND c.source IN ('synthetic_sandbox','attended_capture')
          AND c.origin=p.origin AND c.route_prefix=p.route_prefix AND c.step_form_fingerprints=b.step_form_fingerprints) AS reviewed_capture
        FROM portal_playbook_versions b JOIN portal_profiles p ON p.id=b.profile_id
        WHERE p.id=$1::uuid AND b.id=$2::uuid AND b.status='draft' AND $3=ANY(b.behaviors)`,
      [params.id,body.playbookId,EMBEDDED_GREENHOUSE_BEHAVIOR]);
    if (embedded && (!embedded.reviewed_capture || !embeddedGreenhousePlaybookAllowed({origin:embedded.origin,
      routePrefix:embedded.route_prefix,behaviors:embedded.behaviors,stepFingerprints:embedded.step_form_fingerprints,accountPolicy:embedded.account_policy})))
      throw new PortalCoverageError(409,"Embedded Greenhouse draft does not have the required reviewed scope and fingerprint");
    const approved = await queryOne(`WITH candidate AS MATERIALIZED (
        SELECT b.id,b.profile_id,b.version FROM portal_playbook_versions b JOIN portal_profiles p ON p.id=b.profile_id
         WHERE p.id=$1::uuid AND b.id=$2::uuid AND p.status<>'retired' AND b.status='draft'
           AND (NOT ('generic_form_apply_v1'=ANY(b.behaviors)) OR
              (b.behaviors=ARRAY['generic_form_apply_v1'] AND b.created_by<>$3::uuid AND b.account_policy='human_only'
               AND p.origin=ANY($4::text[]) AND p.route_prefix<>'/' AND EXISTS(
                 SELECT FROM portal_step_fingerprint_captures c WHERE c.id=b.capture_id AND c.origin=p.origin
                   AND c.route_prefix=p.route_prefix AND c.status='approved' AND c.submitted_by<>c.reviewed_by
                   AND c.reviewed_at IS NOT NULL AND c.step_form_fingerprints=b.step_form_fingerprints)))
           AND cardinality(b.step_form_fingerprints) BETWEEN 1 AND 20 AND b.capture_id IS NOT NULL
      ), retired AS (
        UPDATE portal_playbook_versions b SET status='retired'
         WHERE b.profile_id=$1::uuid AND b.status='approved' AND b.id<>$2::uuid AND EXISTS(SELECT 1 FROM candidate) RETURNING b.id
      ), promoted AS (
        UPDATE portal_playbook_versions b SET status='approved',approved_by=$3::uuid,approved_at=now()
          FROM candidate c WHERE b.id=c.id RETURNING b.id,b.profile_id,b.version
      ), current_profile AS (
        UPDATE portal_profiles p SET status='approved',active_playbook_version=b.version,approved_by=$3::uuid,approved_at=now(),updated_at=now()
          FROM promoted b WHERE p.id=b.profile_id RETURNING p.id
      ) SELECT id FROM current_profile`,[params.id,body.playbookId,context.user.id,genericPreparationOrigins()]);
    if (!approved) throw new PortalCoverageError(404,"Check draft, approved steps and independent reviewer for generic preparation");
    return NextResponse.json({ approved: true });
  } catch (error) {
    const status = error instanceof PortalCoverageError ? error.status : 409;
    return NextResponse.json({ error: error instanceof PortalCoverageError ? error.message : "Could not approve playbook" }, { status });
  }
}
