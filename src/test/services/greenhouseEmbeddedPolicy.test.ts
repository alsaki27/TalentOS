import { afterEach, describe, expect, it, vi } from "vitest";
import { EMBEDDED_GREENHOUSE_BEHAVIOR, embeddedGreenhousePlaybookAllowed, embeddedGreenhousePostingAllowed,
  embeddedGreenhouseScopeAllowed } from "@/lib/greenhouseEmbeddedPolicy";
import { resolveApprovedPortalProfile } from "@/server/services/portalProfileResolver";

const {query}=vi.hoisted(()=>({query:vi.fn()}));
vi.mock("@/server/db/neon",()=>({query}));

const formlabs="https://careers.formlabs.com";
const lucid="https://lucidmotors.com";
const formUrl=`${formlabs}/job/12345/apply/?gh_jid=12345`;
const lucidUrl=`${lucid}/careers/search/23456?gh_jid=23456`;
const behaviors=["generic_form_inspect_v1",EMBEDDED_GREENHOUSE_BEHAVIOR];
const fingerprint="a".repeat(64);
const policy={origin:formlabs,routePrefix:"/job/12345/apply",behaviors,stepFingerprints:[fingerprint],accountPolicy:"human_only",jobUrl:formUrl};

describe("managed embedded Greenhouse policy",()=>{
  afterEach(()=>{query.mockReset();vi.unstubAllEnvs();});
  it("allows only the exact HTTPS posting and its matching Greenhouse ID",()=>{
    expect(embeddedGreenhousePostingAllowed(formUrl)).toBe(true);
    expect(embeddedGreenhousePostingAllowed(lucidUrl)).toBe(true);
    for (const wrong of [formUrl.replace("gh_jid=12345","gh_jid=11111"),formUrl.replace("12345","012345"),
      formUrl.replace("/apply/","/apply"),lucidUrl.replace("?","/?"),formUrl+"&gh_jid=12345",formUrl+"&source=chat",
      formUrl.replace("gh_jid=12345","gh_jid=%31%32%33%34%35"),formUrl+"#details",formUrl.replace("https://","http://"),
      formUrl.replace("https://","https://person@"),formUrl.replace(formlabs,`${formlabs}.example.test`),
      formUrl.replace(formlabs,formlabs+":443"),formUrl.replace(formlabs,lucid),lucidUrl.replace(lucid,formlabs),
      lucidUrl.replace("23456","0")]) expect(embeddedGreenhousePostingAllowed(wrong),wrong).toBe(false);
  });
  it("requires an explicit supported employer scope and both reviewed behaviors",()=>{
    expect(embeddedGreenhouseScopeAllowed(formlabs,"/job/12345/apply")).toBe(true);
    expect(embeddedGreenhouseScopeAllowed(lucid,"/careers/search/23456")).toBe(true);
    for(const prefix of ["/","/job","/jobs","/job/~","/job/12345","/job/abc","/job/12345/apply/"])expect(embeddedGreenhouseScopeAllowed(formlabs,prefix)).toBe(false);
    expect(embeddedGreenhouseScopeAllowed(lucid,"/careers/search")).toBe(false);
    expect(embeddedGreenhousePlaybookAllowed(policy)).toBe(true);
    expect(embeddedGreenhousePlaybookAllowed({...policy,origin:lucid,routePrefix:"/careers/search/23456",jobUrl:lucidUrl})).toBe(true);
    for(const changes of [{behaviors:["generic_form_inspect_v1"]},{behaviors:[EMBEDDED_GREENHOUSE_BEHAVIOR]},
      {behaviors:[...behaviors,"lever_apply_v1"]},{behaviors:[...behaviors,EMBEDDED_GREENHOUSE_BEHAVIOR]},
      {accountPolicy:"bot_account_v1"},{stepFingerprints:[fingerprint,fingerprint]},{stepFingerprints:[]},
      {stepFingerprints:["invalid"]},{origin:"https://other.example.test"},{routePrefix:"/job/43210/apply"},{routePrefix:"/job"},
      {jobUrl:formUrl.replace("gh_jid=12345","gh_jid=43210")}])
      expect(embeddedGreenhousePlaybookAllowed({...policy,...changes}),JSON.stringify(changes)).toBe(false);
  });
  it("does not auto-enroll or infer embedded permission from a generic approval",async()=>{
    const row={profile_id:"profile",profile_key:"fixture",origin:formlabs,route_prefix:"/job/12345/apply",profile_status:"approved",
      active_playbook_version:1,playbook_id:"playbook",playbook_version:1,playbook_status:"approved",
      behaviors:["generic_form_inspect_v1"],step_form_fingerprints:[fingerprint],account_policy:"human_only",reviewed_capture:true};
    vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","false");
    expect(await resolveApprovedPortalProfile({jobUrl:formUrl})).toEqual({status:"disabled"});
    expect(query).not.toHaveBeenCalled();
    vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","true");
    query.mockResolvedValueOnce([]);
    expect(await resolveApprovedPortalProfile({jobUrl:formUrl})).toEqual({status:"not_enrolled"});
    query.mockResolvedValueOnce([row]);
    expect(await resolveApprovedPortalProfile({jobUrl:formUrl})).toMatchObject({status:"approved",profile:{behaviors:["generic_form_inspect_v1"]}});
    query.mockResolvedValueOnce([{...row,behaviors}]);
    expect(await resolveApprovedPortalProfile({jobUrl:formUrl})).toMatchObject({status:"approved",profile:{behaviors}});
    for (const [changes,reasonCode] of [[{profile_status:"pending"},"portal_profile_not_approved"],
      [{playbook_status:"draft"},"portal_playbook_not_approved"],[{reviewed_capture:false},"portal_playbook_fingerprint_missing"],
      [{step_form_fingerprints:[fingerprint,fingerprint]},"portal_playbook_fingerprint_missing"],
      [{account_policy:"bot_account_v1"},"portal_playbook_account_policy_unsupported"]] as const) {
      query.mockResolvedValueOnce([{...row,behaviors,...changes}]);
      expect(await resolveApprovedPortalProfile({jobUrl:formUrl})).toMatchObject({status:"not_approved",reasonCode});
    }
    query.mockResolvedValueOnce([{...row,behaviors}]);
    expect(await resolveApprovedPortalProfile({jobUrl:formUrl.replace("gh_jid=12345","gh_jid=43210")}))
      .toMatchObject({status:"not_approved",reasonCode:"portal_playbook_behavior_unsupported"});
  });
});
