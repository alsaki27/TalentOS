import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ client: null as Client | null }));
vi.mock("@/server/db/neon", () => ({ query: async (s: string, v: unknown[]) => (await db.client!.query(s, v)).rows }));
import { getAgentScorecard } from "@/server/services/aiApplyAgents/agentScorecard";

const url = process.env.AI_APPLY_TICKET_TEST_DB;
describe.skipIf(!url)("agent scorecard in PostgreSQL", () => {
  const schema = "scorecard_" + randomUUID().replaceAll("-", "");

  beforeAll(async () => {
    if (!url || new URL(url).hostname !== "127.0.0.1") throw new Error("Use a disposable loopback PostgreSQL database");
    db.client = new Client({ connectionString: url }); await db.client.connect();
    await db.client.query(`CREATE SCHEMA ${schema}; SET search_path=${schema};
      CREATE TABLE users(id uuid PRIMARY KEY);
      CREATE TABLE ai_automations(id text PRIMARY KEY,label text,group_label text);
      CREATE TABLE browser_worker_queue_jobs(queue_lane text,status text,started_at timestamptz,result jsonb);`);
    await db.client.query(await readFile("sql/neon_fixes/174_ai_apply_agent_runtime.sql", "utf8"));
    await db.client.query(`INSERT INTO ai_automations(id,label) VALUES ('ai_apply_blocker_triage','Triage'),('ai_apply_freefall','Freefall')
      ON CONFLICT (id) DO UPDATE SET label=EXCLUDED.label`);
    const run = async (id: string, version: string, outcome: string, summary: object, provider = "opencode", latency = 1000) =>
      (await db.client!.query(`INSERT INTO ai_apply_agent_runs(automation_id,mode,prompt_version,outcome,summary,provider,input_tokens,output_tokens,latency_ms)
        VALUES($1,'suggest',$2,$3,$4::jsonb,$5,100,20,$6) RETURNING id`, [id, version, outcome, JSON.stringify(summary), provider, latency])).rows[0].id as string;
    const suggest = (runId: string, status: string) => db.client!.query(
      `INSERT INTO ai_apply_agent_suggestions(run_id,automation_id,kind,payload,status) VALUES($1,'ai_apply_blocker_triage','blocker_triage','{}',$2)`, [runId, status]);
    await suggest(await run("ai_apply_blocker_triage", "v1", "ok", {}), "accepted");
    await suggest(await run("ai_apply_blocker_triage", "v1", "ok", { verification: "disagreed" }, "opencode", 3000), "rejected");
    await run("ai_apply_blocker_triage", "v1", "guard_rejected", {});
    await run("ai_apply_blocker_triage", "v1:check", "ok", { independentCheck: true });
    await suggest(await run("ai_apply_blocker_triage", "v2", "ok", {}), "edited");
    await run("ai_apply_freefall", "freefall-stuck-step-v1", "ok", { remedy: "restart", source: "rule", result: "cleared" }, "deterministic");
    await run("ai_apply_freefall", "freefall-stuck-step-v1", "ok", { remedy: "restart", source: "rule", result: "same_stop" }, "deterministic");
    await run("ai_apply_freefall", "freefall-stuck-step-v1", "ok", { remedy: "stop", source: "rule", result: "not_run" }, "deterministic");
    await run("ai_apply_freefall", "freefall-observe-v1", "ok", { reason: "posting_unavailable" }, "deterministic");
    await db.client.query(`INSERT INTO browser_worker_queue_jobs VALUES
      ('ai_apply','prepared',now(),'{"status":"prepared"}'),('ai_apply','submitted',now(),'{"status":"submitted"}'),('ai_apply','needs_human',now(),'{"status":"needs_human"}'),
      ('ai_apply','leased',now(),null),(null,'prepared',now(),'{"status":"prepared"}')`);
  });
  afterAll(async () => {
    try { await db.client?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); } finally { await db.client?.end(); }
  });

  it("separates prompt versions, recoveries, claims and stops", async () => {
    const card = await getAgentScorecard();
    expect(card.agents.map(({ week: _week, label: _label, automationId: _id, ...row }) => row)).toEqual([
      { promptVersion: "v1", runs: 3, passed: 2, disagreed: 1, accepted: 1, edited: 0, rejected: 1, expired: 0, waiting: 0, tokens: 360, medianMs: 1000 },
      { promptVersion: "v2", runs: 1, passed: 1, disagreed: 0, accepted: 0, edited: 1, rejected: 0, expired: 0, waiting: 0, tokens: 120, medianMs: 1000 },
    ]);
    expect(card.recoveries).toMatchObject([{ remedy: "restart", source: "rule", carriedOut: 2, cleared: 1 }]);
    expect(card.claims).toMatchObject([{ claimed: 3, reviewed: 2 }]);
    expect(card.stops).toMatchObject([{ reason: "posting_unavailable", stops: 1 }]);
  });
});
