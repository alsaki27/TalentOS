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
export const LINKEDIN_ORIGIN = "https://www.linkedin.com";
interface LinkedInPolicy {
  kind: "linkedin_easy_apply";
  origin: typeof LINKEDIN_ORIGIN;
  receiptUrl: string;
  submitLabel: "Submit application";
}
export interface EmployerPreparationPolicy {
  kind: "employer_prepare_only";
  origin: string;
}
export type BrowserSubmissionPolicy = EmployerBrowserPolicy | LinkedInPolicy | EmployerPreparationPolicy;

// Preparation may be enabled independently of final submission. Older worker
// versions still request browser grants, so the server must default-deny them.
export function automatedFinalActionEnabled() {
  return process.env.AI_APPLY_AUTOMATED_FINAL_ACTION_ENABLED === "true";
}

export function linkedInBrowserEnabled() {
  return process.env.BROWSER_WORKER_QUEUE_ENABLED === "true" && process.env.AI_APPLY_QUEUE_ENABLED === "true" &&
    process.env.AI_APPLY_SUBMISSION_ENABLED === "true" && process.env.AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED === "true";
}

export function parseBrowserPolicy(value: unknown, jobUrl: string | undefined): BrowserSubmissionPolicy | null {
  if (value && typeof value === "object" && "kind" in value) {
    const p = value as Record<string, unknown>;
    if (p.kind === "employer_prepare_only") {
      const origin = employerBrowserOrigin(p.origin);
      if (!origin || !jobUrl || Object.keys(p).length !== 2) return null;
      try {
        const posting = new URL(jobUrl);
        if (posting.protocol !== "https:" || posting.origin !== origin || posting.pathname === "/" ||
            posting.username || posting.password || posting.hash || posting.href !== jobUrl) return null;
      } catch { return null; }
      return { kind: "employer_prepare_only", origin };
    }
    if (p.kind !== "linkedin_easy_apply" || p.origin !== LINKEDIN_ORIGIN || p.submitLabel !== "Submit application" ||
        !jobUrl || browserQueueJobUrl(jobUrl) !== jobUrl || p.receiptUrl !== jobUrl || Object.keys(p).length !== 4) return null;
    return { kind:"linkedin_easy_apply", origin:LINKEDIN_ORIGIN, receiptUrl:jobUrl, submitLabel:"Submit application" };
  }
  return parseEmployerPolicy(value);
}
const labels = ["submitLabel", "confirmationHeading", "referenceLabel", "postingLinkLabel"] as const;

export function employerBrowserOrigin(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 253) return null;
  try {
    const url = new URL(value);
    if (url.origin !== value || url.protocol !== "https:" || url.port ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname) ||
        /(?:^|\.)(?:linkedin|indeed|glassdoor)\./.test(url.hostname) ||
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
    return policies as EmployerBrowserPolicy[];
  } catch { return []; }
}

export function configuredPreparationPolicies(): EmployerPreparationPolicy[] {
  if (process.env.AI_APPLY_QUEUE_ENABLED !== "true") return [];
  try {
    const list: unknown = JSON.parse(process.env.AI_APPLY_BROWSER_PREPARE_ORIGINS ?? "[]");
    if (!Array.isArray(list) || list.length > 64) return [];
    const origins = list.map(employerBrowserOrigin);
    if (origins.some(origin => !origin) || new Set(origins).size !== origins.length) return [];
    return origins.map(origin => ({ kind: "employer_prepare_only", origin: origin! }));
  } catch { return []; }
}

export function configuredBrowserPolicies(): (EmployerBrowserPolicy | EmployerPreparationPolicy)[] {
  const submitting = configuredEmployerPolicies();
  const preparing = configuredPreparationPolicies();
  // A site has one route policy. Duplicate configuration stops routing.
  if (new Set([...submitting, ...preparing].map(policy => policy.origin)).size !== submitting.length + preparing.length) return [];
  return [...submitting, ...preparing];
}

export function currentBrowserPolicy(value: unknown, jobUrl: string) {
  const pinned = parseBrowserPolicy(value, jobUrl);
  if (pinned && "kind" in pinned) {
    if (pinned.kind === "linkedin_easy_apply") return linkedInBrowserEnabled() ? pinned : null;
    return configuredPreparationPolicies().find(policy => policy.origin === pinned.origin) ?? null;
  }
  return pinned && configuredEmployerPolicies().find(p => JSON.stringify(p) === JSON.stringify(pinned));
}

// The original URL is retained for the entire attempt. No resolving a redirect
// into another site's authority. Use the same expression for routing and leasing.
const source = "coalesce(nullif(btrim(j.apply_url),''),btrim(j.source_url))";
export function employerJobUrlSql(policy: string) {
  return `(CASE WHEN left(${source},length(${policy}->>'origin')+1)=(${policy}->>'origin')||'/'
     AND octet_length(${source}) BETWEEN 1 AND 2048 AND ${source} !~ '[[:space:][:cntrl:]#]' AND strpos(${source},chr(92))=0
     AND split_part(substr(${source},length(${policy}->>'origin')+2),'?',1) <> ''
     AND (NOT (${policy} ? 'receiptUrl') OR ${source} <> (${policy}->>'receiptUrl'))
     THEN ${source} END)`;
}

function linkedInPolicySql() {
  return `jsonb_build_object('kind','linkedin_easy_apply','origin','${LINKEDIN_ORIGIN}',
    'submitLabel','Submit application','receiptUrl',${BROWSER_QUEUE_JOB_URL_SQL})`;
}

// `j` is the ticket's posting. An original LinkedIn URL may carry tracking
// parameters; both the receipt and immutable queue snapshot use its canonical ID.
export function browserPolicySiteJoin(binding: string) {
  return `LEFT JOIN LATERAL (
    SELECT policy FROM jsonb_array_elements(${binding}::jsonb) policy WHERE ${employerJobUrlSql("policy")} IS NOT NULL
    ${linkedInBrowserEnabled() ? `UNION ALL SELECT ${linkedInPolicySql()} WHERE ${BROWSER_QUEUE_JOB_URL_SQL} IS NOT NULL` : ""}
    LIMIT 1) site ON true`;
}

export function currentBrowserPolicySql(binding: string) {
  return `(q.browser_policy IN (SELECT value FROM jsonb_array_elements(${binding}::jsonb))
    ${linkedInBrowserEnabled() ? `OR (q.job_url=${BROWSER_QUEUE_JOB_URL_SQL} AND q.browser_policy=${linkedInPolicySql()})` : ""})`;
}

export function pinnedJobUrlSql(queue: "q" | "w" = "q") {
  return `(CASE WHEN to_jsonb(${queue})->>'queue_lane'='ai_apply'
    THEN coalesce(${BROWSER_QUEUE_JOB_URL_SQL}, ${employerJobUrlSql(`to_jsonb(${queue})->'browser_policy'`)})
    ELSE ${MANUAL_QUEUE_JOB_URL_SQL} END)`;
}
