import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
// The automation controls default off; these tests exercise the feature itself, so turn the dial on.
vi.mock("@/server/services/automationControls", () => ({
  isAutomationEffective: async () => true,
  isAutomationEnabledIgnoringPause: async () => true,
  isAutomationEffectiveCached: () => true,
  isAiApplyPaused: async () => false,
  refreshAutomationSnapshot: async () => undefined,
  dbPilotCandidateIdsCached: () => null,
  dbPilotEnrollmentActiveCached: () => false,
}));
import {
  configuredAtsPreparationPolicies, configuredBrowserRoutePolicies, configuredEmployerPolicies,
  currentBrowserPolicy, linkedInBrowserEnabled, parseBrowserPolicy,
} from "@/server/services/browserWorkerEmployerPolicy";
import { registeredAtsPreparationOrigins, BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";

const greenhouse = "https://job-boards.greenhouse.io";
const lever = "https://jobs.lever.co";
const ashby = "https://jobs.ashbyhq.com";
const workday = "https://acme.wd5.myworkdayjobs.com";
const greenhouseEu = "https://job-boards.eu.greenhouse.io";
const paycom = "https://www.paycomonline.net";
const paylocity = "https://recruiting.paylocity.com";

function enable(sites: unknown) {
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
  vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "true");
  vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", JSON.stringify(sites));
}

afterEach(() => vi.unstubAllEnvs());

describe("preparation-only ATS policy", () => {
  it("limits native preparation to the exact configured postings and preserves other public inspections", () => {
    const path = "/acme/jobs/12345";
    const role = "/site/job/City/Design-Engineer_R-723";
    enable([{origin:greenhouseEu,portal:"greenhouse",postingPaths:[path]},
      {origin:workday,portal:"workday",postingPaths:[role]}]);
    vi.stubEnv("AI_APPLY_PUBLIC_HTTPS_PREPARATION","true");
    expect(registeredAtsPreparationOrigins({atsPreparationOnly:true,atsPreparationOrigins:[greenhouseEu,workday]}))
      .toEqual([greenhouseEu,workday]);
    for (const [origin, portal, allowed] of [[greenhouseEu,"greenhouse",path],[workday,"workday",role]]) {
      const jobUrl = origin+allowed;
      const policy = {kind:"ats_preparation",origin,portal,jobUrl};
      expect(currentBrowserPolicy(policy, jobUrl)).toEqual(policy);
      expect(currentBrowserPolicy({...policy,portal:"public"},jobUrl)).toBeNull();
      expect(parseBrowserPolicy({...policy,postingPaths:[allowed]},jobUrl)).toBeNull();
      for (const other of [jobUrl+"1", jobUrl+"?apply=1", jobUrl+"/apply", origin+"/other/jobs/12345"]) {
        expect(currentBrowserPolicy({...policy,jobUrl:other},other)).toBeNull();
        const inspection = {...policy,jobUrl:other,portal:"public"};
        expect(currentBrowserPolicy(inspection,other)).toEqual(inspection);
      }
      vi.stubEnv("AI_APPLY_PUBLIC_HTTPS_PREPARATION","false");
      expect(currentBrowserPolicy({...policy,portal:"public",jobUrl:jobUrl+"1"},jobUrl+"1")).toBeNull();
      vi.stubEnv("AI_APPLY_PUBLIC_HTTPS_PREPARATION","true");
    }
  });
  it("refuses invalid or missing requisitions, query strings, wildcards and duplicate paths", () => {
    const path = "/site/job/City/Designer_JR172";
    for (const postingPaths of [null,5,path,[],[path,path],[path,null],["/"],["/*"],["/site/job/Designer_"],
      ["/site/job/City/Designer_???/apply"],[path+"?id=42"],["/site/job/../Designer_R42"],["//unrelated.example/jobs/42"]]) {
      enable([{origin:workday,portal:"workday",postingPaths}]);
      expect(configuredAtsPreparationPolicies()).toEqual([]);
    }
    for (const postingPaths of [["/jobs/42"],["/apply/jobs/42"],["/tenant/jobs/0"],["/tenant/jobs/42#anchor"],["/tenant/jobs/42/apply"]]) {
      enable([{origin:greenhouseEu,portal:"greenhouse",postingPaths}]);
      expect(configuredAtsPreparationPolicies()).toEqual([]);
    }
    enable([{origin:lever,portal:"lever",postingPaths:[path]}]);
    expect(configuredAtsPreparationPolicies()).toEqual([]);
  });
  it("validates the deployed posting list and tenant-wide Workday entries", () => {
    const raw = readFileSync("wrangler.toml","utf8").match(/^AI_APPLY_ATS_PREPARATION_SITES = '([^']+)'/m)?.[1];
    const sites: Array<{origin:string;portal:string;postingPaths?:string[]}> = JSON.parse(raw!);
    enable(sites);
    expect(configuredAtsPreparationPolicies()).toHaveLength(sites.length);
    const listed = sites.filter(s => s.portal==="greenhouse" && s.origin===greenhouseEu);
    expect(listed.flatMap(s => s.postingPaths ?? [])).toHaveLength(2);
    for (const {origin,portal,postingPaths} of listed) {
      for (const path of postingPaths!) {
        const jobUrl=origin+path;
        const policy={kind:"ats_preparation",origin,portal,jobUrl};
        expect(currentBrowserPolicy(policy,jobUrl)).toEqual(policy);
        expect(currentBrowserPolicy({...policy,jobUrl:jobUrl+"0"},jobUrl+"0")).toBeNull();
      }
    }
    const tenants = sites.filter(s => s.portal==="workday" && !s.postingPaths);
    expect(tenants).toHaveLength(36);
    for (const {origin,portal} of tenants) {
      const jobUrl=origin+"/site/job/City/Designer_R1";
      const policy={kind:"ats_preparation",origin,portal,jobUrl};
      expect(currentBrowserPolicy(policy,jobUrl)).toEqual(policy);
    }
    const scoped = sites.filter(s => s.portal==="workday" && s.postingPaths);
    expect(scoped).toHaveLength(1);
    for (const {origin,portal,postingPaths} of scoped) {
      expect(postingPaths).toHaveLength(1);
      const jobUrl=origin+postingPaths![0];
      const policy={kind:"ats_preparation",origin,portal,jobUrl};
      expect(currentBrowserPolicy(policy,jobUrl)).toEqual(policy);
      const other=origin+"/site/job/City/Designer_R1";
      expect(currentBrowserPolicy({...policy,jobUrl:other},other)).toBeNull();
    }
    for (const path of ["/Recruiting/Jobs/Details/4751823/Acme/Engineer","/Recruiting/Jobs/Apply/4751823"]) {
      const jobUrl=paylocity+path;
      const policy={kind:"ats_preparation",origin:paylocity,portal:"paylocity",jobUrl};
      expect(currentBrowserPolicy(policy,jobUrl)).toEqual(policy);
    }
    expect(registeredAtsPreparationOrigins({atsPreparationOrigins:[paylocity]})).toEqual([paylocity]);
    const opening=paycom+"/v4/ats/web.php/portal/0123456789ABCDEF0123456789ABCDEF/jobs/351107";
    const paycomPolicy={kind:"ats_preparation",origin:paycom,portal:"paycom",jobUrl:opening};
    expect(currentBrowserPolicy(paycomPolicy,opening)).toEqual(paycomPolicy);
    expect(registeredAtsPreparationOrigins({atsPreparationOrigins:[paycom]})).toEqual([paycom]);
    const unlisted="https://unlisted.wd5.myworkdayjobs.com/site/job/City/Designer_R1";
    expect(currentBrowserPolicy({kind:"ats_preparation",origin:new URL(unlisted).origin,portal:"workday",jobUrl:unlisted},unlisted)).toBeNull();
  });
  it("accepts every-posting scope only as an exact Workday opt-in", () => {
    for (const site of [{origin:workday,portal:"workday",postings:"some"},{origin:workday,portal:"workday",postings:"all",postingPaths:["/site/job/City/Designer_R1"]},
      {origin:greenhouse,portal:"greenhouse",postings:"all"},{origin:lever,portal:"lever",postings:"all"}]) {
      enable([site]);
      expect(configuredAtsPreparationPolicies()).toEqual([]);
    }
    enable([{origin:workday,portal:"workday",postings:"all"}]);
    expect(configuredAtsPreparationPolicies()).toEqual([{kind:"ats_preparation",origin:workday,portal:"workday",allPostings:true}]);
  });
  it("pins unfamiliar forms to a configured destination without relabeling a known portal", () => {
    const origin = "https://careers.example.org";
    const jobUrl = origin + "/positions/12";
    const policy = {kind:"ats_preparation", origin, jobUrl, portal:"generic"};
    enable([{origin,portal:"generic"}]);
    expect(currentBrowserPolicy(policy,jobUrl)).toEqual(policy);
    expect(currentBrowserPolicy(policy,jobUrl+"3")).toBeNull();
    for (const site of [greenhouse,workday,"https://www.linkedin.com","https://127.0.0.1","https://*.example.org"]) {
      enable([{origin:site,portal:"generic"}]);
      expect(configuredAtsPreparationPolicies()).toEqual([]);
    }
    enable([]);
    expect(currentBrowserPolicy(policy,jobUrl)).toBeNull();
  });
  it("accepts only exact configured portal origins and pins the ticket URL", () => {
    enable([
      { portal:"greenhouse", origin:greenhouse }, { portal:"lever", origin:lever },
      { portal:"ashby", origin:ashby }, { portal:"workday", origin:workday },
    ]);
    expect(configuredAtsPreparationPolicies().map(site => site.origin)).toEqual([greenhouse,lever,ashby,workday]);
    const jobUrl = `${greenhouse}/acme/jobs/12345`;
    const policy = { kind:"ats_preparation", origin:greenhouse, portal:"greenhouse", jobUrl };
    expect(parseBrowserPolicy(policy,jobUrl)).toEqual(policy);
    expect(currentBrowserPolicy(policy,jobUrl)).toEqual(policy);
    expect(parseBrowserPolicy(policy,`${greenhouse}/acme/jobs/other`)).toBeNull();
    expect(parseBrowserPolicy({...policy,receiptUrl:jobUrl},jobUrl)).toBeNull();
    expect(parseBrowserPolicy({...policy,jobUrl:`${greenhouse}.evil.example/jobs/12345`},jobUrl)).toBeNull();
    expect(parseBrowserPolicy({...policy,jobUrl:jobUrl+"#apply"},jobUrl+"#apply")).toBeNull();
  });

  it("rejects a portal mapped to another host and unconfigured worker origins", () => {
    enable([{portal:"ashby",origin:greenhouse}]);
    expect(configuredAtsPreparationPolicies()).toEqual([]);
    expect(() => registeredAtsPreparationOrigins({atsPreparationOrigins:[greenhouse]}))
      .toThrowError(BrowserWorkerQueueError);
    enable([{portal:"greenhouse",origin:greenhouse}]);
    expect(registeredAtsPreparationOrigins({atsPreparationOrigins:[greenhouse]})).toEqual([greenhouse]);
    expect(() => registeredAtsPreparationOrigins({atsPreparationOrigins:[lever]}))
      .toThrowError("Invalid ATS preparation origins");
  });

  it("pins Paycom and Paylocity as preparation-only diagnostic origins", () => {
    enable([{portal:"paycom",origin:paycom},{portal:"paylocity",origin:paylocity}]);
    for (const [portal,origin] of [["paycom",paycom],["paylocity",paylocity]]) {
      const jobUrl = `${origin}/jobs/example`;
      const policy = {kind:"ats_preparation",portal,origin,jobUrl};
      expect(currentBrowserPolicy(policy,jobUrl)).toEqual(policy);
      expect(parseBrowserPolicy({...policy,receiptUrl:`${origin}/receipt`},jobUrl)).toBeNull();
      expect(parseBrowserPolicy(policy,`${origin}.evil.example/jobs/example`)).toBeNull();
    }
    enable([{portal:"paycom",origin:"https://paycomonline.net"}]);
    expect(configuredAtsPreparationPolicies()).toEqual([]);
  });

  it("lets a preparation-only site override an old submit-site config", () => {
    enable([{portal:"greenhouse",origin:greenhouse}]);
    vi.stubEnv("AI_APPLY_SUBMISSION_ENABLED", "true");
    vi.stubEnv("AI_APPLY_BROWSER_SUBMIT_SITES", JSON.stringify([{
      origin:greenhouse, receiptUrl:`${greenhouse}/received`, submitLabel:"Submit application",
      confirmationHeading:"Application received", referenceLabel:"Application reference", postingLinkLabel:"Job posting",
    }]));
    expect(configuredEmployerPolicies()).toEqual([]);
    expect(configuredBrowserRoutePolicies()).toEqual([{kind:"ats_preparation",origin:greenhouse,portal:"greenhouse"}]);
  });

  it("keeps LinkedIn browser automation disabled without platform authorization", () => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_SUBMISSION_ENABLED", "true");
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED", "true");
    expect(linkedInBrowserEnabled()).toBe(false);
    vi.stubEnv("AI_APPLY_LINKEDIN_PLATFORM_AUTHORIZED", "true");
    expect(linkedInBrowserEnabled()).toBe(true);
  });
});

it("limits LinkedIn preparation to canonical job IDs without granting submission", () => {
  const origin = "https://www.linkedin.com";
  enable([{origin, portal:"linkedin"}]);
  vi.stubEnv("AI_APPLY_SUBMISSION_ENABLED","false");
  const jobUrl = origin + "/jobs/view/4491329911";
  const policy = {kind:"ats_preparation", origin, portal:"linkedin", jobUrl};
  expect(currentBrowserPolicy(policy,jobUrl)).toEqual(policy);
  expect(linkedInBrowserEnabled()).toBe(false);
  for (const path of ["/feed","/jobs/view/0","/jobs/view/1?redirect=x","/jobs/view/1/apply"]) {
    expect(parseBrowserPolicy({...policy,jobUrl:origin+path},origin+path)).toBeNull();
  }
  expect(parseBrowserPolicy({...policy,portal:"generic"},jobUrl)).toBeNull();
});

it("requires public HTTPS capability on both ends and pins the ticket URL", () => {
  enable([{origin:greenhouse,portal:"greenhouse"}]);
  const origin = "https://hiringcafe.com";
  const jobUrl = origin + "/job/engineer";
  const policy = {kind:"ats_preparation",portal:"public",origin,jobUrl};
  const poll = {atsPreparationOnly:true,atsPreparationOrigins:["public-https"]};
  expect(currentBrowserPolicy(policy,jobUrl)).toBeNull();
  expect(()=>registeredAtsPreparationOrigins(poll)).toThrow();
  vi.stubEnv("AI_APPLY_PUBLIC_HTTPS_PREPARATION","true");
  expect(registeredAtsPreparationOrigins(poll)).toEqual(["public-https"]);
  expect(()=>registeredAtsPreparationOrigins({...poll,atsPreparationOnly:false})).toThrow();
  expect(currentBrowserPolicy(policy,jobUrl)).toEqual(policy);
  expect(currentBrowserPolicy(policy,jobUrl+"2")).toBeNull();
  for (const base of [greenhouse,"http://jobs.org","https://www.linkedin.com","https://foo.internal",
    "https://127.0.0.1","https://foo.local","https://user@foo.org","https://jobs.org:444"]) {
    const url = base + "/job/1";
    expect(currentBrowserPolicy({...policy,origin:base,jobUrl:url},url)).toBeNull();
  }
});
