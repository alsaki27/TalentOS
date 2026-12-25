import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ client: null as Client | null }));
vi.mock("@/server/db/neon", () => ({ queryOne: async (s: string, v: unknown[]) => (await db.client!.query(s, v)).rows[0] ?? null }));
import { freefallRecoveryFailed } from "@/server/services/aiApplyAgents/freefallHistory";

const url = process.env.AI_APPLY_TICKET_TEST_DB;
describe.skipIf(!url)("Freefall history of a ticket in PostgreSQL", () => {
  beforeAll(async () => {
    if (new URL(url!).hostname !== "127.0.0.1") throw new Error("Use a disposable loopback PostgreSQL database");
    db.client = new Client({ connectionString: url });
    await db.client.connect();
    await db.client.query(`CREATE TEMP TABLE ai_apply_agent_runs(id uuid DEFAULT gen_random_uuid(),application_id uuid,
      automation_id text DEFAULT 'ai_apply_freefall',provider text,summary jsonb,created_at timestamptz)`);
  });
  afterAll(async () => { await db.client?.end(); });
  const run = (ticket: string, result: string, daysAgo: number, reason = "step_controls_changed", provider = "deterministic") =>
    db.client!.query("INSERT INTO ai_apply_agent_runs(application_id,provider,summary,created_at) VALUES($1,$2,$3,now()-make_interval(hours=>$4::int))",
      [ticket, provider, JSON.stringify({ result, reason }), Math.round(daysAgo * 24)]);

  it("goes by the latest recovery of that stop inside the window", async () => {
    const ticket = randomUUID(), stop = { reason: "step_controls_changed", days: 14 };
    expect(await freefallRecoveryFailed(ticket, stop)).toBe(false);
    await run(ticket, "same_stop", 3);
    // The model's advice, a recovery that never ran and a stop record are not results.
    await run(ticket, "same_stop", 1, "resume_not_verified", "zai");
    await run(ticket, "not_run", 1);
    expect(await freefallRecoveryFailed(ticket, stop)).toBe(true);
    expect(await freefallRecoveryFailed(ticket, { days: 1 })).toBe(false);
    expect(await freefallRecoveryFailed(ticket, { reason: "resume_not_verified", days: 14 })).toBe(false);
    await run(ticket, "cleared", 0);
    expect(await freefallRecoveryFailed(ticket, stop)).toBe(false);
    expect(await freefallRecoveryFailed(randomUUID(), stop)).toBe(false);
  });
});
