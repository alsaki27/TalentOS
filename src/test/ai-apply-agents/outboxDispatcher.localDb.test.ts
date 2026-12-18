import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({ client: null as Client | null }));
vi.mock("@/server/db/neon", () => ({
  query: async (text: string, values?: unknown[]) => (await database.client!.query(text, values)).rows,
  execute: async (text: string, values?: unknown[]) => database.client!.query(text, values),
  sql: () => ({ transaction: async (callback: (tx: { query: (text: string, values?: unknown[]) => unknown }) => unknown[]) =>
    Promise.all(callback({ query: (text, values) => database.client!.query(text, values) })) }),
}));

import { claimDueRows } from "@/server/services/aiApplyAgents/aiApplyOutboxDispatcher";

const connectionString = process.env.AI_APPLY_TICKET_TEST_DB;
const enabled = Boolean(connectionString);
const hostAllowed = connectionString ? ["localhost", "127.0.0.1", "::1"].includes(new URL(connectionString).hostname) : true;

describe("AI Apply outbox claim limits (loopback PostgreSQL)", () => {
  it.skipIf(!enabled || !hostAllowed)("enforces per-agent concurrency within one claim batch", async () => {
    const schema = `outbox_claim_${randomUUID().replace(/-/g, "")}`;
    database.client = new Client({ connectionString });
    await database.client.connect();
    try {
      await database.client.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema}, public`);
      await database.client.query(`CREATE TABLE ai_automations (id text PRIMARY KEY);
        CREATE TABLE ai_apply_agent_settings (automation_id text PRIMARY KEY REFERENCES ai_automations(id), mode text NOT NULL,
          max_calls_per_hour integer NOT NULL DEFAULT 60);
        CREATE TABLE ai_apply_agent_runs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), automation_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
        INSERT INTO ai_automations(id) VALUES ('ai_apply_answer_matcher'),('ai_apply_blocker_triage');
        INSERT INTO ai_apply_agent_settings(automation_id,mode) VALUES ('ai_apply_answer_matcher','shadow'),('ai_apply_blocker_triage','shadow')`);
      await database.client.query(await fs.readFile(path.join(process.cwd(), "sql/neon_fixes/175_ai_apply_ticket_timeline_outbox.sql"), "utf8"));
      await database.client.query(await fs.readFile(path.join(process.cwd(), "sql/neon_fixes/176_ai_apply_agent_hourly_caps.sql"), "utf8"));
      const app = randomUUID();
      const candidate = randomUUID();
      for (let i = 0; i < 5; i++) {
        const agent = i < 4 ? "ai_apply_answer_matcher" : "ai_apply_blocker_triage";
        await database.client.query(`WITH event AS (
          INSERT INTO ai_apply_ticket_events(application_id,candidate_id,stage,event_type,actor_type,payload)
          VALUES ($1,$2,'worker','worker_result_stored','worker','{}') RETURNING id
        ) INSERT INTO ai_apply_outbox(event_id,automation_id) SELECT id,$3 FROM event`, [app, candidate, agent]);
      }

      const claimed = await claimDueRows(12);
      expect(claimed).toHaveLength(3);
      expect(claimed.filter((row) => row.automation_id === "ai_apply_answer_matcher")).toHaveLength(2);
      expect(claimed.filter((row) => row.automation_id === "ai_apply_blocker_triage")).toHaveLength(1);
    } finally {
      await database.client.query("RESET search_path").catch(() => undefined);
      await database.client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => undefined);
      await database.client.end();
      database.client = null;
    }
  });
});

afterAll(async () => { if (database.client) await database.client.end(); });
