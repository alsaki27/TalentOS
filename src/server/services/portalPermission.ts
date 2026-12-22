import { queryOne } from "@/server/db/neon";
import { evaluatePortalAccess, scopedBoardPath, type PortalOperation } from "./portalAccessPolicy";
import { jobApplicationRoutesEnabled, jobApplicationRouteJoinSql, applicationRouteUrlSql } from "./jobApplicationRouteProjection";
import { registeredPreparationSites, configuredAtsPreparationPolicies, browserPolicySiteJoin } from "./browserWorkerEmployerPolicy";
import { resolveApprovedPortalProfile } from "./portalProfileResolver";
import { isAiApplyPaused } from "./automationControls";

// No configuration means the existing contract. A malformed setting cannot enable it.
export function requirePortalAccess() {
  const value = process.env.AI_APPLY_PORTAL_ACCESS_V1;
  return value !== undefined && value !== "false";
}
export function portalAccessEnabled() {
  return process.env.AI_APPLY_PORTAL_ACCESS_V1 === "true" && jobApplicationRoutesEnabled();
}

// Releasing a reviewed case is a separate, lower-only pilot control. An
// approved version alone never starts a retry.
export function caseReleaseEnabled() {
  return portalAccessEnabled() && process.env.AI_APPLY_PORTAL_PLAYBOOKS_ENABLED==="true" &&
    process.env.AI_APPLY_VISUAL_CASES_V1==="true" && process.env.AI_APPLY_QUESTION_GROUPS_V1==="true" &&
    process.env.AI_APPLY_CASE_RELEASE_V1==="true";
}

// A separate, explicit mixed lane never advertises global portal-access support.
// Native and employer-account paths retain their existing permission contract.
export function reviewedGenericPreparationEnabled() {
  return !requirePortalAccess() && process.env.AI_APPLY_REVIEWED_GENERIC_FORMS_V1==="true" &&
    jobApplicationRoutesEnabled() && process.env.AI_APPLY_PORTAL_PLAYBOOKS_ENABLED==="true" &&
    process.env.AI_APPLY_GENERIC_FORMS_V1==="true";
}

export function genericPreparationEnabled() {
  return (portalAccessEnabled() || reviewedGenericPreparationEnabled()) && process.env.AI_APPLY_PORTAL_PLAYBOOKS_ENABLED==="true" &&
    process.env.AI_APPLY_GENERIC_FORMS_V1==="true";
}

export function genericPreparationOrigins() {
  return genericPreparationEnabled() ? registeredPreparationSites().filter(s=>s.portal==="generic").map(s=>s.origin) : [];
}

// Older schemas and clients never reference the optional function.
function genericGate(supported=true) {
  return supported && genericPreparationEnabled()
    ? "(g.adapter<>'generic' OR ai_apply_generic_permitted(g.id))" : "g.adapter<>'generic'";
}

type Approval = {
  generic_playbook_id?:string;generic_playbook_version?:number;generic_steps?:string[];generic_employer_name?:string;
  source_url:string; posting_key:string; route_kind:string;
  id:string; application_id:string; candidate_id:string; job_id:string; route_id:string;
  route_version:number|string; destination:string; adapter:string; version:number; tenant:string;
  employer:string; requisition:string; region:string; evidence:string; approved_by:string;
  operations:string[]; expires_at:string|Date; candidate_authorized:boolean;
  source_authorized:boolean; account_consent:boolean;
};

type Pin = {
  id:string; portal_access_id?:string|null; candidate_id:string; job_id:string; job_url:string;
  application_route_id?:string|null; application_route_version?:number|string|null;
  portal_playbook_id?:string|null; portal_playbook_version?:number|null; portal_playbook_required?:boolean;
  browser_policy?: unknown;
};

const active = `g.revoked_at IS NULL AND g.approved_at<=now() AND g.expires_at>clock_timestamp()
    AND g.source_authorized AND g.candidate_authorized
    AND EXISTS (SELECT FROM profiles reviewer WHERE reviewer.user_id=g.approved_by AND reviewer.is_active)`;

// A Glassdoor result may be hosted by a different service. Demand the exact
// accepted observation for the active route, never an intermediate hop or hint.
export function glassdoorEvidenceSql(r:"r"|"application_route") {
  return `(${r}.posting_key NOT LIKE 'glassdoor:%' OR EXISTS(
    SELECT FROM job_application_route_observations o
    WHERE o.id=${r}.last_observation_id AND o.job_id=${r}.job_id AND o.route_id=${r}.id
      AND o.posting_key=${r}.posting_key AND o.route_kind=${r}.route_kind
      AND o.candidate_destination_url IS NOT DISTINCT FROM ${r}.destination_url
      AND o.destination_status='verified' AND o.outcome='accepted'
      AND o.observed_at=${r}.observed_at AND o.observation_method=${r}.observation_method
      AND o.evidence_source=${r}.evidence_source
      AND ((o.evidence_source='background_verifier' AND o.observation_method=CASE WHEN o.route_kind='board_native'
        THEN 'verified_native_form_on_posting' ELSE 'verified_final_main_frame_url' END)
        OR (o.evidence_source='staff_review' AND o.observation_method='staff_review' AND o.actor_user_id IS NOT NULL))
  ))`;
}

// No approval author, internal evidence reference, actor or credential travels to the worker.
export async function portalPermission(applicationId:string, operation:PortalOperation, pin?:Pin) {
  if ((!portalAccessEnabled() && !reviewedGenericPreparationEnabled()) || await isAiApplyPaused()) return null;
  const g = await queryOne<Approval>(`SELECT g.*, r.source_url, r.posting_key, r.route_kind FROM ai_apply_portal_grants g
    JOIN applications a ON a.id=g.application_id AND a.candidate_id=g.candidate_id AND a.job_id=g.job_id
    JOIN job_application_routes r ON r.id=g.route_id AND r.job_id=g.job_id AND r.route_version=g.route_version
      AND r.destination_status='verified' AND r.route_kind IN ('external','direct_site') AND r.destination_url=g.destination
    WHERE g.application_id=$1 AND ${portalAccessEnabled() ? "TRUE" : "g.adapter='generic'"} AND ${active} AND ${genericGate()} AND ${glassdoorEvidenceSql("r")}
      AND ($2::uuid IS NULL OR ai_apply_route_issue(g.application_id,$2::uuid) IS NULL)`,[applicationId,pin?.id ?? null]);
  if (!g || (g.adapter==="generic" && !genericPreparationOrigins().includes(new URL(g.destination).origin))) return null;
  const path=scopedBoardPath(g.source_url,g.posting_key,g.route_kind,true,g.destination);
  if (path && path!=="employer") return null;
  if (pin) {
    const policy = pin.browser_policy as {kind?:unknown; portal?:unknown} | undefined;
    if (pin.portal_access_id!==g.id || pin.candidate_id!==g.candidate_id || pin.job_id!==g.job_id ||
        pin.application_route_id!==g.route_id || String(pin.application_route_version)!==String(g.route_version) ||
        pin.job_url!==g.destination || policy?.kind!=="ats_preparation" || policy.portal!==g.adapter) return null;
  }
  if (g.adapter==="generic" && pin && operation!=="claim" &&
      (!pin.portal_playbook_required || pin.portal_playbook_id!==g.generic_playbook_id ||
       pin.portal_playbook_version!==g.generic_playbook_version)) return null;
  const scope = { region:g.region, routeVersion:Number(g.route_version), tenant:g.tenant, employer:g.employer,
    requisition:g.requisition, url:g.destination };
  const context = {
    enabled:true, paused:false, compatible:true, sensitive:false, authorizedSource:g.source_authorized,
    approvedRoute:true, candidateAuthority:g.candidate_authorized, accountConsent:g.account_consent,
    behavior:"write", policyVersion:g.version, ...scope,
    ...(g.adapter==="generic" && {generic:{jobId:g.job_id,routeId:g.route_id,employerName:g.generic_employer_name,
      playbookId:g.generic_playbook_id,playbookVersion:g.generic_playbook_version,steps:g.generic_steps}}),
    grant:{ status:"approved", version:g.version, purpose:"preparation", evidence:g.evidence, reviewer:g.approved_by,
      expiresAt:new Date(g.expires_at).getTime(), operations:g.operations, ...scope },
  };
  if (evaluatePortalAccess(context,operation).decision!=="allow") return null;
  return { id:g.id, context:{ ...context, grant:{ ...context.grant, evidence:"verified", reviewer:"staff" } } };
}

// Only the exact approved generic write profile enters the mixed lane. A
// native form or a reviewed employer account route must not acquire this gate.
export async function routingPortalPermission(applicationId:string) {
  if (requirePortalAccess()) return {required:true, permission:await portalPermission(applicationId,"request")};
  if (!reviewedGenericPreparationEnabled()) return {required:false, permission:null};
  const sites=configuredAtsPreparationPolicies();
  const url=applicationRouteUrlSql("j","application_route");
  const row=await queryOne<{url:string}>(`SELECT ${url} AS url FROM applications a JOIN jobs j ON j.id=a.job_id
    ${jobApplicationRouteJoinSql()} ${browserPolicySiteJoin("$2",url,false)}
    WHERE a.id=$1 AND application_route.destination_status='verified'
      AND application_route.route_kind IN ('external','direct_site') AND site.policy->>'portal'='generic'`,
    [applicationId,JSON.stringify(sites)]);
  if (!row?.url) return {required:false, permission:null};
  const resolved=await resolveApprovedPortalProfile({jobUrl:row.url});
  if (resolved.status!=="approved" || resolved.profile.behaviors.length!==1 ||
      resolved.profile.behaviors[0]!=="generic_form_apply_v1") return {required:false, permission:null};
  return {required:true, permission:await portalPermission(applicationId,"request")};
}

// All aliases are fixed by the caller. Check again in the same statement as pin or lease.
export function permissionSourceSql(parameter: string, url: string) {
  return `EXISTS (SELECT FROM ai_apply_portal_grants g WHERE g.id=${parameter}::uuid
    AND g.application_id=a.id AND g.candidate_id=a.candidate_id AND g.job_id=a.job_id
    AND g.route_id=application_route.id AND g.route_version=application_route.route_version
    AND g.destination=${url} AND g.adapter=site.policy->>'portal' AND site.policy->>'kind'='ats_preparation'
    AND ${glassdoorEvidenceSql("application_route")} AND ai_apply_route_issue(a.id) IS NULL AND ${active} AND ${genericGate()} FOR SHARE OF g)`;
}

export function permissionClaimSql(supports:boolean,generic=false,reviewedGeneric=false) {
  const unpinned = "(to_jsonb(q)->>'portal_access_id' IS NULL)";
  const mixed=!supports && reviewedGeneric && reviewedGenericPreparationEnabled();
  if (!supports && !mixed) return unpinned;
  if (supports && !portalAccessEnabled()) return "FALSE";
  const granted=`(q.queue_lane='ai_apply' AND q.browser_policy->>'kind'='ats_preparation' AND EXISTS (
    SELECT FROM ai_apply_portal_grants g WHERE g.id=q.portal_access_id AND ${mixed ? "g.adapter='generic' AND" : ""} ${active} AND ${genericGate(generic || mixed)}
    AND g.application_id=q.application_id AND g.candidate_id=q.candidate_id AND g.job_id=q.job_id
    AND g.route_id=q.application_route_id AND g.route_version=q.application_route_version
    AND EXISTS (SELECT FROM job_application_routes r WHERE r.id=g.route_id AND ${glassdoorEvidenceSql("r")})
    AND ai_apply_route_issue(q.application_id,q.id) IS NULL
    AND g.destination=q.job_url AND g.adapter=q.browser_policy->>'portal' AND 'claim'=ANY(g.operations) FOR SHARE OF g))`;
  return mixed ? `(${unpinned} OR ${granted})` : granted;
}
