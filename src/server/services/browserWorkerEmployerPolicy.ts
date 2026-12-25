import { PUBLIC_PREPARATION, publicPostingOrigin, publicHostPattern, reservedHostPattern } from "@/lib/publicPosting";
import { restrictedBoardPattern } from "./portalAccessPolicy";
import { isAutomationEffectiveCached } from "./automationControls";
import { validatePortalTenantScope } from "./portalRouteScope";
import { employerAccountSiteMatchesHost } from "./employerAccountSites";
import { BROWSER_QUEUE_JOB_URL_SQL, MANUAL_QUEUE_JOB_URL_SQL, browserQueueJobUrl } from "@/lib/browserWorkerQueuePosting";

export interface EmployerBrowserPolicy {
  origin: string;
  receiptUrl: string;
  submitLabel: string;
  confirmationHeading: string;
  referenceLabel: string;
  postingLinkLabel: string;
  submitUrl?: string;
  singlePageSubmit?: true;
}
const restrictedBoardHost = new RegExp(restrictedBoardPattern, "i");
export const LINKEDIN_ORIGIN = "https://www.linkedin.com";
interface LinkedInPolicy {
  kind: "linkedin_easy_apply";
  origin: typeof LINKEDIN_ORIGIN;
  receiptUrl: string;
  submitLabel: "Submit application";
}
const atsPortals = ["greenhouse","lever","ashby","workday","paycom","paylocity","icims","ultipro","adp","generic","linkedin","public"] as const;
export type AtsPortal = typeof atsPortals[number];
export const isAtsPortal = (value: unknown): value is AtsPortal => atsPortals.includes(value as AtsPortal);
export interface AtsPreparationPolicy {
  kind: "ats_preparation";
  origin: string;
  portal: AtsPortal;
  jobUrl: string;
  receiptUrl?: never;
}
// jobUrls is server-side configuration. Never include it in a pinned policy or worker claim.
interface AtsPreparationSite { kind: "ats_preparation"; origin: string; portal: AtsPortal; jobUrls?: string[]; allPostings?: true }
export type BrowserSubmissionPolicy = EmployerBrowserPolicy | LinkedInPolicy | AtsPreparationPolicy;

// Preparation may be enabled independently of final submission. Older worker
// versions still request browser grants, so the server must default-deny them.
export function automatedFinalActionEnabled() {
  return process.env.AI_APPLY_AUTOMATED_FINAL_ACTION_ENABLED === "true";
}

export function linkedInBrowserEnabled() {
  return process.env.BROWSER_WORKER_QUEUE_ENABLED === "true" && process.env.AI_APPLY_QUEUE_ENABLED === "true" &&
    process.env.AI_APPLY_SUBMISSION_ENABLED === "true" && process.env.AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED === "true" &&
    process.env.AI_APPLY_LINKEDIN_PLATFORM_AUTHORIZED === "true";
}

export function parseBrowserPolicy(value: unknown, jobUrl: string | undefined): BrowserSubmissionPolicy | null {
  if (value && typeof value === "object" && "kind" in value) {
    const p = value as Record<string, unknown>;
    if (p.kind === "ats_preparation") {
      if (p.portal === "public") {
        if (!jobUrl || p.jobUrl !== jobUrl || Object.keys(p).length !== 4 || typeof p.origin !== "string" ||
            publicPostingOrigin(jobUrl) !== p.origin || restrictedBoardHost.test(new URL(jobUrl).hostname)) return null;
        return {kind:"ats_preparation",portal:"public",origin:p.origin,jobUrl};
      }
      const site = parseAtsPreparationSite({ kind:p.kind, origin:p.origin, portal:p.portal });
      if (!site || !jobUrl || p.jobUrl !== jobUrl || Object.keys(p).length !== 4 ||
          (site.portal === "linkedin" && browserQueueJobUrl(jobUrl) !== jobUrl) || !exactAtsJobUrl(jobUrl, site.origin)) return null;
      return { ...site, jobUrl };
    }
    if (p.kind !== "linkedin_easy_apply" || p.origin !== LINKEDIN_ORIGIN || p.submitLabel !== "Submit application" ||
        !jobUrl || browserQueueJobUrl(jobUrl) !== jobUrl || p.receiptUrl !== jobUrl || Object.keys(p).length !== 4) return null;
    return { kind:"linkedin_easy_apply", origin:LINKEDIN_ORIGIN, receiptUrl:jobUrl, submitLabel:"Submit application" };
  }
  return parseEmployerPolicy(value);
}
const labels = ["submitLabel", "confirmationHeading", "referenceLabel", "postingLinkLabel"] as const;

function atsPortalMatchesOrigin(portal: AtsPortal, hostname: string): boolean {
  switch (portal) {
    case "public": return false; // Dynamic claims only, never an explicit site.
    case "linkedin": return hostname === "www.linkedin.com";
    case "generic": return !/(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|myworkdaysite\.com|paycomonline\.net|paylocity\.com|icims\.com|ultipro\.com|adp\.com)$/.test(hostname);
    case "greenhouse": return ["boards.greenhouse.io", "job-boards.greenhouse.io", "boards.eu.greenhouse.io", "job-boards.eu.greenhouse.io"].includes(hostname);
    case "lever": return ["jobs.lever.co", "jobs.eu.lever.co"].includes(hostname);
    case "ashby": return hostname === "jobs.ashbyhq.com";
    case "workday": return /^(?:[a-z0-9-]+\.)+(?:wd[0-9]+\.)?(?:myworkdayjobs|myworkdaysite)\.com$/.test(hostname);
    case "paycom": return hostname === "www.paycomonline.net";
    case "paylocity": return hostname === "recruiting.paylocity.com";
    case "icims": case "ultipro": case "adp": return employerAccountSiteMatchesHost(portal, hostname);
  }
}

function parseAtsPreparationSite(value: unknown): AtsPreparationSite | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const p = value as Record<string, unknown>;
  const origin = p.portal === "linkedin" && p.origin === LINKEDIN_ORIGIN ? LINKEDIN_ORIGIN : employerBrowserOrigin(p.origin);
  if (p.kind !== "ats_preparation" || !origin || !isAtsPortal(p.portal) ||
      Object.keys(p).some(key => !["kind","origin","portal"].includes(key)) ||
      !atsPortalMatchesOrigin(p.portal as AtsPortal, new URL(origin).hostname)) return null;
  return { kind:"ats_preparation", origin, portal:p.portal as AtsPortal };
}

function exactAtsJobUrl(value: string, origin: string): boolean {
  if (value.length > 2048 || /[\s\p{Cc}\p{Cf}#\\]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return url.href === value && url.origin === origin && !url.username && !url.password &&
      url.pathname !== "/" && !url.hash;
  } catch { return false; }
}

export function employerBrowserOrigin(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 253) return null;
  try {
    const url = new URL(value);
    if (url.origin !== value || url.protocol !== "https:" || url.port ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname) ||
        restrictedBoardHost.test(url.hostname) ||
        /\.(?:localhost|local|internal)$/.test(url.hostname)) return null;
    return url.origin;
  } catch { return null; }
}

export function parseEmployerPolicy(value: unknown): EmployerBrowserPolicy | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const p = value as Record<string, unknown>;
  const origin = employerBrowserOrigin(p.origin);
  if (!origin || Object.keys(p).some(key => !["origin","receiptUrl","submitUrl","singlePageSubmit",...labels].includes(key)) ||
      ("singlePageSubmit" in p && p.singlePageSubmit !== true) || typeof p.receiptUrl !== "string" ||
      !p.receiptUrl.startsWith(origin + "/") || p.receiptUrl.length > 2048 ||
      labels.some(k => typeof p[k] !== "string" || !(p[k] as string).trim() || (p[k] as string).trim().replace(/\s+/g," ") !== p[k] ||
        (p[k] as string).length > 160 || /[\p{Cc}\p{Cf}]/u.test(p[k] as string)) ||
      !/^(?:submit application|submit my application|send application)$/i.test(p.submitLabel as string)) return null;
  try {
    if (p.submitUrl !== undefined) {
      if (typeof p.submitUrl !== "string" || p.submitUrl.length > 2048 || !p.submitUrl.startsWith(origin + "/")) return null;
      const target = new URL(p.submitUrl);
      if (target.href !== p.submitUrl || target.origin !== origin || target.hash) return null;
    }
    const url = new URL(p.receiptUrl);
    if (url.href !== p.receiptUrl || url.origin !== origin || url.pathname === "/" || url.search || url.hash) return null;
  } catch { return null; }
  return { origin, receiptUrl: p.receiptUrl, submitLabel: p.submitLabel as string, confirmationHeading: p.confirmationHeading as string,
    referenceLabel: p.referenceLabel as string, postingLinkLabel: p.postingLinkLabel as string,
    ...(typeof p.submitUrl === "string" ? { submitUrl: p.submitUrl } : {}), ...(p.singlePageSubmit === true ? {singlePageSubmit:true} : {}) };
}

export function configuredEmployerPolicies(): EmployerBrowserPolicy[] {
  if (process.env.AI_APPLY_QUEUE_ENABLED !== "true" || process.env.AI_APPLY_SUBMISSION_ENABLED !== "true") return [];
  try {
    const list = JSON.parse(process.env.AI_APPLY_BROWSER_SUBMIT_SITES ?? "[]");
    if (!Array.isArray(list) || list.length > 64) return [];
    const policies = list.map(parseEmployerPolicy);
    if (policies.some(p => !p) || new Set(policies.map(p => p!.origin)).size !== policies.length) return [];
    const atsOrigins = new Set(configuredAtsPreparationPolicies().map(site => site.origin));
    return (policies as EmployerBrowserPolicy[]).filter(policy => !atsOrigins.has(policy.origin));
  } catch { return []; }
}

export function configuredAtsPreparationPolicies(): AtsPreparationSite[] {
  if (process.env.BROWSER_WORKER_QUEUE_ENABLED !== "true" || process.env.AI_APPLY_QUEUE_ENABLED !== "true" ||
      process.env.AI_APPLY_ATS_PREPARATION_ENABLED !== "true" ||
      !isAutomationEffectiveCached("ats_preparation")) return [];
  return registeredPreparationSites();
}

function configuredSite(value: unknown): AtsPreparationSite | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { postingPaths, postings, ...raw } = value as Record<string,unknown>;
  if (Object.keys(raw).some(key => key !== "origin" && key !== "portal")) return null;
  const site = parseAtsPreparationSite({ ...raw, kind:"ats_preparation" });
  // A reviewed tenant may accept every posting on its exact Workday host. This
  // is an explicit opt-in and never combines with a posting list.
  if (postings !== undefined) return site && postings === "all" && site.portal === "workday" &&
    postingPaths === undefined ? { ...site, allPostings: true } : null;
  if (!site || postingPaths === undefined) return site;

  // A reviewed set of direct posting paths cannot grant an entire origin. Accept
  // tenant + posting IDs, never prefixes, landing pages or partial requisitions.
  const pathPattern = site.portal === "greenhouse" ? /^\/[A-Za-z0-9_-]+\/jobs\/[1-9][0-9]{0,17}$/ :
    site.portal === "workday" && /^https:\/\/[a-z0-9-]+\.wd[0-9]+\.myworkdayjobs\.com$/.test(site.origin)
      ? /^\/(?:[a-z]{2}-[A-Z]{2}\/)?[A-Za-z0-9_-]+\/job\/(?:[A-Za-z0-9_-]+\/)?[A-Za-z0-9_-]+_[A-Z0-9-]*[0-9]$/ : null;
  if (!pathPattern || !Array.isArray(postingPaths) || !postingPaths.length || postingPaths.length > 64 ||
      new Set(postingPaths).size !== postingPaths.length ||
      postingPaths.some(path => typeof path !== "string" || !pathPattern.test(path) ||
        !exactAtsJobUrl(site.origin+path,site.origin) || !validatePortalTenantScope(site.origin,path))) return null;
  return {...site,jobUrls:postingPaths.map(path => site.origin+path)};
}

// Configuration for the read-only site checker. This is never a routing grant.
export function registeredPreparationSites(): AtsPreparationSite[] {
  try {
    const list = JSON.parse(process.env.AI_APPLY_ATS_PREPARATION_SITES ?? "[]");
    if (!Array.isArray(list) || list.length > 64) return [];
    const sites = list.map(configuredSite);
    if (sites.some(site => !site) || new Set(sites.map(site => site!.origin)).size !== sites.length) return [];
    return sites as AtsPreparationSite[];
  } catch { return []; }
}

export function configuredBrowserRoutePolicies() {
  const ats = configuredAtsPreparationPolicies();
  const atsOrigins = new Set(ats.map(site => site.origin));
  // A preparation-only site takes precedence if a stale submission policy is
  // still configured for the same origin.
  return [...configuredEmployerPolicies().filter(site => !atsOrigins.has(site.origin)), ...ats];
}

export function currentBrowserPolicy(value: unknown, jobUrl: string) {
  const pinned = parseBrowserPolicy(value, jobUrl);
  if (pinned && "kind" in pinned && pinned.kind === "linkedin_easy_apply") return linkedInBrowserEnabled() ? pinned : null;
  if (pinned && "kind" in pinned && pinned.kind === "ats_preparation") {
    const matches = (site: AtsPreparationSite | EmployerBrowserPolicy) =>
      site.origin === pinned.origin && (!("jobUrls" in site) || !!site.jobUrls?.includes(jobUrl));
    if (pinned.portal === "public") return publicPreparationEnabled() &&
      !configuredBrowserRoutePolicies().some(matches) ? pinned : null;
    return configuredAtsPreparationPolicies().some(site => matches(site) && site.portal === pinned.portal) ? pinned : null;
  }
  return pinned && configuredEmployerPolicies().find(p => JSON.stringify(p) === JSON.stringify(pinned));
}

// The original URL is retained for the entire attempt. No resolving a redirect
// into another site's authority. Use the same expression for routing and leasing.
const source = "coalesce(nullif(btrim(j.apply_url),''),btrim(j.source_url))";
export function publicPreparationEnabled() {
  return process.env.AI_APPLY_PUBLIC_HTTPS_PREPARATION === "true" && configuredAtsPreparationPolicies().length > 0;
}

export function preparationCapabilitySql(policy: string) {
  const origin = policy + "->>'origin'";
  return publicPreparationEnabled()
    ? `(CASE WHEN ${policy}->>'portal'='public' THEN '${PUBLIC_PREPARATION}' ELSE ${origin} END)`
    : origin;
}

// The configured jobUrls list contains full, canonical URLs. Membership is a
// string comparison, including the exact tenant and requisition, never a prefix.
function postingScopeSql(site: string, jobUrl: string) {
  return `(${site}->'jobUrls' IS NULL OR jsonb_exists(${site}->'jobUrls',${jobUrl}))`;
}

// Recompute from the saved posting for both routing and leasing. Explicit sites always take precedence.
function publicPolicySql(binding: string) {
  const host = `split_part(${source},'/',3)`;
  const origin = `('https://'||${host})`;
  return `(CASE WHEN ${source} LIKE 'https://%/_%' AND length(${origin})<=253
    AND octet_length(${source})<=2048 AND ${source} !~ '[[:space:][:cntrl:]#]' AND strpos(${source},chr(92))=0
    AND split_part(substr(${source},length(${origin})+2),'?',1)<>''
    AND ${host} COLLATE "C" ~ '${publicHostPattern}' AND ${host} COLLATE "C" !~ '${reservedHostPattern}'
    AND ${host} COLLATE "C" !~ '${restrictedBoardPattern}'
    AND NOT EXISTS (SELECT FROM jsonb_array_elements(${binding}::jsonb) explicit_site
      WHERE explicit_site->>'origin'=${origin} AND ${postingScopeSql("explicit_site",source)})
    THEN jsonb_build_object('kind','ats_preparation','portal','public','origin',${origin},'jobUrl',${source}) END)`;
}

export function employerJobUrlSql(policy: string, postingUrl = source) {
  // A routed posting URL can be any site's, so the LinkedIn entry must not claim it
  // and shadow the sites listed after it.
  const linkedinUrl = postingUrl === source ? BROWSER_QUEUE_JOB_URL_SQL
    : `(CASE WHEN left(${postingUrl},length(${policy}->>'origin')+1)=(${policy}->>'origin')||'/' THEN ${postingUrl} END)`;
  return `(CASE WHEN ${policy}->>'portal'='linkedin' THEN ${linkedinUrl}
     WHEN left(${postingUrl},length(${policy}->>'origin')+1)=(${policy}->>'origin')||'/'
     AND octet_length(${postingUrl}) BETWEEN 1 AND 2048 AND ${postingUrl} !~ '[[:space:][:cntrl:]#]' AND strpos(${postingUrl},chr(92))=0
     AND split_part(substr(${postingUrl},length(${policy}->>'origin')+2),'?',1) <> ''
     AND ((${policy}->>'kind')='ats_preparation' OR ${postingUrl} <> (${policy}->>'receiptUrl'))
     THEN ${postingUrl} END)`;
}

function linkedInPolicySql(jobUrl = BROWSER_QUEUE_JOB_URL_SQL) {
  return `jsonb_build_object('kind','linkedin_easy_apply','origin','${LINKEDIN_ORIGIN}',
    'submitLabel','Submit application','receiptUrl',${jobUrl})`;
}

// `j` is the ticket's posting. An original LinkedIn URL may carry tracking
// parameters; both the receipt and immutable queue snapshot use its canonical ID.
// The public lane reads the saved posting, never a route destination. A caller that
// passes a route URL must say which tickets still use that posting.
export function browserPolicySiteJoin(binding: string, postingUrl = source, allowLinkedInSubmit = true, linkedInCondition = "TRUE",
  publicCondition = postingUrl === source ? "TRUE" : "FALSE") {
  const linkedInUrl = postingUrl === source ? BROWSER_QUEUE_JOB_URL_SQL : postingUrl;
  return `LEFT JOIN LATERAL (
    SELECT CASE WHEN policy->>'kind'='ats_preparation' THEN
      jsonb_build_object('kind','ats_preparation','origin',policy->>'origin','portal',policy->>'portal',
        'jobUrl',${employerJobUrlSql("policy", postingUrl)}) ELSE policy END AS policy
    FROM jsonb_array_elements(${binding}::jsonb) policy WHERE ${employerJobUrlSql("policy", postingUrl)} IS NOT NULL
      AND ${postingScopeSql("policy",postingUrl)}
    ${allowLinkedInSubmit && linkedInBrowserEnabled() ? `UNION ALL SELECT ${linkedInPolicySql(linkedInUrl)} WHERE ${linkedInUrl} IS NOT NULL AND (${linkedInCondition})` : ""}
    ${publicCondition !== "FALSE" && publicPreparationEnabled()
      ? `UNION ALL SELECT ${publicPolicySql(binding)}${publicCondition === "TRUE" ? "" : ` WHERE ${publicCondition}`}` : ""}
    LIMIT 1) site ON true`;
}

export function currentBrowserPolicySql(binding: string) {
  return `(q.browser_policy IN (SELECT CASE WHEN value->>'kind'='ats_preparation' THEN
      jsonb_build_object('kind','ats_preparation','origin',value->>'origin','portal',value->>'portal','jobUrl',q.job_url)
      ELSE value END FROM jsonb_array_elements(${binding}::jsonb) WHERE ${postingScopeSql("value","q.job_url")})
    ${publicPreparationEnabled() ? `OR (q.browser_policy->>'portal'='public' AND q.browser_policy=${publicPolicySql(binding)} AND q.job_url=q.browser_policy->>'jobUrl')` : ""}
    ${linkedInBrowserEnabled() ? `OR (q.job_url=${BROWSER_QUEUE_JOB_URL_SQL} AND q.browser_policy=${linkedInPolicySql()})` : ""})`;
}

export function pinnedJobUrlSql(queue: "q" | "w" = "q") {
  return `(CASE WHEN to_jsonb(${queue})->>'queue_lane'='ai_apply'
    THEN coalesce(${BROWSER_QUEUE_JOB_URL_SQL}, ${employerJobUrlSql(`to_jsonb(${queue})->'browser_policy'`)})
    ELSE ${MANUAL_QUEUE_JOB_URL_SQL} END)`;
}
