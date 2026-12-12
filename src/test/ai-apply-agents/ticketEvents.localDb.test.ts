import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { emitTicketEvent, type TicketEventInput } from "@/server/services/aiApplyAgents/ticketEvents";

const connectionString = process.env.AI_APPLY_TICKET_TEST_DB;
const enabled = Boolean(connectionString);
const hostAllowed = connectionString ? ["localhost", "127.0.0.1", "::1"].includes(new URL(connectionString).hostname) : true;
const pool = enabled && hostAllowed ? new Pool({ connectionString }) : null;

describe("ticket timeline and outbox transaction (loopback PostgreSQL)", () => {
  it.skipIf(!enabled || !hostAllowed)("rolls back event and outbox together, respects off mode, and deduplicates agent rows", async () => {
    const schema = `ticket_events_${randomUUID().replace(/-/g, "")}`;
    const client = await pool!.connect();
    const event: TicketEventInput = {
      applicationId: "10000000-0000-4000-8000-000000000001",
      candidateId: "10000000-0000-4000-8000-000000000002",
      stage: "preflight",
      eventType: "worker_result_stored",
      actorType: "system",
      payload: { reason: "synthetic_test" },
    };
    try {
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET search_path TO ${schema}, public`);
      await client.query(`CREATE TABLE ai_automations (id text PRIMARY KEY)`);
      await client.query(`CREATE TABLE ai_apply_agent_settings (
        automation_id text PRIMARY KEY REFERENCES ai_automations(id) ON DELETE CASCADE,
        mode text NOT NULL CHECK (mode IN ('off','shadow','suggest','auto'))
      )`);
      await client.query(`INSERT INTO ai_automations (id) VALUES
        ('ai_apply_answer_matcher'), ('ai_apply_blocker_triage'), ('ai_apply_answer_drafter'), ('ai_apply_receipt_matcher')`);
      await client.query(`INSERT INTO ai_apply_agent_settings (automation_id, mode) VALUES
        ('ai_apply_answer_matcher','off'), ('ai_apply_blocker_triage','shadow'), ('ai_apply_answer_drafter','off'), ('ai_apply_receipt_matcher','shadow')`);
      const migration = await fs.readFile(path.join(process.cwd(), "sql/neon_fixes/175_ai_apply_ticket_timeline_outbox.sql"), "utf8");
      await client.query(migration);
      const idempotencyMigration = await fs.readFile(path.join(process.cwd(), "sql/neon_fixes/180_ai_apply_ticket_event_idempotency.sql"), "utf8");
      await client.query(idempotencyMigration);
      await client.query("BEGIN");
      await emitTicketEvent(client as any, event);
      await client.query("ROLLBACK");
      const rolledBack = await client.query("SELECT count(*)::int AS events FROM ai_apply_ticket_events");
      const rolledBackJobs = await client.query("SELECT count(*)::int AS jobs FROM ai_apply_outbox");
      expect(rolledBack.rows[0].events).toBe(0);
      expect(rolledBackJobs.rows[0].jobs).toBe(0);

      await client.query("BEGIN");
      const inserted = await emitTicketEvent(client as any, event);
      await client.query("COMMIT");
      const eventId = inserted.rows[0].id as string;
      const queued = await client.query("SELECT automation_id FROM ai_apply_outbox WHERE event_id=$1 ORDER BY automation_id", [eventId]);
      expect(queued.rows).toEqual([{ automation_id: "ai_apply_blocker_triage" }]);

      await client.query(`INSERT INTO ai_apply_outbox (event_id, automation_id)
        VALUES ($1, 'ai_apply_blocker_triage') ON CONFLICT (event_id, automation_id) DO NOTHING`, [eventId]);
      const duplicateCount = await client.query("SELECT count(*)::int AS jobs FROM ai_apply_outbox WHERE event_id=$1", [eventId]);
      expect(duplicateCount.rows[0].jobs).toBe(1);

      const keyedEvent = { ...event, stage: "email_triage", eventType: "email_triaged", requestId: "message-123",
        idempotencyKey: "email_triaged:message-123:application-456", payload: { classification: "application_confirmation" } };
      await client.query("BEGIN");
      const firstDelivery = await emitTicketEvent(client as any, keyedEvent);
      await client.query("COMMIT");
      expect(firstDelivery.rows).toHaveLength(1);
      await client.query("BEGIN");
      const replayDelivery = await emitTicketEvent(client as any, keyedEvent);
      await client.query("COMMIT");
      expect(replayDelivery.rows).toHaveLength(0);
      const keyedCount = await client.query("SELECT count(*)::int AS events FROM ai_apply_ticket_events WHERE idempotency_key=$1", [keyedEvent.idempotencyKey]);
      const keyedJobs = await client.query(`SELECT count(*)::int AS jobs FROM ai_apply_outbox o JOIN ai_apply_ticket_events e ON e.id=o.event_id WHERE e.idempotency_key=$1`, [keyedEvent.idempotencyKey]);
      expect(keyedCount.rows[0].events).toBe(1);
      expect(keyedJobs.rows[0].jobs).toBe(1);
      await expect(client.query("UPDATE ai_apply_ticket_events SET stage='changed' WHERE id=$1", [eventId]))
        .rejects.toThrow("append-only");
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      await client.query("RESET search_path").catch(() => undefined);
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => undefined);
      client.release();
    }
  });
});

afterAll(async () => { await pool?.end(); });
