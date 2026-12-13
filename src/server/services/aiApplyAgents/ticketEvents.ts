import { isAiApplyAgentId } from "./aiApplyAgentSettings";
import { subscribedAgents } from "./subscriptions";
import { queryOne } from "@/server/db/neon";
import { isAutomationEffective } from "../automationControls";

export type TicketEventActor = "system" | "worker" | "agent" | "ae" | "owner" | "candidate";

export interface TicketEventInput {
  applicationId: string;
  candidateId: string;
  requestId?: string | null;
  stage: string;
  eventType: string;
  actorType: TicketEventActor;
  actorId?: string | null;
  automationId?: string | null;
  /** Stable source identity for replayable events. Never copy this into payload. */
  idempotencyKey?: string | null;
  payload?: Record<string, unknown>;
}

export interface TicketEventSourceInput {
  stage: string;
  eventType: string;
  actorType: TicketEventActor;
  actorId?: string | null;
  automationId?: string | null;
  payload?: Record<string, unknown>;
}

/** Compatible with the callback-scoped transaction handle from server/db/neon. */
export interface TicketEventTransaction {
  query<T = unknown>(text: string, params?: unknown[], opts?: { fullResults?: boolean }): TicketEventQuery<T>;
}

/** Lazy transaction query descriptor accepted by sql().transaction. */
export interface TicketEventQuery<T = unknown> extends PromiseLike<T> {
  readonly __sql: { text: string; params: unknown[]; fullResults: boolean };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CODE = /^[a-z][a-z0-9_:-]{0,99}$/i;
const SENSITIVE_KEY = /password|secret|token|email|phone|address|resume|answer|value|url|link|body|message|content|text|name|quote/i;
const MAX_PAYLOAD_BYTES = 4096;
const TABLE_CHECK_TTL_MS = 5 * 60 * 1000;
let tableCheckAt = 0;
let tableCheckKey = "";
let tableCheckPromise: Promise<boolean> | null = null;
let warnedTableState = false;
let candidateThreadCheckAt = 0;
let candidateThreadCheckKey = "";
let candidateThreadCheckPromise: Promise<boolean> | null = null;
let warnedCandidateThreadTable = false;

/**
 * Event recording is an optional migration-dependent feature. Keep it off until
 * the timeline/outbox/settings migrations are installed. When enabled, cache a
 * safe to_regclass check so older deployments can keep their core writes alive.
 */
export async function isTicketEventRecordingAvailable(): Promise<boolean> {
  if (process.env.AI_APPLY_TICKET_EVENTS_ENABLED !== "true") return false;
  // Environment is the ceiling; the automation control (and pause) is the dial.
  if (!await isAutomationEffective("ai_apply_ticket_events")) return false;
  // Include DATABASE_URL because the local integration suites isolate a schema
  // through its URL search_path; production isolates use one stable URL.
  const cacheKey = process.env.DATABASE_URL ?? process.env.NEON_DATABASE_URL ?? "default";
  if (tableCheckPromise && tableCheckKey === cacheKey && Date.now() - tableCheckAt < TABLE_CHECK_TTL_MS) {
    return tableCheckPromise;
  }
  tableCheckKey = cacheKey;
  tableCheckAt = Date.now();
  tableCheckPromise = (async () => {
    try {
      const row = await queryOne<{ events: string | null; outbox: string | null; settings: string | null;
        idempotencyColumn: boolean; idempotencyIndex: boolean }>(
        `SELECT to_regclass('ai_apply_ticket_events')::text AS events,
                to_regclass('ai_apply_outbox')::text AS outbox,
                to_regclass('ai_apply_agent_settings')::text AS settings,
                EXISTS (SELECT 1 FROM pg_attribute
                         WHERE attrelid=to_regclass('ai_apply_ticket_events')
                           AND attname='idempotency_key' AND NOT attisdropped) AS "idempotencyColumn",
                EXISTS (SELECT 1 FROM pg_index
                         WHERE indexrelid=to_regclass('ai_apply_ticket_events_idempotency_key_idx')
                           AND indrelid=to_regclass('ai_apply_ticket_events')
                           AND indisunique AND indpred IS NOT NULL) AS "idempotencyIndex"`,
      );
      const available = Boolean(row?.events && row.outbox && row.settings && row.idempotencyColumn && row.idempotencyIndex);
      if (!available && !warnedTableState) {
        warnedTableState = true;
        console.error("[AI Apply] Ticket event recording is enabled but required tables are missing; continuing without events.");
      }
      if (available) warnedTableState = false;
      return available;
    } catch {
      if (!warnedTableState) {
        warnedTableState = true;
        console.error("[AI Apply] Ticket event table check failed; continuing without events.");
      }
      return false;
    }
  })();
  return tableCheckPromise;
}

/**
 * The candidate-reply binding table is a later, optional migration than the
 * core event tables. Keep Gmail triage working during a staggered deploy.
 */
export async function isCandidateQuestionThreadStoreAvailable(): Promise<boolean> {
  if (!await isTicketEventRecordingAvailable()) return false;
  const cacheKey = process.env.DATABASE_URL ?? process.env.NEON_DATABASE_URL ?? "default";
  if (candidateThreadCheckPromise && candidateThreadCheckKey === cacheKey &&
      Date.now() - candidateThreadCheckAt < TABLE_CHECK_TTL_MS) return candidateThreadCheckPromise;
  candidateThreadCheckKey = cacheKey;
  candidateThreadCheckAt = Date.now();
  candidateThreadCheckPromise = (async () => {
    try {
      const row = await queryOne<{ threads: string | null }>(
        `SELECT to_regclass('ai_apply_candidate_question_threads')::text AS threads`,
      );
      const available = Boolean(row?.threads);
      if (!available && !warnedCandidateThreadTable) {
        warnedCandidateThreadTable = true;
        console.error("[AI Apply] Candidate reply capture is enabled but its thread table is missing; continuing without reply events.");
      }
      if (available) warnedCandidateThreadTable = false;
      return available;
    } catch {
      if (!warnedCandidateThreadTable) {
        warnedCandidateThreadTable = true;
        console.error("[AI Apply] Candidate reply thread table check failed; continuing without reply events.");
      }
      return false;
    }
  })();
  return candidateThreadCheckPromise;
}

/**
 * Inserts a timeline event and all of its currently enabled subscriptions as a
 * single SQL statement on the caller's transaction. Include the returned query
 * descriptor in that transaction; never await it outside the transaction.
 */
export function emitTicketEvent(tx: TicketEventTransaction, input: TicketEventInput) {
  const event = validateEvent(input);
  const agents = [...new Set(subscribedAgents(event.eventType))].filter(isAiApplyAgentId);
  const payload = sanitizeTicketEventPayload(event.payload ?? {});
  return tx.query(
    `WITH inserted_event AS (
       INSERT INTO ai_apply_ticket_events
         (application_id, candidate_id, request_id, stage, event_type, actor_type, actor_id, automation_id, payload, idempotency_key)
       VALUES ($1::uuid, $2::uuid, $3::text, $4::text, $5::text, $6::text, $7::uuid, $8::text, $9::jsonb, $10::text)
       ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
       RETURNING id
     ), subscribed AS (
       SELECT DISTINCT value AS automation_id
         FROM jsonb_array_elements_text($11::jsonb) AS value
     ), queued AS (
       INSERT INTO ai_apply_outbox (event_id, automation_id)
       SELECT e.id, sub.automation_id
         FROM inserted_event e
         JOIN subscribed sub ON true
         JOIN ai_apply_agent_settings setting ON setting.automation_id = sub.automation_id
        WHERE setting.mode <> 'off'
       ON CONFLICT (event_id, automation_id) DO NOTHING
       RETURNING id
     )
     SELECT id FROM inserted_event`,
    [event.applicationId, event.candidateId, event.requestId, event.stage, event.eventType,
      event.actorType, event.actorId, event.automationId, JSON.stringify(payload), event.idempotencyKey ?? null,
      JSON.stringify(agents)],
  );
}

/** Append event/outbox CTEs to a state-changing statement's returned-row CTE. */
export function emitTicketEventFromRows(sourceCte: string, input: TicketEventSourceInput, firstParameter: number): {
  sql: string;
  values: (string | null)[];
} {
  if (!/^[a-z_][a-z0-9_]*$/i.test(sourceCte)) throw new Error("Invalid ticket event source CTE.");
  if (!Number.isSafeInteger(firstParameter) || firstParameter < 1) throw new Error("Invalid first ticket event parameter.");
  if (!CODE.test(input.stage) || !CODE.test(input.eventType)) throw new Error("Invalid ticket event code.");
  if (!( ["system", "worker", "agent", "ae", "owner", "candidate"] as string[]).includes(input.actorType)) {
    throw new Error("Invalid ticket event actor.");
  }
  if (input.actorId != null && !UUID.test(input.actorId)) throw new Error("Invalid ticket event actor id.");
  if (input.automationId != null && !isAiApplyAgentId(input.automationId)) throw new Error("Invalid ticket event agent id.");
  if (input.actorType === "agent" && input.automationId == null) throw new Error("Agent ticket events require an automation id.");
  const agents = [...new Set(subscribedAgents(input.eventType))].filter(isAiApplyAgentId);
  const payload = JSON.stringify(sanitizeTicketEventPayload(input.payload ?? {}));
  const base = firstParameter;
  return {
    sql: `, inserted_ticket_event AS (
       INSERT INTO ai_apply_ticket_events
         (application_id, candidate_id, request_id, stage, event_type, actor_type, actor_id, automation_id, payload)
       SELECT src.application_id, src.candidate_id, src.request_id, $${base}::text, $${base + 1}::text,
              $${base + 2}::text, $${base + 3}::uuid, $${base + 4}::text, $${base + 5}::jsonb
         FROM ${sourceCte} src
       RETURNING id
     ), queued_ticket_agents AS (
       INSERT INTO ai_apply_outbox (event_id, automation_id)
       SELECT event.id, sub.automation_id
         FROM inserted_ticket_event event
         CROSS JOIN LATERAL jsonb_array_elements_text($${base + 6}::jsonb) AS sub(automation_id)
         JOIN ai_apply_agent_settings setting ON setting.automation_id = sub.automation_id
        WHERE setting.mode <> 'off'
       ON CONFLICT (event_id, automation_id) DO NOTHING
       RETURNING id
     )`,
    values: [input.stage, input.eventType, input.actorType, input.actorId ?? null, input.automationId ?? null,
      payload, JSON.stringify(agents)],
  };
}

export function sanitizeTicketEventPayload(value: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [rawKey, rawValue] of Object.entries(value).slice(0, 24)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(rawKey) || SENSITIVE_KEY.test(rawKey)) continue;
    if (typeof rawValue === "string") {
      // UUIDs are opaque routing keys, not phone numbers. Keep exact IDs intact
      // so downstream outbox handlers can resolve the bound worker request.
      const safe = (UUID.test(rawValue) ? rawValue : redactText(rawValue)).slice(0, 300);
      if (safe) output[rawKey] = safe;
    } else if (typeof rawValue === "number" && Number.isFinite(rawValue)) output[rawKey] = rawValue;
    else if (typeof rawValue === "boolean" || rawValue === null) output[rawKey] = rawValue;
    else if (Array.isArray(rawValue)) {
      const entries = rawValue.slice(0, 20).flatMap((entry) => {
        if (typeof entry === "string") return [(UUID.test(entry) ? entry : redactText(entry)).slice(0, 120)];
        if (typeof entry === "number" && Number.isFinite(entry)) return [entry];
        if (typeof entry === "boolean" || entry === null) return [entry];
        return [];
      });
      if (entries.length) output[rawKey] = entries;
    }
  }
  while (new TextEncoder().encode(JSON.stringify(output)).byteLength > MAX_PAYLOAD_BYTES) {
    const key = Object.keys(output).at(-1);
    if (!key) break;
    delete output[key];
  }
  return output;
}

function validateEvent(input: TicketEventInput): TicketEventInput {
  if (!UUID.test(input.applicationId) || !UUID.test(input.candidateId)) throw new Error("Invalid ticket event identity.");
  if (!CODE.test(input.stage) || !CODE.test(input.eventType)) throw new Error("Invalid ticket event code.");
  if (!(["system", "worker", "agent", "ae", "owner", "candidate"] as string[]).includes(input.actorType)) {
    throw new Error("Invalid ticket event actor.");
  }
  if (input.requestId != null && (typeof input.requestId !== "string" || input.requestId.length > 120)) {
    throw new Error("Invalid ticket event request id.");
  }
  if (input.actorId != null && !UUID.test(input.actorId)) throw new Error("Invalid ticket event actor id.");
  if (input.automationId != null && !isAiApplyAgentId(input.automationId)) throw new Error("Invalid ticket event agent id.");
  if (input.idempotencyKey != null && (typeof input.idempotencyKey !== "string" || input.idempotencyKey.length < 1 || input.idempotencyKey.length > 240 || !/^[a-z][a-z0-9:_-]+$/i.test(input.idempotencyKey))) throw new Error("Invalid ticket event idempotency key.");
  if (input.actorType === "agent" && input.automationId == null) throw new Error("Agent ticket events require an automation id.");
  if (input.payload != null && (!input.payload || typeof input.payload !== "object" || Array.isArray(input.payload))) {
    throw new Error("Invalid ticket event payload.");
  }
  return input;
}

function redactText(value: string): string {
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/https?:\/\/\S+/gi, "[redacted-url]")
    .replace(/\b(?:\+?\d[\d ().-]{7,}\d)\b/g, "[redacted-number]")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
