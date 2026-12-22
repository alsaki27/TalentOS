import { query } from "@/server/db/neon";
import { validatePortalTenantScope } from "./portalRouteScope";
import { EMBEDDED_GREENHOUSE_BEHAVIOR, embeddedGreenhousePlaybookAllowed } from "@/lib/greenhouseEmbeddedPolicy";

export const APPROVED_PORTAL_BEHAVIOR_IDS = [
  "greenhouse_apply_v1", "lever_apply_v1", "ashby_apply_v1", "workday_apply_v1",
  "paycom_apply_v1", "paylocity_apply_v1", "generic_form_inspect_v1", "generic_form_apply_v1", EMBEDDED_GREENHOUSE_BEHAVIOR,
] as const;
export type ApprovedPortalBehaviorId = typeof APPROVED_PORTAL_BEHAVIOR_IDS[number];
export const PORTAL_ACCOUNT_POLICIES = ["human_only", "bot_account_v1"] as const;
export type PortalAccountPolicy = typeof PORTAL_ACCOUNT_POLICIES[number];
const isPortalAccountPolicy = (value: unknown): value is PortalAccountPolicy => PORTAL_ACCOUNT_POLICIES.includes(value as PortalAccountPolicy);

type ProfileRow = {
  profile_id: string; profile_key: string; origin: string; route_prefix: string; profile_status: string;
  active_playbook_version: number | null; playbook_id: string | null; playbook_version: number | null;
  playbook_status: string | null; behaviors: string[] | null; step_form_fingerprints: string[] | null; account_policy:string|null;
  reviewed_capture: boolean;
};
export type PortalProfileResolution =
  | { status: "disabled" }
  | { status: "not_enrolled" }
  | { status: "ambiguous"; origin: string; routePrefix: string }
  | { status: "not_approved"; reasonCode: string; profile: { profileId:string;profileKey:string;origin:string;routePrefix:string;profileStatus:string;playbookId:string|null;playbookVersion:number|null } }
  | { status: "approved"; profile: { profileId:string;profileKey: string; playbookId: string; playbookVersion: number; origin: string; routePrefix: string; behaviors: ApprovedPortalBehaviorId[]; stepFingerprints: string[]; accountPolicy: PortalAccountPolicy } };

/** Resolves an exact saved URL against explicit origin + route-prefix enrollment. */
export async function resolveApprovedPortalProfile(input: {
  jobUrl: string; expectedProfileKey?: string; expectedPlaybookVersion?: number;
}): Promise<PortalProfileResolution> {
  if(process.env.AI_APPLY_PORTAL_PLAYBOOKS_ENABLED!=="true")return {status:"disabled"};
  let url: URL;
  try { url = new URL(input.jobUrl); } catch { return { status: "not_enrolled" }; }
  if (url.href !== input.jobUrl || url.protocol !== "https:" || url.username || url.password || url.hash || url.port) return { status: "not_enrolled" };
  const rows = await query<ProfileRow>(
    `SELECT p.id AS profile_id,p.profile_key,p.origin,p.route_prefix,p.status AS profile_status,
            p.active_playbook_version,b.id AS playbook_id,b.version AS playbook_version,b.status AS playbook_status,
            b.behaviors,b.step_form_fingerprints,b.account_policy,
            EXISTS(SELECT 1 FROM portal_step_fingerprint_captures c WHERE c.id=b.capture_id
              AND c.status='approved' AND c.source IN ('synthetic_sandbox','attended_capture')
              AND c.origin=p.origin AND c.route_prefix=p.route_prefix AND c.step_form_fingerprints=b.step_form_fingerprints) AS reviewed_capture
       FROM portal_profiles p LEFT JOIN portal_playbook_versions b ON b.profile_id=p.id AND b.version=p.active_playbook_version
      WHERE p.origin=$1 AND left($2,length(p.route_prefix))=p.route_prefix
        AND (p.route_prefix='/' OR length($2)=length(p.route_prefix) OR substr($2,length(p.route_prefix)+1,1)='/')
      ORDER BY length(p.route_prefix) DESC`, [url.origin,url.pathname]);
  if (!rows.length) return { status: "not_enrolled" };
  const longest = rows[0].route_prefix.length;
  const matches = rows.filter(row => row.route_prefix.length === longest);
  if (matches.length !== 1) return { status: "ambiguous", origin:url.origin,routePrefix:matches[0].route_prefix };
  const row = matches[0];
  if(!validatePortalTenantScope(url.origin,row.route_prefix))
    return {status:"not_approved",reasonCode:"portal_shared_scope_unverified",profile:{profileId:row.profile_id,profileKey:row.profile_key,origin:row.origin,
      routePrefix:row.route_prefix,profileStatus:row.profile_status,playbookId:row.playbook_id,playbookVersion:row.playbook_version}};
  const accountPolicy = isPortalAccountPolicy(row.account_policy) ? row.account_policy : null;
  const embedded = row.behaviors?.includes(EMBEDDED_GREENHOUSE_BEHAVIOR);
  const reasonCode = row.profile_status !== "approved" ? "portal_profile_not_approved" : row.playbook_status !== "approved" ? "portal_playbook_not_approved" :
    !row.playbook_id || !row.playbook_version || row.playbook_version !== row.active_playbook_version ? "portal_playbook_version_missing" :
    !Array.isArray(row.step_form_fingerprints) || row.step_form_fingerprints.length < 1 || row.step_form_fingerprints.length > 20 ||
      row.step_form_fingerprints.some(fp=>!/^([a-f0-9]{64})$/.test(fp)) ? "portal_playbook_fingerprint_missing" :
    (!accountPolicy || embedded && accountPolicy !== "human_only") ? "portal_playbook_account_policy_unsupported" :
    !Array.isArray(row.behaviors) || row.behaviors.length<1 || row.behaviors.some(id => !APPROVED_PORTAL_BEHAVIOR_IDS.includes(id as ApprovedPortalBehaviorId)) ? "portal_playbook_behavior_unsupported" :
    embedded && (!row.reviewed_capture || row.step_form_fingerprints?.length !== 1) ? "portal_playbook_fingerprint_missing" :
    embedded && !embeddedGreenhousePlaybookAllowed({origin:row.origin,routePrefix:row.route_prefix,behaviors:row.behaviors,
      stepFingerprints:row.step_form_fingerprints!,accountPolicy:accountPolicy!,jobUrl:input.jobUrl}) ? "portal_playbook_behavior_unsupported" :
    (input.expectedProfileKey !== undefined && input.expectedProfileKey !== row.profile_key) ||
      (input.expectedPlaybookVersion !== undefined && input.expectedPlaybookVersion !== row.playbook_version) ? "portal_playbook_version_mismatch" : "";
  if (reasonCode) return { status: "not_approved",reasonCode,profile:{profileId:row.profile_id,profileKey:row.profile_key,origin:row.origin,
    routePrefix:row.route_prefix,profileStatus:row.profile_status,playbookId:row.playbook_id,playbookVersion:row.playbook_version} };
  return { status: "approved", profile: { profileId:row.profile_id,profileKey: row.profile_key,playbookId: row.playbook_id!,playbookVersion: row.playbook_version!,
    origin: row.origin,routePrefix: row.route_prefix,behaviors: row.behaviors as ApprovedPortalBehaviorId[],
    stepFingerprints:row.step_form_fingerprints!,accountPolicy:accountPolicy! } };
}

export function permitsPortalPreparation(portal:string,behaviors:readonly string[],genericAuthorized=false) {
  if (portal==="generic") return genericAuthorized && behaviors.length===1 && behaviors[0]==="generic_form_apply_v1";
  // Public capability and generic inspection are never write permissions.
  return ["greenhouse","lever","ashby","workday","paycom","paylocity"].includes(portal) &&
    behaviors.includes(portal+"_apply_v1");
}

export function permitsPublicPlaybook(profile: {
  origin:string; routePrefix:string; behaviors:string[]; stepFingerprints:string[]; accountPolicy:string;
}, jobUrl:string, materialRead:boolean) {
  if (embeddedGreenhousePlaybookAllowed({ ...profile, jobUrl })) return true;
  return !materialRead && profile.accountPolicy === "human_only" && profile.behaviors.length === 1 &&
    profile.behaviors[0] === "generic_form_inspect_v1";
}

export async function isPinnedPortalPlaybookApproved(input:{profileId:string;profileKey:string;playbookId:string;playbookVersion:number;jobUrl:string;preparationPortal?:string;genericAuthorized?:boolean;embeddedMaterialRead?:boolean}) {
  if (![input.profileId,input.playbookId].every(id=>/^[a-f0-9-]{36}$/i.test(id))) return false;
  const result=await resolveApprovedPortalProfile({jobUrl:input.jobUrl,expectedProfileKey:input.profileKey,expectedPlaybookVersion:input.playbookVersion});
  return result.status==="approved"&&result.profile.profileId===input.profileId&&result.profile.playbookId===input.playbookId &&
    (input.preparationPortal === "public"
      ? permitsPublicPlaybook(result.profile,input.jobUrl,input.embeddedMaterialRead === true)
      : input.preparationPortal===undefined || permitsPortalPreparation(input.preparationPortal,result.profile.behaviors,input.genericAuthorized));
}
