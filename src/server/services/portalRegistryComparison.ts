import { queryOne } from "@/server/db/neon";
import { currentBrowserPolicy, parseBrowserPolicy } from "./browserWorkerEmployerPolicy";
import { portalAccessEnabled, portalPermission } from "./portalPermission";
import { permitsPortalPreparation, resolveApprovedPortalProfile } from "./portalProfileResolver";

type Comparison = {
  result:"aligned"|"outside_static"|"unavailable"|"legacy"|"denied"|"mismatch";
  staticMatch:boolean;
  dispatch:false;
};
type Scope = {
  origin:string;jobUrl:string;portal:string;routePrefix:string;profileId:string;
  playbookId:string;playbookVersion:number;routeVersion:number;accessVersion:number;
};
type Request = {
  tickets:readonly string[];after:number;size:number;workerVersion?:number;
  ceiling:readonly string[];compare:(fresh:Readonly<Scope>)=>boolean;
};

// A bounded, stable input list is the cursor snapshot. No queue write, claim,
// credentials, wildcard origin or cache fallback. Results are positional.
export async function compareRegistryPage(input:Request) {
  const {after,size,tickets,ceiling}=input;
  if(!Array.isArray(tickets)||tickets.length>1000||new Set(tickets).size!==tickets.length||
    tickets.some(id=>typeof id!=="string"||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))||
    !Number.isSafeInteger(after)||after<0||after>tickets.length||
    !Number.isSafeInteger(size)||size<1||size>32||!Array.isArray(ceiling)||
    ceiling.some(portal=>!["greenhouse","lever","ashby","workday","paycom","paylocity"].includes(portal))) {
    throw new RangeError("Invalid comparison page");
  }
  const results:Comparison[]=[];
  for(const ticket of tickets.slice(after,after+size)){
    let staticMatch=false;
    const record=(result:Comparison["result"])=>results.push({result,staticMatch,dispatch:false});
    try {
      if(!portalAccessEnabled()){record("denied");continue;}
      const target=await queryOne<{id:string;destination:string;adapter:string}>(`SELECT id,destination,adapter
        FROM ai_apply_portal_grants WHERE application_id=$1 AND revoked_at IS NULL`,[ticket]);
      if(!target){record("denied");continue;}
      const {destination:jobUrl,adapter:portal}=target;
      const origin=new URL(jobUrl).origin;
      const policy={kind:"ats_preparation",origin,portal,jobUrl};
      staticMatch=!!currentBrowserPolicy(policy,jobUrl);
      if(input.workerVersion!==1){record("legacy");continue;}
      if(!ceiling.includes(portal)||!parseBrowserPolicy(policy,jobUrl)){record("denied");continue;}
      const access=await portalPermission(ticket,"prepare");
      if(!access||access.id!==target.id||access.context.url!==jobUrl){record("denied");continue;}
      const resolution=await resolveApprovedPortalProfile({jobUrl});
      if(resolution.status!=="approved"||!permitsPortalPreparation(portal,resolution.profile.behaviors)){
        record("denied");continue;
      }
      const p=resolution.profile;
      const exact=await queryOne<{ok:boolean}>(`SELECT true AS ok FROM ai_apply_portal_grants g
        JOIN portal_profiles t ON t.id=$3 AND t.status='approved' AND t.origin=$4 AND t.route_prefix=$5
        JOIN portal_playbook_versions b ON b.id=$6 AND b.profile_id=t.id AND b.status='approved'
          AND b.version=$7 AND b.version=t.active_playbook_version AND b.approved_by<>b.created_by
          AND (g.adapter||'_apply_v1')=ANY(b.behaviors)
        JOIN portal_step_fingerprint_captures c ON c.id=b.capture_id AND c.status='approved'
          AND c.origin=t.origin AND c.route_prefix=t.route_prefix AND c.reviewed_by<>c.submitted_by
          AND c.step_form_fingerprints=b.step_form_fingerprints AND b.step_form_fingerprints=$8::text[]
        WHERE g.application_id=$1 AND g.id=$2 AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp()
          AND ai_apply_route_issue(g.application_id) IS NULL`,
        [ticket,target.id,p.profileId,origin,p.routePrefix,p.playbookId,p.playbookVersion,p.stepFingerprints]);
      if(!exact?.ok){record("denied");continue;}
      const matches=input.compare(Object.freeze({origin,jobUrl,portal,routePrefix:p.routePrefix,profileId:p.profileId,
        playbookId:p.playbookId,playbookVersion:p.playbookVersion,routeVersion:access.context.routeVersion,
        accessVersion:access.context.policyVersion}));
      record(matches===true?(staticMatch?"aligned":"outside_static"):"mismatch");
    } catch {record("unavailable");}
  }
  return {results,next:after+size<tickets.length?after+size:null};
}
