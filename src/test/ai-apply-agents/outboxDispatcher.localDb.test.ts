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

import { claimDueRows, dispatchAiApplyOutbox } from "@/server/services/aiApplyAgents/aiApplyOutboxDispatcher";
import { TicketDeletedError } from "@/server/services/aiApplyAgents/ticketContext";

const connectionString = process.env.AI_APPLY_TICKET_TEST_DB;
const enabled = Boolean(connectionString);
const hostAllowed = connectionString ? ["localhost", "127.0.0.1", "::1"].includes(new URL(connectionString).hostname) : true;

async function withOutbox(run: (client: Client) => Promise<void>) {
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
    await run(database.client);
  } finally {
    await database.client.query("RESET search_path").catch(() => undefined);
    await database.client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => undefined);
    await database.client.end();
    database.client = null;
  }
}

describe("AI Apply outbox claim limits (loopback PostgreSQL)", () => {
  it.skipIf(!enabled || !hostAllowed)("enforces per-agent concurrency within one claim batch", () => withOutbox(async client => {
    const app = randomUUID();
    const candidate = randomUUID();
    for (let i = 0; i < 5; i++) {
      const agent = i < 4 ? "ai_apply_answer_matcher" : "ai_apply_blocker_triage";
      await client.query(`WITH event AS (
        INSERT INTO ai_apply_ticket_events(application_id,candidate_id,stage,event_type,actor_type,payload)
        VALUES ($1,$2,'worker','worker_result_stored','worker','{}') RETURNING id
      ) INSERT INTO ai_apply_outbox(event_id,automation_id) SELECT id,$3 FROM event`, [app, candidate, agent]);
    }

    const claimed = await claimDueRows(12);
    expect(claimed).toHaveLength(3);
    expect(claimed.filter((row) => row.automation_id === "ai_apply_answer_matcher")).toHaveLength(2);
    expect(claimed.filter((row) => row.automation_id === "ai_apply_blocker_triage")).toHaveLength(1);
  }));

  it.skipIf(!enabled || !hostAllowed)("drops queued work of a deleted ticket and retries any other failure", () => withOutbox(async client => {
    const queue = async (agent: string) => (await client.query(`WITH event AS (
      INSERT INTO ai_apply_ticket_events(application_id,candidate_id,stage,event_type,actor_type)
      VALUES ($1,$2,'worker','worker_result_stored','worker') RETURNING id
    ) INSERT INTO ai_apply_outbox(event_id,automation_id) SELECT id,$3 FROM event RETURNING id`, [randomUUID(), randomUUID(), agent])).rows[0].id;
    const [gone, broken] = [await queue("ai_apply_answer_matcher"), await queue("ai_apply_blocker_triage")];
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await dispatchAiApplyOutbox({ handlers: {
      ai_apply_answer_matcher: async () => { throw new TicketDeletedError("Application not found"); },
      ai_apply_blocker_triage: async () => { throw new TypeError("Private ticket text"); },
    } });
    expect(result).toMatchObject({ skipped: 1, retried: 1, failed: 0 });
    expect(JSON.stringify(log.mock.calls)).not.toContain("Private ticket text");
    log.mockRestore();
    const state = async (id: string) => (await client.query("SELECT status,last_error_code FROM ai_apply_outbox WHERE id=$1", [id])).rows[0];
    expect(await state(gone)).toEqual({ status: "skipped", last_error_code: "ticket_deleted" });
    expect(await state(broken)).toEqual({ status: "pending", last_error_code: "agent_handler_failed" });
  }));

  it.skipIf(!enabled || !hostAllowed)("works on each ticket's newest event first and keeps fresh work when an agent is over its cap", () => withOutbox(async client => {
    const matcher = "ai_apply_answer_matcher";
    const queue = async (application: string, age: string, agent = matcher, eventType = "worker_result_stored") =>
      (await client.query(`WITH event AS (
        INSERT INTO ai_apply_ticket_events(application_id,candidate_id,stage,event_type,actor_type,created_at)
        VALUES ($1,$2,'worker',$5,'worker',now()-$4::interval) RETURNING id
      ) INSERT INTO ai_apply_outbox(event_id,automation_id,created_at) SELECT id,$3,now()-$4::interval FROM event RETURNING id`,
      [application, randomUUID(), agent, age, eventType])).rows[0].id as string;
    const state = async (id: string) => (await client.query("SELECT status,last_error_code FROM ai_apply_outbox WHERE id=$1", [id])).rows[0];
    const [busy, quiet, old] = [randomUUID(), randomUUID(), randomUUID()];
    const stale = await queue(busy, "9 days");
    const latest = await queue(busy, "1 minute");
    const waiting = await queue(quiet, "3 days");
    const oldest = await queue(old, "8 days");
    const otherAgent = await queue(busy, "9 days", "ai_apply_blocker_triage");
    // Each reply carries its own content, so an earlier one is never replaced.
    await client.query("INSERT INTO ai_automations(id) VALUES ('ai_apply_fact_reply_parser')");
    await client.query("INSERT INTO ai_apply_agent_settings(automation_id,mode) VALUES ('ai_apply_fact_reply_parser','suggest')");
    const replies = [await queue(busy, "2 days", "ai_apply_fact_reply_parser", "candidate_reply_ingested"),
      await queue(busy, "1 day", "ai_apply_fact_reply_parser", "candidate_reply_ingested")];

    const seen: string[] = [];
    const handler = async (item: { id: string }) => { seen.push(item.id); return { eventType: "agent_done", payload: {} }; };
    await dispatchAiApplyOutbox({ handlers: { ai_apply_answer_matcher: handler, ai_apply_blocker_triage: handler, ai_apply_fact_reply_parser: handler } });
    expect(await state(stale)).toEqual({ status: "skipped", last_error_code: "superseded" });
    expect(new Set(seen)).toEqual(new Set([latest, waiting, ...replies]));
    expect((await state(oldest)).status).toBe("pending");
    expect((await state(otherAgent)).status).toBe("pending");

    await client.query("INSERT INTO ai_apply_agent_runs(automation_id) SELECT $1 FROM generate_series(1,60)", [matcher]);
    const fresh = await queue(randomUUID(), "5 minutes");
    // Nothing asks for an employer link again, so an old lookup waits for the next hour.
    const resolver = "ai_apply_destination_resolver";
    await client.query("INSERT INTO ai_automations(id) VALUES ($1)", [resolver]);
    await client.query("INSERT INTO ai_apply_agent_settings(automation_id,mode) VALUES ($1,'suggest')", [resolver]);
    await client.query("INSERT INTO ai_apply_agent_runs(automation_id) SELECT $1 FROM generate_series(1,60)", [resolver]);
    const lookup = await queue(randomUUID(), "10 days", resolver, "ticket_routed");
    seen.length = 0;
    await dispatchAiApplyOutbox({ handlers: { ai_apply_answer_matcher: handler } });
    expect(seen).toEqual([]);
    expect(await state(oldest)).toEqual({ status: "skipped", last_error_code: "agent_hourly_cap" });
    expect((await state(fresh)).status).toBe("pending");
    expect((await state(lookup)).status).toBe("pending");
  }));
});

afterAll(async () => { if (database.client) await database.client.end(); });
