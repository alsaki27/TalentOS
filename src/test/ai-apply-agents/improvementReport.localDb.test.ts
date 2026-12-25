import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const connectionString = process.env.AI_APPLY_TICKET_TEST_DB;
const local = Boolean(connectionString) && ["localhost", "127.0.0.1", "::1"].includes(new URL(connectionString!).hostname);
const schema = `ai_apply_improve_${randomUUID().replace(/-/g, "")}`;
const pool = local ? new Pool({ connectionString, options: `-c search_path=${schema},public` }) : null;

vi.mock("@/server/db/neon", () => ({
  query: async (sql: string, values: unknown[] = []) => (await pool!.query(sql, values)).rows,
  queryOne: async (sql: string, values: unknown[] = []) => (await pool!.query(sql, values)).rows[0] ?? null,
}));
import { getImprovementReport } from "@/server/services/aiApplyAgents/improvementReport";
import { LEARNED_VERSION } from "@/lib/ai/ai-apply-agents/stuckStep";

const freefall = "ai_apply_freefall";
const codes = { portal: "greenhouse", reason: "filled_value_not_verified", phase: "filling", control: "text" };

async function run(automation: string, summary: object, more: { version?: string; provider?: string; confidence?: number; app?: string; at?: string } = {}) {
  return (await pool!.query(
    `INSERT INTO ai_apply_agent_runs (automation_id,mode,prompt_version,outcome,summary,provider,confidence,application_id,created_at)
     VALUES ($1,'suggest',$2,'ok',$3,$4,$5,$6,now() - $7::interval) RETURNING id`,
    [automation, more.version ?? "v1", summary, more.provider ?? "deterministic", more.confidence ?? null, more.app ?? null, more.at ?? "1 hour"])).rows[0].id;
}

// Every section turns a failed query into "unavailable", so only real SQL can show a mistake in one.
describe.skipIf(!local)("improvement report (loopback PostgreSQL)", () => {
  beforeAll(async () => {
    await pool!.query(`CREATE SCHEMA ${schema}`);
    const runtime = await fs.readFile(path.join(process.cwd(), "sql/neon_fixes/174_ai_apply_agent_runtime.sql"), "utf8");
    const table = (name: string) => runtime.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${name} \\([\\s\\S]*?\\n\\);`))![0]
      .replace(/ REFERENCES ai_automations\(id\) ON DELETE CASCADE/g, "");
    await pool!.query(`${table("ai_apply_agent_runs")} ${table("ai_apply_agent_suggestions")}
      CREATE TABLE ai_apply_question_aliases (created_at timestamptz DEFAULT now(), revoked_at timestamptz);
      CREATE TABLE jobs (id uuid PRIMARY KEY, apply_url text, source_url text);
      CREATE TABLE ai_apply_pilot_candidates (candidate_id uuid, active boolean);
      CREATE TABLE applications (id uuid, job_id uuid, candidate_id uuid, application_stage text, ae_stage text,
        applied_at timestamptz, ae_applied_at timestamptz, tailored_resume_version_id uuid)`);
  });
  afterAll(async () => { await pool?.query(`DROP SCHEMA ${schema} CASCADE`); await pool?.end(); });

  it("reads every section from recorded results", async () => {
    const gap = await run("ai_apply_gap_finder", {});
    await pool!.query(`INSERT INTO ai_apply_agent_suggestions (run_id,automation_id,kind,payload,status)
      VALUES ($1,'ai_apply_gap_finder','adapter_gap',$2,'proposed')`,
      [gap, { groupKey: `${Object.values(codes).join("|")}|2910`, class: "adapter_bug", tickets: 6, candidates: 3 }]);
    await run(freefall, { ...codes, remedy: "restart", source: "rule", result: "cleared" });
    await run(freefall, { ...codes, remedy: "restart", source: "rule", result: "same_stop" });
    await run(freefall, { ...codes, remedy: "restart" }, { version: LEARNED_VERSION });
    // Twenty choices just above the confidence floor, one of which cleared its stop.
    for (let i = 0; i < 20; i++) {
      const app = randomUUID();
      await run(freefall, {}, { provider: "p", confidence: 0.65, app, at: "9 days" });
      await run(freefall, { remedy: "restart", source: "agent", result: i ? "same_stop" : "cleared" }, { app, at: "215 hours 55 minutes" });
    }
    for (const [status, count, at] of [["accepted", 10, "8 days"], ["accepted", 6, "1 day"], ["rejected", 4, "1 day"]] as const) {
      for (let i = 0; i < count; i++) {
        await pool!.query(`INSERT INTO ai_apply_agent_suggestions (run_id,automation_id,kind,payload,status,decided_at)
          VALUES ($1,'ai_apply_answer_matcher','x','{}',$2,now() - $3::interval)`, [gap, status, at]);
      }
    }
    await pool!.query(`INSERT INTO ai_apply_question_aliases DEFAULT VALUES`);
    await pool!.query(`INSERT INTO applications (id,job_id,candidate_id,ae_stage) VALUES (gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'ready_for_application')`);

    const report = await getImprovementReport();
    expect(report.gaps).toMatchObject([{ tickets: 6, recoveries: "restart cleared 1 of 2" }]);
    expect(report.fallen).toEqual([{ automationId: "ai_apply_answer_matcher", thisWeek: 0.6, lastWeek: 1, decisions: 10 }]);
    expect(report.aliases).toBe(1);
    expect(report.learned).toEqual({ gained: ["greenhouse, filled_value_not_verified, text, restart"], lost: [] });
    expect(report.blocked).toEqual({ noLink: 1, noResume: 1, notEnrolled: 1 });
    expect(report.thresholds).toEqual([expect.stringContaining("cleared 1 of 20 stops")]);
  });
});
