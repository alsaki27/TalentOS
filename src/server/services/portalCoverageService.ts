import { createHash } from "node:crypto";
import { queryOne } from "@/server/db/neon";
import { BrowserWorkerQueueError, leaseHash, workerHash } from "./browserWorkerQueueService";
import { employerBrowserOrigin } from "./browserWorkerEmployerPolicy";
import { APPROVED_PORTAL_BEHAVIOR_IDS, isPinnedPortalPlaybookApproved, resolveApprovedPortalProfile } from "./portalProfileResolver";
import { recordPortalCaseForQueueJob } from "./portalCoverageCases";
import { sanitizeUnmanagedRouteScope } from "./portalRouteScope";
import { EMBEDDED_GREENHOUSE_BEHAVIOR, embeddedGreenhousePostingAllowed } from "@/lib/greenhouseEmbeddedPolicy";

export const PORTAL_BEHAVIOR_IDS = APPROVED_PORTAL_BEHAVIOR_IDS;
export type PortalBehaviorId = typeof APPROVED_PORTAL_BEHAVIOR_IDS[number];
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
const SAFE_EVIDENCE_TOKEN = /^[a-z0-9_.:-]{1,80}$/;
const sha = (v: string) => createHash("sha256").update(v).digest("hex");

export class PortalCoverageError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

export async function assertPortalWorkerRegistered(request: Request) {
  if(process.env.AI_APPLY_PORTAL_PLAYBOOKS_ENABLED!=="true")throw new BrowserWorkerQueueError(404,"Managed portal playbooks are disabled");
  const credential = workerHash(request);
  const worker = await queryOne(`SELECT 1 FROM browser_worker_queue_workers WHERE credential_hash=$1 AND revoked_at IS NULL`, [credential]);
  if (!worker) throw new BrowserWorkerQueueError(401, "Worker registration did not match");
}

export function normalizeRoutePrefix(value: unknown): string {
  if (typeof value !== "string" || value.length > 501 || !/^\/[A-Za-z0-9._~/-]*$/.test(value) || value.includes("//") || value.includes("..")) {
    throw new PortalCoverageError(400, "Invalid portal route scope");
  }
  if (value !== "/" && value.endsWith("/")) throw new PortalCoverageError(400, "Route scope must not end with a slash");
  return value;
}

export {validatePortalTenantScope} from "./portalRouteScope";

function exactOrigin(value: unknown) {
  const origin = employerBrowserOrigin(value);
  if (!origin || origin !== value) throw new PortalCoverageError(400, "Invalid HTTPS portal origin");
  return origin;
}

export { isPinnedPortalPlaybookApproved };

export function portalCaseIdempotencyKey(input: { origin: string; routePrefix: string; type: string; route: string; control?: string | null; form?: string | null }) {
  return sha([input.origin,input.routePrefix,input.type,input.route,input.control ?? "",input.form ?? ""].join("\0"));
}

function safeEvidence(value: unknown): Record<string, string> {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new BrowserWorkerQueueError(400, "Invalid portal case evidence");
  const input = value as Record<string, unknown>;
  const keys = ["reasonCode","adapterId","routeKind","controlKind","workerVersion"];
  if (Object.keys(input).some(k => !keys.includes(k))) throw new BrowserWorkerQueueError(400, "Invalid portal case evidence");
  const output: Record<string,string> = {};
  for (const [key, item] of Object.entries(input)) {
    if (typeof item !== "string" || !SAFE_EVIDENCE_TOKEN.test(item)) throw new BrowserWorkerQueueError(400, "Invalid portal case evidence");
    output[key] = item;
  }
  return output;
}

/** Authenticates, binds, and deduplicates one worker observation without retaining page/candidate text. */
export async function recordPortalDiscoveryCase(request: Request, input: unknown) {
  if(process.env.AI_APPLY_PORTAL_PLAYBOOKS_ENABLED!=="true")throw new BrowserWorkerQueueError(404,"Managed portal playbooks are disabled");
  const credential = workerHash(request);
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new BrowserWorkerQueueError(400, "Invalid portal case request");
  const body = input as Record<string, unknown>;
  const allowed = ["idempotencyKey","origin","routePrefix","profileKey","applicationId","queueJobId","type",
    "observedRouteFingerprint","observedControlFingerprint","observedFormFingerprint","evidence"];
  if (Object.keys(body).some(k => !allowed.includes(k))) throw new BrowserWorkerQueueError(400, "Invalid portal case request");
  const queueJobId = body.queueJobId;
  if (typeof queueJobId !== "string" || !UUID.test(queueJobId)) throw new BrowserWorkerQueueError(400, "A queue job ID is required");
  const lease = leaseHash(request);
  const queue = await queryOne<{application_id:string;job_url:string;portal_profile_id:string|null;portal_profile_key:string|null;portal_playbook_id:string|null;portal_playbook_version:number|null;route_prefix:string|null}>(
    `SELECT q.application_id,q.job_url,q.portal_profile_id,q.portal_profile_key,q.portal_playbook_id,q.portal_playbook_version,p.route_prefix
       FROM browser_worker_queue_jobs q JOIN browser_worker_queue_workers w ON w.id=q.worker_id
       LEFT JOIN portal_profiles p ON p.id=q.portal_profile_id
      WHERE q.id=$1::uuid AND w.credential_hash=$2 AND w.revoked_at IS NULL AND q.status='leased'
        AND q.lease_token_hash=$3 AND q.lease_expires_at>now()`, [queueJobId,credential,lease]);
  if (!queue) throw new BrowserWorkerQueueError(409, "Queue lease is not current");
  let saved: URL;
  try { saved = new URL(queue.job_url); } catch { throw new BrowserWorkerQueueError(409, "Saved job URL is invalid"); }
  const origin = exactOrigin(saved.origin);
  if (body.origin !== origin) throw new BrowserWorkerQueueError(409, "Portal case origin does not match the saved job URL");
  const evidence = safeEvidence(body.evidence);
  const embeddedObservation = !queue.route_prefix && evidence.adapterId === EMBEDDED_GREENHOUSE_BEHAVIOR;
  if (embeddedObservation && !embeddedGreenhousePostingAllowed(queue.job_url))
    throw new BrowserWorkerQueueError(409, "Embedded Greenhouse observation does not match the saved job URL");
  // The reviewed embedded fingerprint binds the public posting ID, so enroll that exact path.
  // Preserve the existing grouped scope for generic observations and older workers.
  const routePrefix = queue.route_prefix ?? (embeddedObservation ? saved.pathname.replace(/\/$/,"") : sanitizeUnmanagedRouteScope(saved.pathname));
  if (body.routePrefix !== undefined && body.routePrefix !== routePrefix) throw new BrowserWorkerQueueError(409, "Portal route scope does not match the queue lease");
  if (body.applicationId !== undefined && body.applicationId !== queue.application_id) throw new BrowserWorkerQueueError(409, "Portal case application does not match the queue lease");
  if (body.profileKey !== undefined && body.profileKey !== queue.portal_profile_key) throw new BrowserWorkerQueueError(409, "Portal profile does not match the queue lease");
  const type = body.type;
  const expectedType = queue.portal_profile_id ? "profile_drift" : "novel_route";
  if (type !== expectedType) throw new BrowserWorkerQueueError(409, "Portal case type does not match the pinned playbook");
  const caseType = type as "profile_drift"|"novel_route";
  const route = body.observedRouteFingerprint, control = body.observedControlFingerprint ?? null, form = body.observedFormFingerprint ?? null;
  if (typeof route !== "string" || !HASH.test(route) || (control !== null && (typeof control !== "string" || !HASH.test(control))) ||
      (form !== null && (typeof form !== "string" || !HASH.test(form)))) {
    throw new BrowserWorkerQueueError(400, "Invalid portal fingerprints");
  }
  const key = portalCaseIdempotencyKey({ origin,routePrefix,type:caseType,route,control:control as string|null,form:form as string|null });
  if (body.idempotencyKey !== undefined && body.idempotencyKey !== key) throw new BrowserWorkerQueueError(400, "Invalid portal idempotency key");
  const idempotency = key;
  const reasonCode=evidence.reasonCode;
  if(!reasonCode)throw new BrowserWorkerQueueError(400,"Portal case reason code is required");
  const caseRow=await recordPortalCaseForQueueJob({queueJobId,type:caseType,reasonCode,
    leaseBinding:{workerCredentialHash:credential,leaseTokenHash:lease},
    routePrefix,observedRouteFingerprint:route,observedControlFingerprint:control as string|null,observedFormFingerprint:form as string|null,evidence});
  if (!caseRow) throw new BrowserWorkerQueueError(409,"Portal case could not be recorded for this queue job");
  if (caseRow.idempotency_key !== idempotency) throw new BrowserWorkerQueueError(409,"Portal idempotency scope does not match the queue lease");
  return { caseId: caseRow.id, status: caseRow.status, duplicate: caseRow.duplicate };
}
