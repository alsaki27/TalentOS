import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const connectionString = process.env.AI_APPLY_TICKET_TEST_DB;
const local = Boolean(connectionString) && ["localhost", "127.0.0.1", "::1"].includes(new URL(connectionString!).hostname);
const schema = `ai_apply_prompts_${randomUUID().replace(/-/g, "")}`;
const pool = local ? new Pool({ connectionString, options: `-c search_path=${schema}` }) : null;

vi.mock("@/server/db/neon", () => ({
  query: async (sql: string, values: unknown[] = []) => (await pool!.query(sql, values)).rows,
  queryOne: async (sql: string, values: unknown[] = []) => (await pool!.query(sql, values)).rows[0] ?? null,
  execute: async (sql: string, values: unknown[] = []) => ({ rowCount: (await pool!.query(sql, values)).rowCount }),
}));
import { autoRollBackPrompts, promotionGate } from "@/server/services/aiApplyAgents/promptVersioning";

const id = "ai_apply_answer_matcher", v4 = "answer-matcher-v4", v6 = "answer-matcher-v6";

/** `accepted` of `total` suggestions from runs of one version, `daysAgo` old. */
async function decisions(version: string, total: number, accepted: number, daysAgo: number) {
  await pool!.query(
    `WITH runs AS (
       INSERT INTO ai_apply_agent_runs (automation_id,prompt_version,outcome,created_at,n)
       SELECT $1,$2,'ok',now() - make_interval(days => $5::int),i FROM generate_series(1,$3::int) i RETURNING id,n)
     INSERT INTO ai_apply_agent_suggestions (run_id,status)
     SELECT id, CASE WHEN n <= $4::int THEN 'accepted' ELSE 'rejected' END FROM runs`,
    [id, version, total, accepted, daysAgo]);
}

describe.skipIf(!local)("prompt versions (loopback PostgreSQL)", () => {
  beforeAll(async () => {
    await pool!.query(`CREATE SCHEMA ${schema}`);
    await pool!.query(`
      CREATE TABLE ai_apply_agent_settings (automation_id text PRIMARY KEY, updated_by text, updated_at timestamptz);
      CREATE TABLE ai_apply_agent_runs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), automation_id text, prompt_version text,
        outcome text, summary jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(), n int);
      CREATE TABLE ai_apply_agent_suggestions (run_id uuid, status text)`);
    await pool!.query(await fs.readFile(path.join(process.cwd(), "sql/neon_fixes/222_ai_apply_prompt_versions.sql"), "utf8"));
    await pool!.query(`INSERT INTO ai_apply_agent_settings (automation_id,live_prompt_version,previous_prompt_version,live_prompt_since)
      VALUES ($1,$2,$3,now() - interval '4 days')`, [id, v6, v4]);
  });
  afterAll(async () => { await pool?.query(`DROP SCHEMA ${schema} CASCADE`); await pool?.end(); });

  it("pairs shadow runs with the decision on the live run", async () => {
    await pool!.query(`UPDATE ai_apply_agent_settings SET challenger_prompt_version=$2 WHERE automation_id=$1`, [id, v4]);
    for (const [status, same] of [["accepted", true], ["accepted", false], ["rejected", false], [null, true]] as const) {
      const live = (await pool!.query(`INSERT INTO ai_apply_agent_runs (automation_id,prompt_version,outcome) VALUES ($1,'x','ok') RETURNING id`, [id])).rows[0].id;
      if (status) await pool!.query(`INSERT INTO ai_apply_agent_suggestions VALUES ($1,$2)`, [live, status]);
      await pool!.query(`INSERT INTO ai_apply_agent_runs (automation_id,prompt_version,outcome,summary) VALUES ($1,$2,'ok',$3)`,
        [id, v4, JSON.stringify({ challengerOf: live, same })]);
    }
    expect(await promotionGate(id)).toMatchObject({ shadowRuns: 4, decided: 3, liveAgreed: 2, challengerAgreed: 2, keptAccepted: 1 });
  });

  it("restores the previous version only after enough decisions and a drop of over ten points", async () => {
    const live = async () => (await pool!.query("SELECT live_prompt_version AS v FROM ai_apply_agent_settings")).rows[0].v;
    await decisions(v4, 20, 16, 8);
    await decisions(v6, 29, 10, 1); // too few to judge
    expect((await autoRollBackPrompts()).rolledBack).toEqual([]);
    await decisions(v6, 11, 11, 1); // 40 decisions, 52%
    expect((await autoRollBackPrompts()).rolledBack).toEqual([]); // too few before the change
    await decisions(v4, 20, 16, 8); // 40 decisions, 80%
    expect((await autoRollBackPrompts()).rolledBack).toEqual([id]);
    expect(await live()).toBe(v4);
    expect((await autoRollBackPrompts()).rolledBack).toEqual([]);
  });
});
