import { query } from "@/server/db/neon";
import type { JourneyDetailValue, JourneyEntry, TicketJourney } from "@/lib/automationJourneyTypes";
import { jobApplicationRouteProjectionSql, jobApplicationRoutesEnabled } from "@/server/services/jobApplicationRouteProjection";

// Read-only. Each source is read in its own try/catch so a missing table (or one
// bad query) only removes that source. Nothing selected here is a secret, an
// email address, a link, an answer or a field value.

const READY_STAGE = "ready_for_application";
const SOURCE_ORDER = [
  "stage_history", "routing", "worker_queue", "live_help", "agent_runs", "agent_suggestions",
  "ticket_events", "account_recovery", "applications",
];

interface PgLikeError { code?: string; message?: string }

function missingRelation(error: unknown, fallback: string): string | null {
  const e = (error ?? {}) as PgLikeError;
  const match = /relation "([^"]+)" does not exist/i.exec(e.message ?? "");
  if (match) return match[1].split(".").pop() ?? match[1];
  return e.code === "42P01" ? fallback : null;
}

const iso = (value: Date | string | null | undefined): string | null => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const SECRET_KEY = /answer|value|password|passcode|secret|token|code|link|url|email|phone|ssn|credential|cookie|body|snapshot|question|note|text/i;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const URL_LIKE = /https?:\/\//i;

/** Keep only scalar, non-sensitive-looking fields of an already-sanitized JSON object. */
export function safeDetail(source: unknown, prefix = ""): Record<string, JourneyDetailValue> {
  const out: Record<string, JourneyDetailValue> = {};
  if (!source || typeof source !== "object" || Array.isArray(source)) return out;
  for (const [key, value] of Object.entries(source as Record<string, unknown>)) {
    if (SECRET_KEY.test(key) && !(/(count|total)$/i.test(key) && typeof value === "number")) continue;
    if (typeof value === "number" || typeof value === "boolean") out[prefix + key] = value;
    else if (typeof value === "string") {
      if (EMAIL.test(value) || URL_LIKE.test(value)) continue;
      out[prefix + key] = value.length > 200 ? `${value.slice(0, 200)}...` : value;
    } else if (value === null) out[prefix + key] = null;
  }
  return out;
}

const cleanText = (value: string | null | undefined): string | null => {
  if (!value) return null;
  if (EMAIL.test(value) || URL_LIKE.test(value)) return "[redacted]";
  return value.length > 200 ? `${value.slice(0, 200)}...` : value;
};
const codeOnly = (value: string | null | undefined): string | null =>
  value && /^[a-z0-9_]{1,100}$/i.test(value) ? value : value ? "[redacted]" : null;
const readable = (value: string) => value.replaceAll("_", " ");
const num = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

type Sink = (entry: Omit<JourneyEntry, "at" | "source"> & { at: Date | string | null }) => void;

export async function getTicketAssignment(applicationId: string): Promise<{ assignedToUserId: string | null } | null> {
  const rows = await query<{ assigned_to_user_id: string | null }>(
    "SELECT assigned_to_user_id FROM applications WHERE id = $1::uuid", [applicationId]);
  return rows[0] ? { assignedToUserId: rows[0].assigned_to_user_id ?? null } : null;
}

async function userNames(ids: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return map;
  try {
    const rows = await query<{ user_id: string; display_name: string | null }>(
      "SELECT user_id, display_name FROM profiles WHERE user_id = ANY($1::uuid[])", [unique]);
    for (const row of rows) if (row.display_name) map.set(row.user_id, row.display_name);
  } catch { /* names are a convenience only */ }
  return map;
}

/** Returns null when the application does not exist. Throws only when `applications` itself cannot be read. */
export async function buildTicketJourney(applicationId: string): Promise<TicketJourney | null> {
  const appRows = await query<{
    id: string; app_number: number | null; candidate_id: string; candidate_name: string | null;
    job_title: string | null; company: string | null; stage: string | null;
    listing_platform_id: string | null; listing_platform_status: string | null; listing_platform_source: string | null;
    application_platform_id: string | null; application_platform_status: string | null;
    source_url: string | null; apply_url: string | null; is_active: boolean | null;
    application_route: TicketJourney["application"]["applicationRoute"];
    applied_at: Date | string | null; ae_applied_at: Date | string | null;
  }>(
    `SELECT a.id, a.app_number, a.candidate_id, c.name AS candidate_name, j.title AS job_title, j.company,
            to_jsonb(j)->>'listing_platform_id' AS listing_platform_id,
            to_jsonb(j)->>'listing_platform_status' AS listing_platform_status,
            to_jsonb(j)->>'listing_platform_source' AS listing_platform_source,
            to_jsonb(j)->>'application_platform_id' AS application_platform_id,
            to_jsonb(j)->>'application_platform_status' AS application_platform_status,
            j.source_url,j.apply_url,j.is_active, ${jobApplicationRouteProjectionSql("j")} AS application_route,
            COALESCE(a.application_stage, a.ae_stage) AS stage, a.applied_at, a.ae_applied_at
       FROM applications a
       LEFT JOIN candidates c ON c.id = a.candidate_id
       LEFT JOIN jobs j ON j.id = a.job_id
      WHERE a.id = $1::uuid`, [applicationId]);
  const app = appRows[0];
  if (!app) return null;

  const missing = new Set<string>();
  const entries: Array<JourneyEntry & { order: number; seq: number }> = [];
  let seq = 0;
  const sinkFor = (source: string): Sink => (entry) => {
    const at = iso(entry.at);
    if (!at) return;
    entries.push({ ...entry, at, source, order: SOURCE_ORDER.indexOf(source), seq: seq++ });
  };
  async function source(name: string, table: string, run: (add: Sink) => Promise<void>) {
    try {
      await run(sinkFor(name));
    } catch (error) {
      const relation = missingRelation(error, table);
      if (relation !== null) missing.add(relation);
      else console.error(`[automation-journey] source ${name} failed (code ${(error as PgLikeError | null)?.code ?? "unknown"})`);
    }
  }

  let reachedReadyAt: string | null = null;
  let appliedEvidenceSource: string | null = null;

  await source("stage_history", "application_stage_history", async (add) => {
    const rows = await query<{
      from_stage: string | null; to_stage: string; changed_at: Date | string;
      changed_by_name: string | null; reason: string | null; source: string | null;
    }>(
      `SELECT from_stage, to_stage, changed_at, changed_by_name, reason, source
         FROM application_stage_history WHERE application_id = $1::uuid
        ORDER BY changed_at, id`, [applicationId]);
    let readyIndex = -1;
    rows.forEach((row, index) => { if (row.to_stage === READY_STAGE) readyIndex = index; });
    if (readyIndex >= 0) reachedReadyAt = iso(rows[readyIndex].changed_at);
    rows.forEach((row, index) => {
      const detail = { fromStage: row.from_stage, toStage: row.to_stage, changedBy: cleanText(row.changed_by_name),
        reason: cleanText(row.reason), source: codeOnly(row.source) };
      if (row.to_stage === "applied") appliedEvidenceSource = codeOnly(row.source);
      if (index === readyIndex) {
        add({ at: row.changed_at, kind: "reached_ready", title: "Reached Ready for AE Application", detail });
      } else if (readyIndex >= 0 && index < readyIndex) {
        add({ at: row.changed_at, kind: "earlier_stage",
          title: `${readable(row.from_stage ?? "new")} to ${readable(row.to_stage)}`, detail });
      } else {
        add({ at: row.changed_at, kind: "stage_change",
          title: `Stage ${readable(row.from_stage ?? "new")} to ${readable(row.to_stage)}`, detail });
      }
    });
  });

  await source("routing", "browser_worker_queue_routing_events", async (add) => {
    const rows = await query<{ reason: string; created_at: Date | string }>(
      `SELECT reason, created_at FROM browser_worker_queue_routing_events
        WHERE application_id = $1::uuid ORDER BY created_at, id`, [applicationId]);
    for (const row of rows) {
      add({ at: row.created_at, kind: "routing_decision", title: `Routing: ${readable(codeOnly(row.reason) ?? "unknown")}`,
        detail: { reason: codeOnly(row.reason) } });
    }
  });
  await source("routing", "browser_worker_queue_handoffs", async (add) => {
    const rows = await query<{ reason: string; created_at: Date | string }>(
      `SELECT reason, created_at FROM browser_worker_queue_handoffs WHERE application_id = $1::uuid`, [applicationId]);
    for (const row of rows) {
      add({ at: row.created_at, kind: "routing_handoff", title: `Handoff requested: ${readable(codeOnly(row.reason) ?? "unknown")}`,
        detail: { reason: codeOnly(row.reason) } });
    }
  });

  await source("worker_queue", "browser_worker_queue_jobs", async (add) => {
    const rows = await query<{
      id: string; status: string; attempt: number; queue_lane: string; worker_label: string | null;
      created_at: Date | string; started_at: Date | string | null; completed_at: Date | string | null;
      result_reason: string | null; missing_question_count: number | string | null;
    }>(
      `SELECT j.id, j.status, j.attempt, j.queue_lane, w.label AS worker_label, j.created_at, j.started_at, j.completed_at,
              j.result->>'reason' AS result_reason,
              CASE WHEN jsonb_typeof(j.result->'missingQuestions') = 'array'
                   THEN jsonb_array_length(j.result->'missingQuestions') END AS missing_question_count
         FROM browser_worker_queue_jobs j
         LEFT JOIN browser_worker_queue_workers w ON w.id = j.worker_id
        WHERE j.application_id = $1::uuid ORDER BY j.created_at, j.id`, [applicationId]);
    rows.forEach((row, index) => {
      const jobRef = `job ${index + 1}`;
      add({ at: row.created_at, kind: "queue_job_created", title: `Queued ${jobRef} (${readable(row.queue_lane)})`,
        detail: { job: jobRef, lane: row.queue_lane, worker: cleanText(row.worker_label), currentStatus: row.status } });
      if (row.started_at) {
        add({ at: row.started_at, kind: "queue_job_started", title: `Worker picked up ${jobRef}`,
          detail: { job: jobRef, worker: cleanText(row.worker_label), attempt: row.attempt } });
      }
      if (row.completed_at) {
        add({ at: row.completed_at, kind: "queue_job_result", title: `${jobRef} ${readable(row.status)}`,
          detail: { job: jobRef, status: row.status, reason: codeOnly(row.result_reason),
            missingQuestionCount: num(row.missing_question_count), attempt: row.attempt } });
      }
    });
  });

  await source("live_help", "browser_handoff_tickets", async (add) => {
    const tickets = await query<{
      id: string; reason: string; status: string; attempt: number; ae_user_id: string | null;
      created_at: Date | string; resolved_at: Date | string | null;
    }>(
      `SELECT t.id, t.reason, t.status, t.attempt, t.ae_user_id, t.created_at, t.resolved_at
         FROM browser_handoff_tickets t JOIN browser_worker_queue_jobs j ON j.id = t.request_id
        WHERE j.application_id = $1::uuid ORDER BY t.created_at, t.id`, [applicationId]);
    if (!tickets.length) return;
    const events = await query<{
      ticket_id: string; actor_type: string; actor_id: string | null; action: string;
      from_status: string | null; to_status: string; created_at: Date | string;
    }>(
      `SELECT e.ticket_id, e.actor_type, e.actor_id, e.action, e.from_status, e.to_status, e.created_at
         FROM browser_handoff_events e WHERE e.ticket_id = ANY($1::uuid[]) ORDER BY e.id`,
      [tickets.map(t => t.id)]).catch((error: unknown) => {
        const relation = missingRelation(error, "browser_handoff_events");
        if (relation === null) throw error;
        missing.add(relation);
        return [];
      });
    const names = await userNames([...tickets.map(t => t.ae_user_id ?? ""), ...events.map(e => e.actor_id ?? "")]);
    const label = new Map(tickets.map((t, i) => [t.id, `help ${i + 1}`]));
    tickets.forEach((row, index) => {
      add({ at: row.created_at, kind: "live_help_ticket", title: `Live help ticket opened: ${readable(codeOnly(row.reason) ?? "unknown")}`,
        detail: { ticket: `help ${index + 1}`, reason: codeOnly(row.reason), status: row.status, attempt: row.attempt,
          ae: row.ae_user_id ? names.get(row.ae_user_id) ?? null : null } });
    });
    for (const event of events) {
      add({ at: event.created_at, kind: "live_help_event", title: `Live help ${readable(event.action)}`,
        detail: { ticket: label.get(event.ticket_id) ?? null, action: event.action, fromStatus: event.from_status,
          toStatus: event.to_status, actorType: event.actor_type,
          actor: event.actor_id ? names.get(event.actor_id) ?? null : null } });
    }
  });

  await source("agent_runs", "ai_apply_agent_runs", async (add) => {
    const rows = await query<{
      automation_id: string; mode: string; outcome: string; confidence: string | number | null;
      latency_ms: number | null; model: string | null; provider: string | null;
      summary: Record<string, unknown> | null; created_at: Date | string;
    }>(
      `SELECT automation_id, mode, outcome, confidence, latency_ms, model, provider, summary, created_at
         FROM ai_apply_agent_runs WHERE application_id = $1::uuid ORDER BY created_at, id`, [applicationId]);
    for (const row of rows) {
      add({ at: row.created_at, kind: "agent_run", title: `Agent ${row.automation_id}: ${readable(row.outcome)}`,
        detail: { automationId: row.automation_id, mode: row.mode, outcome: row.outcome, confidence: num(row.confidence),
          latencyMs: row.latency_ms, model: cleanText(row.model), provider: cleanText(row.provider),
          ...safeDetail(row.summary, "summary.") } });
    }
  });

  await source("agent_suggestions", "ai_apply_agent_suggestions", async (add) => {
    const rows = await query<{
      automation_id: string; kind: string; status: string; decided_by: string | null;
      decided_at: Date | string | null; created_at: Date | string;
    }>(
      `SELECT automation_id, kind, status, decided_by, decided_at, created_at
         FROM ai_apply_agent_suggestions WHERE application_id = $1::uuid ORDER BY created_at, id`, [applicationId]);
    const names = await userNames(rows.map(r => r.decided_by ?? ""));
    for (const row of rows) {
      const decidedBy = row.decided_by ? names.get(row.decided_by) ?? "user" : row.status === "auto_applied" ? "automation" : null;
      add({ at: row.created_at, kind: "agent_suggestion", title: `Suggestion proposed: ${readable(row.kind)}`,
        detail: { automationId: row.automation_id, kind: row.kind, status: row.status } });
      if (row.decided_at) {
        add({ at: row.decided_at, kind: "agent_suggestion_decided", title: `Suggestion ${readable(row.status)}: ${readable(row.kind)}`,
          detail: { automationId: row.automation_id, kind: row.kind, status: row.status, decidedBy } });
      }
    }
  });

  await source("ticket_events", "ai_apply_ticket_events", async (add) => {
    const rows = await query<{
      stage: string; event_type: string; actor_type: string; automation_id: string | null;
      payload: Record<string, unknown> | null; created_at: Date | string;
    }>(
      `SELECT stage, event_type, actor_type, automation_id, payload, created_at
         FROM ai_apply_ticket_events WHERE application_id = $1::uuid ORDER BY created_at, id`, [applicationId]);
    for (const row of rows) {
      add({ at: row.created_at, kind: "ticket_event", title: readable(row.event_type),
        detail: { stage: row.stage, eventType: row.event_type, actorType: row.actor_type, automationId: row.automation_id,
          ...safeDetail(row.payload) } });
    }
  });

  await source("account_recovery", "employer_account_recovery_requests", async (add) => {
    const rows = await query<{
      id: string; kind: string; state: string; failure_reason: string | null; requested_at: Date | string;
    }>(
      `SELECT id, kind, state, failure_reason, requested_at FROM employer_account_recovery_requests
        WHERE application_id = $1::uuid ORDER BY requested_at, id`, [applicationId]);
    if (!rows.length) return;
    rows.forEach((row, index) => {
      add({ at: row.requested_at, kind: "recovery_request", title: `Account recovery requested: ${readable(row.kind)}`,
        detail: { recovery: `recovery ${index + 1}`, kind: row.kind, currentState: row.state, failureReason: codeOnly(row.failure_reason) } });
    });
    const label = new Map(rows.map((r, i) => [r.id, `recovery ${i + 1}`]));
    const events = await query<{ recovery_id: string; actor_type: string; action: string; occurred_at: Date | string }>(
      `SELECT recovery_id, actor_type, action, occurred_at FROM employer_account_recovery_events
        WHERE recovery_id = ANY($1::uuid[]) ORDER BY occurred_at, id`, [rows.map(r => r.id)]).catch((error: unknown) => {
        const relation = missingRelation(error, "employer_account_recovery_events");
        if (relation === null) throw error;
        missing.add(relation);
        return [];
      });
    for (const event of events) {
      add({ at: event.occurred_at, kind: "recovery_state", title: `Account recovery ${readable(event.action)}`,
        detail: { recovery: label.get(event.recovery_id) ?? null, state: event.action, actorType: event.actor_type } });
    }
  });

  // Evidence behind the final applied state: audit metadata keys only, never the proof itself.
  let evidence: { evidenceType: string | null; verificationMethod: string | null; confirmationKind: string | null } | null = null;
  if (app.applied_at || app.ae_applied_at) {
    try {
      const rows = await query<{ evidence_type: string | null; verification_method: string | null; confirmation_kind: string | null }>(
        `SELECT metadata->>'evidenceType' AS evidence_type, metadata->>'verificationMethod' AS verification_method,
                metadata->>'confirmationKind' AS confirmation_kind
           FROM audit_logs
          WHERE entity_type = 'application' AND entity_id::text = $1 AND action = 'application.updated'
            AND metadata->>'stage' = 'applied'
          ORDER BY created_at DESC LIMIT 1`, [applicationId]);
      if (rows[0]) evidence = { evidenceType: codeOnly(rows[0].evidence_type), verificationMethod: codeOnly(rows[0].verification_method),
        confirmationKind: codeOnly(rows[0].confirmation_kind) };
    } catch (error) {
      const relation = missingRelation(error, "audit_logs");
      if (relation !== null) missing.add(relation);
      else console.error(`[automation-journey] source evidence failed (code ${(error as PgLikeError | null)?.code ?? "unknown"})`);
    }
    const add = sinkFor("applications");
    add({ at: app.applied_at ?? app.ae_applied_at, kind: "final_applied", title: "Applied",
      detail: { stage: app.stage, evidenceSource: appliedEvidenceSource, evidenceType: evidence?.evidenceType ?? null,
        verificationMethod: evidence?.verificationMethod ?? null, confirmationKind: evidence?.confirmationKind ?? null } });
  }

  entries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.order - b.order || a.seq - b.seq);
  return {
    application: { id: app.id, appNumber: app.app_number ?? null, candidateId: app.candidate_id,
      candidateName: app.candidate_name ?? null, jobTitle: app.job_title ?? null, company: app.company ?? null,
      listingPlatformId: app.listing_platform_id, listingPlatformStatus: app.listing_platform_status,
      listingPlatformSource: app.listing_platform_source, applicationPlatformId: app.application_platform_id,
      applicationPlatformStatus: app.application_platform_status, sourceUrl: app.source_url, applyUrl: app.apply_url,
      isActive: app.is_active ?? undefined, applicationRoute: app.application_route, applicationRoutesEnabled: jobApplicationRoutesEnabled(),
      stage: app.stage ?? null },
    reachedReadyAt,
    entries: entries.map(({ order: _o, seq: _s, ...entry }) => entry),
    missing: [...missing].sort(),
  };
}
