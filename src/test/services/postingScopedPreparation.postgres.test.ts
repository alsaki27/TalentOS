import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  browserPolicySiteJoin, configuredAtsPreparationPolicies, currentBrowserPolicy,
  currentBrowserPolicySql, preparationCapabilitySql,
} from "@/server/services/browserWorkerEmployerPolicy";

vi.mock("@/server/services/automationControls", () => ({ isAutomationEffectiveCached: () => true }));

const localPostgres = process.env.AI_APPLY_PGLITE_PATH;
interface Policy {kind: "ats_preparation"; origin: string; portal: string; jobUrl: string}
let db: {
  query<T>(sql: string, params: unknown[]): Promise<{rows: T[]}>;
  close(): Promise<void>;
};

describe.skipIf(!localPostgres)("scoped ATS dispatch and lease SQL", () => {
  const route = async (jobUrl: string, pinned?: Policy) => {
    const {rows} = await db.query<{policy: Policy; current: boolean; capability: string}>(
      `SELECT site.policy, ${currentBrowserPolicySql("$2")} IS TRUE AS current,
        ${preparationCapabilitySql("site.policy")} AS capability
       FROM (SELECT $1::text AS apply_url,NULL::text AS source_url) j
       ${browserPolicySiteJoin("$2")}
       CROSS JOIN LATERAL (SELECT coalesce($3::jsonb,site.policy) AS browser_policy,j.apply_url AS job_url) q`,
      [jobUrl,JSON.stringify(configuredAtsPreparationPolicies()),pinned ? JSON.stringify(pinned) : null]);
    return rows[0];
  };
  beforeAll(async () => {
    const {PGlite} = createRequire(import.meta.url)(localPostgres!);
    db = new PGlite();
    const raw = readFileSync("wrangler.toml","utf8").match(/^AI_APPLY_ATS_PREPARATION_SITES = '([^']+)'/m)?.[1];
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true");
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED","true");
    vi.stubEnv("AI_APPLY_PUBLIC_HTTPS_PREPARATION","true");
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES",raw!);
  });
  afterAll(async () => { vi.unstubAllEnvs(); await db?.close(); });

  it("does not route or revive board URLs through public HTTPS, including aliases", async () => {
    for (const host of ["uk.indeed.com","www.indeed.co.uk","apply.indeedapply.com","glassdoor.co.in","lnkd.in","www.linkedin.cn"]) {
      const origin = "https://" + host, jobUrl=origin+"/jobs/123";
      const stale: Policy = {kind:"ats_preparation",portal:"public",origin,jobUrl};
      expect(await route(jobUrl,stale)).toMatchObject({policy:null,current:false});
      expect(currentBrowserPolicy(stale,jobUrl)).toBeNull();
      expect(currentBrowserPolicy({...stale,portal:"generic"},jobUrl)).toBeNull();
    }
  });

  it("routes all configured paths, rejects a stale public lease and preserves the original job URL", async () => {
    const config: Array<{origin:string;portal:string;postingPaths?:string[]}> = JSON.parse(process.env.AI_APPLY_ATS_PREPARATION_SITES!);
    let checked = 0;
    for (const site of config) {
      for (const path of site.postingPaths ?? []) {
        const jobUrl = site.origin+path;
        const policy: Policy = {kind:"ats_preparation",origin:site.origin,portal:site.portal,jobUrl};
        expect(await route(jobUrl)).toEqual({policy,current:true,capability:site.origin});
        expect((await route(jobUrl,{...policy,portal:"public"})).current).toBe(false);
        const sibling = jobUrl+"1";
        const inspection = {...policy,portal:"public",jobUrl:sibling};
        expect(await route(sibling)).toEqual({policy:inspection,current:true,capability:"public-https"});
        expect((await route(sibling,{...policy,jobUrl:sibling})).current).toBe(false);
        expect(currentBrowserPolicy(policy,jobUrl)).toEqual(policy);
        expect(currentBrowserPolicy(inspection,sibling)).toEqual(inspection);
        checked++;
      }
    }
    expect(checked).toBe(2);
    for (const site of config.filter(s => s.portal==="workday")) {
      const jobUrl = site.origin+"/site/job/City/Designer_R1";
      const policy: Policy = {kind:"ats_preparation",origin:site.origin,portal:"workday",jobUrl};
      expect(await route(jobUrl)).toEqual({policy,current:true,capability:site.origin});
    }
  },30000);

  it("does not let the LinkedIn entry claim a routed posting URL of a later site", async () => {
    const linkedIn = "https://www.linkedin.com", host = "https://acme.wd1.myworkdayjobs.com";
    const sites = [{kind:"ats_preparation",origin:linkedIn,portal:"linkedin"},{kind:"ats_preparation",origin:host,portal:"workday"}];
    const routed = async (jobUrl: string) => (await db.query<{policy: Policy}>(
      `SELECT site.policy FROM (SELECT $1::text AS routed_url) j ${browserPolicySiteJoin("$2","j.routed_url",false)}`,
      [jobUrl,JSON.stringify(sites)])).rows[0]?.policy;
    vi.stubEnv("AI_APPLY_PUBLIC_HTTPS_PREPARATION","false");
    try {
      for (const [origin,portal,path] of [[host,"workday","/site/job/City/Designer_R1"],[linkedIn,"linkedin","/jobs/view/123"]]) {
        expect(await routed(origin+path)).toEqual({kind:"ats_preparation",origin,portal,jobUrl:origin+path});
      }
    } finally { vi.stubEnv("AI_APPLY_PUBLIC_HTTPS_PREPARATION","true"); }
  });

  it("leaves an incomplete Workday posting inspection-only and existing unscoped sites unchanged", async () => {
    const incomplete="https://acme.wd1.myworkdayjobs.com/site/job/City/Designer_";
    expect((await route(incomplete)).capability).toBe("public-https");
    const host="https://job-boards.greenhouse.io";
    const jobUrl=host+"/acme/jobs/101";
    expect(await route(jobUrl)).toEqual({policy:{kind:"ats_preparation",portal:"greenhouse",origin:host,jobUrl},current:true,capability:host});
    vi.stubEnv("AI_APPLY_PUBLIC_HTTPS_PREPARATION","false");
    try {
      expect((await route(incomplete)).policy).toBeNull();
    } finally { vi.stubEnv("AI_APPLY_PUBLIC_HTTPS_PREPARATION","true"); }
  });
});
