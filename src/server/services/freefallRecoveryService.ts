import { createHash } from "node:crypto";
import { query } from "@/server/db/neon";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import {
  isAiApplyPaused,
  refreshAutomationSnapshot,
} from "./automationControls";
import { isTicketEventRecordingAvailable } from "./aiApplyAgents/ticketEvents";
import {
  BrowserWorkerQueueError,
  leaseHash,
  withQueueLease,
  workerHash,
} from "./browserWorkerQueueService";
import {
  eligibleSql,
  freefallShadowPolicy,
  lockedRows,
  scopeParams,
} from "./freefallShadowService";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hex = /^[a-f0-9]{64}$/;
const handler = "form_refresh_v1";
const model = "freefall-local-text-v1";
const outcomes = [
  "verified",
  "unchanged",
  "stale",
  "paused",
  "unavailable",
] as const;
const hash = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
const exact = (v: Record<string, unknown>, keys: string[]) =>
  Object.keys(v).length === keys.length &&
  keys.every((k) => Object.hasOwn(v, k));
const denied = () =>
  new BrowserWorkerQueueError(
    409,
    "Freefall recovery is unavailable for this lease",
  );

export function freefallRecoveryPolicy(
  raw = process.env.AI_APPLY_FREEFALL_RECOVERY_POLICY,
) {
  try {
    const p = JSON.parse(raw || "null");
    if (
      !p ||
      p.mode !== "recover" ||
      !Array.isArray(p.handlers) ||
      p.handlers.length !== 1 ||
      p.handlers[0] !== handler
    )
      return null;
    const base = freefallShadowPolicy(
      JSON.stringify({
        ...p,
        mode: "shadow",
        handlers: ["greenhouse_school_v1"],
      }),
    );
    return base
      ? { ...base, mode: "recover" as const, handlers: [handler] }
      : null;
  } catch {
    return null;
  }
}
const binding = (request: Request, id: string, attempt: number) =>
  "freefall-recovery:grant:" + hash([id, attempt, leaseHash(request)]);
const key = (phase: string, id: string) =>
  "freefall-recovery:" + phase + ":" + id;

async function enabled() {
  await refreshAutomationSnapshot(true);
  return (
    isAiApplyQueueEnabled() &&
    !(await isAiApplyPaused()) &&
    (await isTicketEventRecordingAvailable())
  );
}

export async function issueFreefallRecoveryGrant(
  request: Request,
  input: unknown,
  id: string,
  lease: string,
) {
  const p = freefallRecoveryPolicy(),
    body = input as Record<string, unknown> | null;
  if (
    !p ||
    request.headers.get("x-talentos-freefall-recovery") !== "1" ||
    body?.maxConcurrentJobs !== 1 ||
    body.atsPreparationOnly !== true ||
    (Array.isArray(body.browserSubmissionOrigins) &&
      body.browserSubmissionOrigins.length)
  )
    return null;
  try {
    if (!(await enabled())) return null;
    const headers = new Headers(request.headers);
    headers.set("x-browser-worker-lease", lease);
    const leased = new Request(request.url, { headers });
    return await withQueueLease(
      leased,
      id,
      async (job) => {
        const rows = await lockedRows<{
          id: string;
          expiresAt: string;
          portal: string;
        }>(
          leased,
          id,
          `WITH ${eligibleSql(true)}, inserted AS (
        INSERT INTO ai_apply_ticket_events(application_id,candidate_id,request_id,stage,event_type,actor_type,actor_id,payload,idempotency_key)
        SELECT application_id,candidate_id,id::text,'worker','freefall_recovery_granted','worker',worker_id,
          jsonb_build_object('mode','recover','model','${model}','handler','${handler}','portal',shadow_portal,'attempt',attempt,'expiresAt',shadow_expiry),$11
        FROM eligible ON CONFLICT DO NOTHING RETURNING id,payload
      ) SELECT id,payload->>'expiresAt' AS "expiresAt",payload->>'portal' AS portal FROM inserted`,
          [
            ...scopeParams(leased, id, p),
            binding(leased, id, job.attempt) + ":" + hash(p),
          ],
        );
        const row = rows[0];
        return row
          ? {
              schema: 1,
              id: row.id,
              requestId: id,
              attempt: job.attempt,
              applicationId: job.application_id,
              candidateId: job.candidate_id,
              jobId: job.job_id,
              profileVersion: job.profile_version,
              workerId: p.workerId,
              portal: row.portal,
              mode: "recover",
              model,
              handler,
              roundLimit: 1,
              expiresAt: new Date(row.expiresAt).toISOString(),
            }
          : null;
      },
      "capture",
    );
  } catch {
    return null;
  }
}

export function parseFreefallRecoveryReport(value: unknown) {
  const b = value as Record<string, unknown> | null;
  if (!b || typeof b.grantId !== "string" || !uuid.test(b.grantId))
    throw new BrowserWorkerQueueError(400, "Invalid recovery report");
  if (
    ["reserve", "authorize"].includes(String(b.phase)) &&
    exact(b, ["grantId", "phase", "fingerprint"]) &&
    typeof b.fingerprint === "string" &&
    hex.test(b.fingerprint)
  )
    return b;
  if (
    b.phase === "record" &&
    exact(b, ["grantId", "phase", "decision", "elapsedMs"]) &&
    ["ready", "unknown", "stale", "paused", "unavailable"].includes(
      String(b.decision),
    ) &&
    Number.isInteger(b.elapsedMs) &&
    Number(b.elapsedMs) >= 0 &&
    Number(b.elapsedMs) <= 3000
  )
    return b;
  if (
    b.phase === "outcome" &&
    exact(b, ["grantId", "phase", "outcome"]) &&
    outcomes.includes(b.outcome as (typeof outcomes)[number])
  )
    return b;
  throw new BrowserWorkerQueueError(400, "Invalid recovery report");
}

export async function reportFreefallRecovery(
  request: Request,
  id: string,
  value: unknown,
) {
  if (!uuid.test(id))
    throw new BrowserWorkerQueueError(400, "Invalid request ID");
  workerHash(request);
  leaseHash(request);
  const b = parseFreefallRecoveryReport(value),
    p = freefallRecoveryPolicy();
  if (b.phase === "record" || b.phase === "outcome")
    return finishRecoveryReport(request, id, b);
  if (!p || !(await enabled())) throw denied();
  return withQueueLease(
    request,
    id,
    async (job) => {
      const phase = String(b.phase);
      // Grant, current policy and normal lease are checked again under the same worker-first locks.
      const prior =
        phase === "reserve"
          ? "true"
          : `EXISTS(SELECT FROM ai_apply_ticket_events e WHERE e.idempotency_key=$14 AND e.payload->>'fingerprint'=$15)
        AND EXISTS(SELECT FROM ai_apply_ticket_events e WHERE e.idempotency_key=$16 AND e.payload->>'decision'='ready' AND e.created_at>clock_timestamp()-interval '5 seconds')
        AND NOT EXISTS(SELECT FROM ai_apply_ticket_events e WHERE e.application_id=q.application_id AND e.event_type='freefall_recovery_authorize' AND e.payload->>'fingerprint'=$15)
        AND (SELECT count(*) FROM ai_apply_ticket_events e WHERE e.application_id=q.application_id AND e.event_type='freefall_recovery_authorize')<2
        AND (SELECT count(*) FROM ai_apply_ticket_events e WHERE e.actor_id=q.worker_id AND e.event_type='freefall_recovery_authorize' AND e.created_at>clock_timestamp()-interval '1 hour')<60`;
      const payload =
        phase === "reserve"
          ? {
              fingerprint: b.fingerprint,
              expiresAt: new Date(Date.now() + 5000).toISOString(),
            }
          : { fingerprint: b.fingerprint, action: "reinspect_form" };
      const rows = await lockedRows<{ id: string }>(
        request,
        id,
        `WITH report_keys AS (
      SELECT $14::text AS reservation_key,$15::text AS fingerprint,$16::text AS record_key,$17::text AS authorization_key
    ), ${eligibleSql(true)}, inserted AS (
      INSERT INTO ai_apply_ticket_events(application_id,candidate_id,request_id,stage,event_type,actor_type,actor_id,payload,idempotency_key)
      SELECT q.application_id,q.candidate_id,q.id::text,'worker',$18,'worker',q.worker_id,$19::jsonb,$13 FROM eligible q
      JOIN ai_apply_ticket_events g ON g.id=$12 AND g.application_id=q.application_id AND g.candidate_id=q.candidate_id
        AND g.request_id=q.id::text AND g.actor_id=q.worker_id AND g.event_type='freefall_recovery_granted' AND g.idempotency_key=$11
      WHERE (g.payload->>'expiresAt')::timestamptz>clock_timestamp() AND ${prior}
      ON CONFLICT DO NOTHING RETURNING id
    ) SELECT id FROM inserted`,
        [
          ...scopeParams(request, id, p),
          binding(request, id, job.attempt) + ":" + hash(p),
          b.grantId,
          key(phase, String(b.grantId)),
          key("reserve", String(b.grantId)),
          b.fingerprint ?? null,
          key("record", String(b.grantId)),
          key("authorize", String(b.grantId)),
          "freefall_recovery_" + phase,
          JSON.stringify(payload),
        ],
      );
      if (!rows.length) throw denied();
      if ((phase === "reserve" || phase === "authorize") && !(await enabled()))
        throw denied();
      return { accepted: true, phase };
    },
    "capture",
  );
}

// Evidence can finish after a pause or policy revocation. This path grants no action.
async function finishRecoveryReport(
  request: Request,
  id: string,
  b: Record<string, unknown>,
) {
  return withQueueLease(
    request,
    id,
    async (job) => {
      const phase = String(b.phase);
      const prerequisite = key(
        phase === "record" ? "reserve" : "authorize",
        String(b.grantId),
      );
      const evidence =
        phase === "record"
          ? { decision: b.decision, elapsedMs: b.elapsedMs }
          : { outcome: b.outcome };
      const rows = await lockedRows<{ identical: boolean }>(
        request,
        id,
        `WITH bound AS MATERIALIZED (
      SELECT q.*,g.id AS grant_id FROM browser_worker_queue_jobs q JOIN browser_worker_queue_workers w ON w.id=q.worker_id
      JOIN ai_apply_ticket_events g ON g.id=$4 AND g.application_id=q.application_id AND g.candidate_id=q.candidate_id
        AND g.request_id=q.id::text AND g.actor_id=w.id AND g.event_type='freefall_recovery_granted' AND g.idempotency_key LIKE $5||':%'
      JOIN ai_apply_ticket_events r ON r.idempotency_key=$6 AND r.application_id=q.application_id AND r.request_id=q.id::text
      WHERE q.id=$1 AND q.status='leased' AND w.credential_hash=$2 AND q.lease_token_hash=$3 AND w.revoked_at IS NULL
        AND q.lease_expires_at>clock_timestamp() AND r.created_at>clock_timestamp()-interval '${phase === "record" ? "10 seconds" : "10 minutes"}'
    ), inserted AS (
      INSERT INTO ai_apply_ticket_events(application_id,candidate_id,request_id,stage,event_type,actor_type,actor_id,payload,idempotency_key)
      SELECT application_id,candidate_id,id::text,'worker',$7,'worker',worker_id,$8::jsonb,$9 FROM bound
      ON CONFLICT DO NOTHING RETURNING id
    ) SELECT true AS identical FROM inserted UNION ALL
      SELECT e.payload=$8::jsonb FROM ai_apply_ticket_events e CROSS JOIN bound WHERE e.idempotency_key=$9 AND NOT EXISTS(SELECT FROM inserted)`,
        [
          id,
          workerHash(request),
          leaseHash(request),
          b.grantId,
          binding(request, id, job.attempt),
          prerequisite,
          "freefall_recovery_" + phase,
          JSON.stringify(evidence),
          key(phase, String(b.grantId)),
        ],
      );
      if (!rows[0]?.identical) throw denied();
      return { accepted: true, phase };
    },
    "capture",
  );
}

export async function readFreefallRecoveryAudit(id: string) {
  if (!uuid.test(id))
    throw new BrowserWorkerQueueError(400, "Invalid request ID");
  return {
    events: await query<{
      event: string;
      at: string;
      decision: string | null;
      outcome: string | null;
      elapsedMs: number | null;
    }>(
      `
    SELECT event_type AS event,created_at AS at,payload->>'decision' AS decision,payload->>'outcome' AS outcome,
      CASE WHEN payload->>'elapsedMs' ~ '^[0-9]{1,4}$' THEN (payload->>'elapsedMs')::int END AS "elapsedMs"
    FROM ai_apply_ticket_events WHERE request_id=$1 AND event_type IN ('freefall_recovery_granted','freefall_recovery_reserve',
      'freefall_recovery_record','freefall_recovery_authorize','freefall_recovery_outcome') ORDER BY created_at,id LIMIT 10`,
      [id],
    ),
  };
}
