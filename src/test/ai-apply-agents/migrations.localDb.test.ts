import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";

const connectionString = process.env.AI_APPLY_TICKET_TEST_DB;
const enabled = Boolean(connectionString);
const hostAllowed = connectionString ? ["localhost", "127.0.0.1", "::1"].includes(new URL(connectionString).hostname) : true;
const suite = describe;
const pool = enabled && hostAllowed ? new Pool({ connectionString }) : null;
const hourlyCapMigration = "176_ai_apply_agent_hourly_caps.sql";

suite("AI Apply catalog migrations (loopback PostgreSQL)", () => {
  it.skipIf(!enabled)("refuses any non-loopback database URL before connecting", () => {
    expect(hostAllowed).toBe(true);
  });

  it.skipIf(!enabled || !hostAllowed)("applies migrations 173, 174 and 176 twice and preserves configured hourly caps", async () => {
    const schema = `ai_apply_test_${randomUUID().replace(/-/g, "")}`;
    const client = await pool!.connect();
    try {
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET search_path TO ${schema}, public`);
      await client.query(`
        CREATE TABLE ai_automations (
          id text PRIMARY KEY, label text NOT NULL, description text NOT NULL,
          group_label text NOT NULL, is_active boolean NOT NULL DEFAULT true
        );
        CREATE TABLE ai_automation_routes (
          id bigserial PRIMARY KEY,
          automation_id text NOT NULL REFERENCES ai_automations(id) ON DELETE CASCADE,
          provider text, rank integer NOT NULL, is_enabled boolean NOT NULL DEFAULT true,
          model_override text, updated_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE (automation_id, rank)
        );
        CREATE TABLE ai_agent_configs (
          automation_id text PRIMARY KEY REFERENCES ai_automations(id) ON DELETE CASCADE,
          display_name text NOT NULL, prompt_version text, temperature numeric,
          max_output_tokens integer, timeout_ms integer, max_attempts integer,
          is_active boolean NOT NULL DEFAULT true
        );
      `);
      for (const filename of ["173_ai_apply_agents_catalog.sql", "174_ai_apply_agent_runtime.sql", hourlyCapMigration]) {
        const sql = await fs.readFile(path.join(process.cwd(), "sql/neon_fixes", filename), "utf8");
        await client.query(sql);
        await client.query(sql);
      }
      const catalog = await client.query(
        "SELECT count(*)::int AS count FROM ai_automations WHERE group_label = 'AI Apply Agents'",
      );
      const routes = await client.query(
        `SELECT provider, model_override, rank FROM ai_automation_routes
          WHERE automation_id IN (SELECT id FROM ai_automations WHERE group_label = 'AI Apply Agents')
          ORDER BY automation_id, rank`,
      );
      const configs = await client.query(
        "SELECT count(*)::int AS count FROM ai_agent_configs WHERE automation_id IN (SELECT id FROM ai_automations WHERE group_label = 'AI Apply Agents')",
      );
      const settings = await client.query(
        `SELECT mode, count(*)::int AS count FROM ai_apply_agent_settings
          GROUP BY mode ORDER BY mode`,
      );
      expect(catalog.rows[0].count).toBe(11);
      expect(routes.rows).toHaveLength(22);
      expect(routes.rows.filter((row) => row.rank === 1).every((row) => row.provider === "opencode" && row.model_override === "glm-5.3-flash")).toBe(true);
      expect(routes.rows.filter((row) => row.rank === 2).every((row) => row.provider === "opencode" && row.model_override === "qwen3.7-plus")).toBe(true);
      expect(configs.rows[0].count).toBe(11);
      expect(settings.rows).toEqual([{ mode: "shadow", count: 11 }]);
      const caps = await client.query(`SELECT max_calls_per_hour, count(*)::int AS count FROM ai_apply_agent_settings GROUP BY max_calls_per_hour ORDER BY max_calls_per_hour`);
      expect(caps.rows).toEqual([{ max_calls_per_hour: 4, count: 1 }, { max_calls_per_hour: 60, count: 10 }]);
      await client.query("UPDATE ai_apply_agent_settings SET max_calls_per_hour=17 WHERE automation_id='ai_apply_posting_screener'");
      const capSql = await fs.readFile(path.join(process.cwd(), "sql/neon_fixes", hourlyCapMigration), "utf8");
      await client.query(capSql);
      const preservedCap = await client.query("SELECT max_calls_per_hour FROM ai_apply_agent_settings WHERE automation_id='ai_apply_posting_screener'");
      expect(preservedCap.rows[0].max_calls_per_hour).toBe(17);
      const stateRoutes = await client.query("SELECT to_regclass('ai_routing_state_routes') AS table_name");
      expect(stateRoutes.rows[0].table_name).toBeNull();

      await client.query(`UPDATE ai_automation_routes SET provider='mock', is_enabled=false, model_override='admin-approved-model'
        WHERE automation_id='ai_apply_posting_screener' AND rank=1`);
      await client.query(`UPDATE ai_agent_configs SET display_name='Admin label', prompt_version='admin-prompt', max_output_tokens=777
        WHERE automation_id='ai_apply_posting_screener'`);
      await client.query(await fs.readFile(path.join(process.cwd(), "sql/neon_fixes", "173_ai_apply_agents_catalog.sql"), "utf8"));
      const preservedRoute = await client.query(`SELECT provider,is_enabled,model_override FROM ai_automation_routes
        WHERE automation_id='ai_apply_posting_screener' AND rank=1`);
      const preservedConfig = await client.query(`SELECT display_name,prompt_version,max_output_tokens FROM ai_agent_configs
        WHERE automation_id='ai_apply_posting_screener'`);
      expect(preservedRoute.rows[0]).toEqual({ provider: "mock", is_enabled: false, model_override: "admin-approved-model" });
      expect(preservedConfig.rows[0]).toEqual({ display_name: "Admin label", prompt_version: "admin-prompt", max_output_tokens: 777 });
    } finally {
      await client.query("RESET search_path").catch(() => undefined);
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => undefined);
      client.release();
    }
  });
});

afterAll(async () => { await pool?.end(); });
