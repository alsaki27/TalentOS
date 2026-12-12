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
const migrationFiles = ["173_ai_apply_agents_catalog.sql", "174_ai_apply_agent_runtime.sql",
  "175_ai_apply_ticket_timeline_outbox.sql", "176_ai_apply_agent_hourly_caps.sql",
  "177_employer_account_recovery.sql", "178_ai_apply_destination_resolver.sql",
  "179_ai_apply_candidate_question_threads.sql", "180_ai_apply_ticket_event_idempotency.sql",
  "181_ai_apply_answer_match_decisions.sql", "182_ai_apply_candidate_question_loop.sql"];

suite("AI Apply catalog migrations (loopback PostgreSQL)", () => {
  it.skipIf(!enabled)("refuses any non-loopback database URL before connecting", () => {
    expect(hostAllowed).toBe(true);
  });

  it.skipIf(!enabled || !hostAllowed)("applies migrations 173–182 twice and preserves owner configuration", async () => {
    const schema = `ai_apply_test_${randomUUID().replace(/-/g, "")}`;
    const client = await pool!.connect();
    try {
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET search_path TO ${schema}, public`);
      await client.query(`
        CREATE TABLE candidates (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
        CREATE TABLE IF NOT EXISTS profiles (user_id uuid PRIMARY KEY);
        CREATE TABLE applications (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), candidate_id uuid NOT NULL REFERENCES candidates(id));
        CREATE TABLE browser_worker_queue_workers (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
        CREATE TABLE browser_worker_queue_jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          application_id uuid REFERENCES applications(id), candidate_id uuid REFERENCES candidates(id));
        CREATE TABLE candidate_employer_credential_versions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          source text CONSTRAINT candidate_employer_credential_versions_source_check CHECK (source IN ('worker_signup')));
        CREATE TABLE candidate_employer_account_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          event_type text CONSTRAINT candidate_employer_account_events_event_type_check CHECK (event_type IN ('signup_page')));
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
      for (const filename of migrationFiles) {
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
      expect(catalog.rows[0].count).toBe(12);
      expect(routes.rows).toHaveLength(24);
      expect(routes.rows.filter((row) => row.rank === 1).every((row) => row.provider === "opencode" && row.model_override === "glm-5.3-flash")).toBe(true);
      expect(routes.rows.filter((row) => row.rank === 2).every((row) => row.provider === "opencode" && row.model_override === "qwen3.7-plus")).toBe(true);
      expect(configs.rows[0].count).toBe(12);
      expect(settings.rows).toEqual([{ mode: "shadow", count: 12 }]);
      const caps = await client.query(`SELECT max_calls_per_hour, count(*)::int AS count FROM ai_apply_agent_settings GROUP BY max_calls_per_hour ORDER BY max_calls_per_hour`);
      expect(caps.rows).toEqual([{ max_calls_per_hour: 4, count: 1 }, { max_calls_per_hour: 60, count: 11 }]);
      await client.query("UPDATE ai_apply_agent_settings SET max_calls_per_hour=17 WHERE automation_id='ai_apply_posting_screener'");
      const capSql = await fs.readFile(path.join(process.cwd(), "sql/neon_fixes", "176_ai_apply_agent_hourly_caps.sql"), "utf8");
      await client.query(capSql);
      const preservedCap = await client.query("SELECT max_calls_per_hour FROM ai_apply_agent_settings WHERE automation_id='ai_apply_posting_screener'");
      expect(preservedCap.rows[0].max_calls_per_hour).toBe(17);
      const stateRoutes = await client.query("SELECT to_regclass('ai_routing_state_routes') AS table_name");
      expect(stateRoutes.rows[0].table_name).toBeNull();

      await client.query(`UPDATE ai_automation_routes SET provider='mock', is_enabled=false, model_override='admin-approved-model'
        WHERE automation_id='ai_apply_posting_screener' AND rank=1`);
      await client.query(`UPDATE ai_agent_configs SET display_name='Admin label', prompt_version='admin-prompt', max_output_tokens=777
        WHERE automation_id='ai_apply_posting_screener'`);
      await client.query(`UPDATE ai_apply_agent_settings SET mode='suggest' WHERE automation_id='ai_apply_posting_screener'`);
      for (const filename of migrationFiles) await client.query(await fs.readFile(path.join(process.cwd(), "sql/neon_fixes", filename), "utf8"));
      const preservedRoute = await client.query(`SELECT provider,is_enabled,model_override FROM ai_automation_routes
        WHERE automation_id='ai_apply_posting_screener' AND rank=1`);
      const preservedConfig = await client.query(`SELECT display_name,prompt_version,max_output_tokens FROM ai_agent_configs
        WHERE automation_id='ai_apply_posting_screener'`);
      const preservedMode = await client.query(`SELECT mode FROM ai_apply_agent_settings WHERE automation_id='ai_apply_posting_screener'`);
      expect(preservedRoute.rows[0]).toEqual({ provider: "mock", is_enabled: false, model_override: "admin-approved-model" });
      expect(preservedConfig.rows[0]).toEqual({ display_name: "Admin label", prompt_version: "admin-prompt", max_output_tokens: 777 });
      expect(preservedMode.rows[0].mode).toBe("suggest");

      const eventIdentity = ["10000000-0000-4000-8000-000000000001", "10000000-0000-4000-8000-000000000002"];
      await client.query(`INSERT INTO ai_apply_ticket_events(application_id,candidate_id,stage,event_type,actor_type,idempotency_key)
        VALUES ($1::uuid,$2::uuid,'candidate_questions','candidate_question_requested','ae','candidate_question:request:0')`, eventIdentity);
      await client.query(`INSERT INTO ai_apply_ticket_events(application_id,candidate_id,stage,event_type,actor_type,idempotency_key)
        VALUES ($1::uuid,$2::uuid,'candidate_questions','candidate_question_requested','ae','candidate_question:request:0')
        ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`, eventIdentity);
      const idempotentEvents = await client.query(`SELECT count(*)::int AS count FROM ai_apply_ticket_events WHERE idempotency_key='candidate_question:request:0'`);
      expect(idempotentEvents.rows[0].count).toBe(1);

      const questionSendColumns = await client.query(`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema=$1 AND table_name='ai_apply_agent_suggestions'
          AND column_name IN ('source_request_id','source_email_communication_id','source_question_index')
        ORDER BY column_name`, [schema]);
      expect(questionSendColumns.rows.map((row) => row.column_name)).toEqual([
        "source_email_communication_id", "source_question_index", "source_request_id",
      ]);
      const suggestionStatusCheck = await client.query(`
        SELECT pg_get_constraintdef(c.oid) AS definition
        FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
        WHERE n.nspname=$1 AND t.relname='ai_apply_agent_suggestions'
          AND c.conname='ai_apply_agent_suggestions_status_check'`, [schema]);
      expect(suggestionStatusCheck.rows).toHaveLength(1);
      expect(suggestionStatusCheck.rows[0].definition).toContain("'sending'");
      expect(suggestionStatusCheck.rows[0].definition).toContain("'accepting'");
      const questionSends = await client.query(`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema=$1 AND table_name='ai_apply_candidate_question_sends'
        ORDER BY ordinal_position`, [schema]);
      expect(questionSends.rows.map((row) => row.column_name)).toEqual([
        "id", "suggestion_id", "application_id", "candidate_id", "request_id", "question_index",
        "state", "email_log_id", "body_sha256", "sent_by", "failure_code", "created_at", "updated_at",
      ]);
      const threadBinding = await client.query(`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema=$1 AND table_name='ai_apply_candidate_question_threads'
          AND column_name='email_communication_id'`, [schema]);
      expect(threadBinding.rows).toHaveLength(1);
      const sendConstraint = await client.query(`
        SELECT count(*)::int AS count FROM pg_constraint c
        JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
        WHERE n.nspname=$1 AND t.relname='ai_apply_candidate_question_sends' AND c.contype='u'`, [schema]);
      expect(sendConstraint.rows[0].count).toBe(2);
    } finally {
      await client.query("RESET search_path").catch(() => undefined);
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => undefined);
      client.release();
    }
  });
});

afterAll(async () => { await pool?.end(); });
