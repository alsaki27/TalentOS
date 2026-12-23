import { describe, expect, it, vi } from "vitest";
import { emitTicketEvent, emitTicketEventFromRows, sanitizeTicketEventPayload, type TicketEventInput, type TicketEventTransaction } from "@/server/services/aiApplyAgents/ticketEvents";
import { subscribedAgents } from "@/server/services/aiApplyAgents/subscriptions";
import { applicationUpdateStatement } from "@/server/repositories/applicationsRepository";

const event: TicketEventInput = {
  applicationId: "10000000-0000-4000-8000-000000000001",
  candidateId: "10000000-0000-4000-8000-000000000002",
  stage: "worker",
  eventType: "worker_result_stored",
  actorType: "worker",
  payload: { questions: ["Do you have work authorization?"] },
};

describe("AI Apply ticket timeline emitter", () => {
  it("writes the event and subscribed agent jobs through the supplied transaction handle", async () => {
    const tx = { query: vi.fn(async (text: string, params: unknown[]) => ({ text, params })) } as unknown as TicketEventTransaction;
    const query = await emitTicketEvent(tx, event) as unknown as { text: string; params: unknown[] };
    expect(tx.query).toHaveBeenCalledTimes(1);
    expect(query.text).toContain("INSERT INTO ai_apply_ticket_events");
    expect(query.text).toContain("INSERT INTO ai_apply_outbox");
    expect(query.text).toContain("setting.mode <> 'off'");
    expect(query.text).toContain("ON CONFLICT (event_id, automation_id) DO NOTHING");
    expect(query.text).toContain("ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING");
    expect(query.params[0]).toBe(event.applicationId);
    expect(query.params[9]).toBeNull();
    expect(JSON.parse(String(query.params[10]))).toEqual(subscribedAgents("worker_result_stored"));
  });

  it("queues the posting screener for routed tickets", async () => {
    const tx = { query: vi.fn(async (text: string, params: unknown[]) => ({ text, params })) } as unknown as TicketEventTransaction;
    const query = await emitTicketEvent(tx, { ...event, stage: "queued", eventType: "ticket_routed", payload: { source: "ai_apply_queue" } }) as unknown as { params: unknown[] };
    expect(JSON.parse(String(query.params[10]))).toEqual(subscribedAgents("ticket_routed"));
  });

  it("still appends events with no subscribers but queues no agent ids", async () => {
    const tx = { query: vi.fn(async (text: string, params: unknown[]) => ({ text, params })) } as unknown as TicketEventTransaction;
    const query = await emitTicketEvent(tx, { ...event, eventType: "worker_opened" }) as unknown as { text: string; params: unknown[] };
    expect(query.text).toContain("INSERT INTO ai_apply_ticket_events");
    expect(JSON.parse(String(query.params[10]))).toEqual([]);
  });

  it("binds a stable idempotency key outside the redacted payload", async () => {
    const tx = { query: vi.fn(async (text: string, params: unknown[]) => ({ text, params })) } as unknown as TicketEventTransaction;
    const key = "email_triaged:message-123:application-456";
    const query = await emitTicketEvent(tx, { ...event, idempotencyKey: key, payload: { classification: "application_confirmation" } }) as unknown as { text: string; params: unknown[] };
    expect(query.params[9]).toBe(key);
    expect(JSON.parse(String(query.params[8]))).not.toHaveProperty("idempotencyKey");
  });

  it("builds event/outbox CTEs from only the rows returned by a guarded update", () => {
    const result = emitTicketEventFromRows("updated_rows", {
      stage: "worker",
      eventType: "worker_result_stored",
      actorType: "worker",
      payload: { resultStatus: "prepared" },
    }, 8);
    expect(result.sql).toContain("FROM updated_rows src");
    expect(result.sql).toContain("INSERT INTO ai_apply_ticket_events");
    expect(result.sql).toContain("INSERT INTO ai_apply_outbox");
    expect(result.sql).toContain("setting.mode <> 'off'");
    expect(result.sql).toContain("$8::text");
    expect(result.sql).toContain("$14::jsonb");
    expect(result.values).toHaveLength(7);
    expect(() => emitTicketEventFromRows("updated_rows; DELETE FROM applications", {
      stage: "worker", eventType: "worker_result_stored", actorType: "worker",
    }, 1)).toThrow("Invalid ticket event source CTE");
  });

  it("keeps review handoff actor parameters stable while appending the review_ready event CTE", () => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    try {
      const actor = "10000000-0000-4000-8000-000000000003";
      const { statement, values } = applicationUpdateStatement(event.applicationId, {
        ae_stage: "ready_for_application",
        review_status: "approved",
        ae_reviewed_by_user_id: actor,
      }, undefined, true);
      expect(statement).toContain("FROM changed JOIN handoff ON handoff.application_id=changed.id");
      expect(statement).toContain("event_type");
      expect(statement).toMatch(/SELECT changed\.id, \$5::uuid FROM changed/);
      expect(values[4]).toBe(actor);
      expect(values[6]).toBe("review_ready");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("preserves the pre-N1 review handoff SQL and parameters when event recording is off", () => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    try {
      const actor = "10000000-0000-4000-8000-000000000003";
      const { statement, values } = applicationUpdateStatement(event.applicationId, {
        ae_stage: "ready_for_application",
        application_stage: "ready_for_application",
        ae_reviewed_at: "2026-12-12T12:00:00.000Z",
        ae_reviewed_by_user_id: actor,
      });
      expect(statement).toContain("WITH previous AS MATERIALIZED");
      expect(statement).toContain("INSERT INTO browser_worker_queue_handoffs(application_id, requested_by)");
      expect(statement).toContain("SELECT changed.id, $6::uuid FROM changed JOIN previous");
      expect(statement).not.toContain("event_source");
      expect(statement).not.toContain("ai_apply_ticket_events");
      expect(values).toEqual(["ready_for_application", "ready_for_application", "2026-12-12T12:00:00.000Z", actor, event.applicationId, actor]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each([true, false])("references every bound parameter in a reviewed stage write (events recorded: %s)", (recordEvents) => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    try {
      const actor = "10000000-0000-4000-8000-000000000003";
      const input = { ae_stage: "ready_for_application", application_stage: "ready_for_application", ae_reviewed_by_user_id: actor };
      const guard = { stage: "ready_for_review", reviewStatus: "not_required" };
      for (const expected of [undefined, guard, { ...guard, approvedPdf: { versionId: actor, revision: "version:hash", hash: "pdf" } }]) {
        const { statement, values } = applicationUpdateStatement(event.applicationId, input, expected, recordEvents);
        // PostgreSQL cannot infer a type for a parameter that is bound but unused.
        const used = new Set([...statement.matchAll(/\$(\d+)/g)].map(match => Number(match[1])));
        expect([...used].sort((a, b) => a - b)).toEqual(values.map((_, index) => index + 1));
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("rejects invalid identity and event codes before touching the transaction", () => {
    const tx = { query: vi.fn() };
    expect(() => emitTicketEvent(tx, { ...event, candidateId: "not-a-uuid" })).toThrow("Invalid ticket event identity");
    expect(() => emitTicketEvent(tx, { ...event, eventType: "ticket routed" })).toThrow("Invalid ticket event code");
    expect(() => emitTicketEvent(tx, { ...event, actorType: "agent" })).toThrow("require an automation id");
    expect(tx.query).not.toHaveBeenCalled();
  });

  it("removes sensitive keys and redacts contact data, URLs, and oversized payloads", () => {
    const safe = sanitizeTicketEventPayload({
      phase: "A candidate@example.com opened https://jobs.invalid/app",
      password: "do not store",
      answer_value: "sensitive",
      count: 2,
      questionRequestId: "a18001d1-4884-4534-970e-ae2909bff998",
      items: ["phone 555-222-0199", { secret: "nested" }],
      large: "x".repeat(5000),
    });
    expect(safe).not.toHaveProperty("password");
    expect(safe).not.toHaveProperty("answer_value");
    expect(JSON.stringify(safe)).not.toContain("candidate@example.com");
    expect(JSON.stringify(safe)).not.toContain("https://jobs.invalid");
    expect(JSON.stringify(safe)).not.toContain("555-222-0199");
    expect(safe.questionRequestId).toBe("a18001d1-4884-4534-970e-ae2909bff998");
    expect(JSON.stringify(safe)).not.toContain("nested");
    expect(new TextEncoder().encode(JSON.stringify(safe)).byteLength).toBeLessThanOrEqual(4096);
  });
});
