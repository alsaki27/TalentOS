import { createHash } from "node:crypto";
import { publicPostingOrigin } from "@/lib/publicPosting";
import { labProfileEnabled } from "./labControlSql";

// Authenticate against the changed row at claim time and the active lease on
// every account operation. A label shared by two active PCs grants nothing.
const reviewedLabSql = (claim: boolean) => `EXISTS (
  SELECT 1 FROM browser_worker_queue_workers lab
  WHERE lab.id=${claim ? "changed.worker_id" : "q.worker_id"} AND lab.credential_hash=${claim ? "$1" : "$2"} AND lab.revoked_at IS NULL
    AND lab.label='Skarion Lab - 1 VM HOST'
    AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_workers other_lab
      WHERE other_lab.id<>lab.id AND other_lab.revoked_at IS NULL
      AND lower(btrim(other_lab.label))=lower(lab.label)))`;
export const reviewedLabWorkerSql = reviewedLabSql(true);
export const reviewedAccountWorkerSql = `(${reviewedLabSql(false)}
  AND ${labProfileEnabled("w", "q.candidate_id")}
  AND q.candidate_id=ANY(w.advertised_candidate_ids)
  AND 'https://www.linkedin.com'=ANY(w.ats_preparation_origins)
  AND cardinality(w.browser_submission_origins)=0
  AND NOT EXISTS (SELECT 1 FROM browser_handoff_tickets t
    WHERE t.request_id=q.id AND t.park_lease_token_hash IS NOT NULL))`;

export type EmployerAccountRoute = Readonly<{
  version: 1;
  kind: "successfactors" | "standard";
  origin: string;
  tenant: string;
  requisition: string;
}>;

// Only an explicitly reviewed, concrete job page can grant account access.
// Standard portals remain on that exact employer origin. The only approved
// cross-origin account service has its own independently verified tenant.
export function validAccountRoute(landing: string | null, route: EmployerAccountRoute) {
  if (!landing || !publicPostingOrigin(landing) || landing.includes("?") ||
      Object.keys(route).length !== 5 || route.version !== 1 ||
      [route.tenant, route.requisition].some(value => !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(value))) return false;
  const url = new URL(landing);
  if (/(^|\.)(?:(?:linkedin|indeed|glassdoor|hiringcafe|successfactors)\.|hiring\.cafe$)/.test(url.hostname)) return false;
  if (route.kind === "standard") return route.origin === url.origin;
  return route.kind === "successfactors" && url.origin === "https://jobs.bunge.com" &&
    route.origin === "https://career5.successfactors.eu" && route.tenant === "Bunge" && route.requisition === "47732";
}

// A database namespace, never a navigable origin. Split the digest to keep
// both labels shorter than the 63-character hostname label limit.
export function accountVaultKey(route: EmployerAccountRoute) {
  const key = createHash("sha256").update(JSON.stringify([route.kind, route.origin, route.tenant])).digest("hex");
  return `https://${key.slice(0, 32)}.${key.slice(32)}.employer-account.invalid`;
}

export function reservedAccountHost(url: URL) {
  return /(?:^|\.)employer-account\.invalid\.?$/i.test(url.hostname);
}

// Exact, reviewed LinkedIn postings only. A pin covers the ticket, candidate,
// job, registered profile version and canonical URL, in that order. Never
// derive a destination from a redirect, a query parameter or a job-board label.
export const reviewedLinkedInEmployers: ReadonlyMap<string, {
  readonly digest: string;
  readonly landingUrl: string | null;
  readonly accountRoute?: EmployerAccountRoute;
}> = new Map([
  ["https://www.linkedin.com/jobs/view/4504513032", {
    digest: "eebe74e8c7ae7f026bf36a3e0884b25df8e028311e613224e30c13db54905da4",
    landingUrl: null, // Inspection only. No permission to prepare a form.
  }],
  ["https://www.linkedin.com/jobs/view/4488424973", {
    digest: "e3645a1709794b4cb0e5a5db29c48dada304775942f675738299c079f668a972",
    landingUrl: "https://jobs.bunge.com/job/Avondale-Operations-Engineering-Trainee-IA-51503-6593/1432087633/",
    accountRoute: { version: 1, origin: "https://career5.successfactors.eu", tenant: "Bunge",
      requisition: "47732", kind: "successfactors" },
  }],
  ["https://www.linkedin.com/jobs/view/4485847703", {
    digest: "8ee9f3eb71c8c90e83f457af5d9d2b82fe84a541082a91e812a944af00e26ba5",
    landingUrl: "https://careers.cargill.com/en/job/-/-/23251/100045697408",
  }],
  ["https://www.linkedin.com/jobs/view/4471171571", {
    digest: "edf4e59fa0ee30d313012513af952c2cff6544e1bd79190fe1764ce022ff53bb",
    landingUrl: "https://parkercareers.ttcportals.com/jobs/18274859-manufacturing-engineer-value-stream-engineer",
  }],
]);
