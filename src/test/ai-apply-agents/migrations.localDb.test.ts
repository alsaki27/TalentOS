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
  "181_ai_apply_answer_match_decisions.sql", "182_automation_controls.sql",
  "183_ai_apply_candidate_question_loop.sql","188_ai_apply_recovery_coordinator.sql",
  "193_recovery_verification_link.sql","217_ai_apply_freefall_agent.sql",
  "219_ai_apply_question_normaliser.sql",
  "220_ai_apply_answer_auditor.sql",
  "221_ai_apply_gap_finder.sql", "222_ai_apply_prompt_versions.sql"];

suite("AI Apply catalog migrations (loopback PostgreSQL)", () => {
  it.skipIf(!enabled)("refuses any non-loopback database URL before connecting", () => {
    expect(hostAllowed).toBe(true);
  });

  it.skipIf(!enabled || !hostAllowed)("applies migrations 173–222 twice and preserves owner configuration", async () => {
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
      // Migration 193 (applied twice above): one named CHECK that allows verification_link and nothing unknown.
      const kindChecks = await client.query(`SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid='employer_account_recovery_secrets'::regclass AND contype='c' AND conname LIKE '%payload_kind%'`);
      expect(kindChecks.rows).toHaveLength(1);
      expect(kindChecks.rows[0].conname).toBe("employer_account_recovery_secrets_payload_kind_check");
      for (const kind of ["reset_link", "verification_code", "verification_link"]) expect(kindChecks.rows[0].def).toContain(kind);
      await client.query("INSERT INTO candidates(id) VALUES ('20000000-0000-4000-8000-000000000001')");
      await client.query("INSERT INTO applications(id,candidate_id) VALUES ('20000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001')");
      await client.query("INSERT INTO browser_worker_queue_workers(id) VALUES ('20000000-0000-4000-8000-000000000003')");
      await client.query("INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id) VALUES ('20000000-0000-4000-8000-000000000004','20000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001')");
      await client.query(`INSERT INTO employer_account_recovery_requests(id,candidate_id,application_id,request_id,worker_id,portal_origin,login_email,kind,state,lease_token_hash)
        VALUES ('20000000-0000-4000-8000-000000000005','20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000004','20000000-0000-4000-8000-000000000003','https://boards.greenhouse.io','person@example.test','email_verification','requested',repeat('a',64))`);
      await client.query(`INSERT INTO employer_account_recovery_secrets(recovery_id,payload_kind,encrypted_payload,expires_at)
        VALUES ('20000000-0000-4000-8000-000000000005','verification_link','enc:synthetic',now()+interval '1 minute')`);
      await expect(client.query(`UPDATE employer_account_recovery_secrets SET payload_kind='session_token'
        WHERE recovery_id='20000000-0000-4000-8000-000000000005'`)).rejects.toThrow(/payload_kind_check/);
      await client.query("DELETE FROM employer_account_recovery_secrets WHERE recovery_id='20000000-0000-4000-8000-000000000005'");
      await client.query("DELETE FROM employer_account_recovery_requests WHERE id='20000000-0000-4000-8000-000000000005'");
      const controlMigration = await client.query("SELECT to_regclass('automation_controls') AS table_name");
      expect(controlMigration.rows[0].table_name).not.toBeNull();
      const controls = await client.query("SELECT key, enabled FROM automation_controls ORDER BY key");
      expect(controls.rows).toHaveLength(7);
      expect(controls.rows.every((row) => row.enabled === false)).toBe(true);
      expect((await client.query("SELECT to_regclass('ai_apply_pilot_candidates') AS table_name")).rows[0].table_name).not.toBeNull();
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
      expect(catalog.rows[0].count).toBe(17);
      expect(routes.rows).toHaveLength(34);
      expect(routes.rows.filter((row) => row.rank === 1).every((row) => row.provider === "opencode" && row.model_override === "glm-5.3-flash")).toBe(true);
      expect(routes.rows.filter((row) => row.rank === 2).every((row) => row.provider === "opencode" && row.model_override === "qwen3.7-plus")).toBe(true);
      expect(configs.rows[0].count).toBe(17);
      expect(settings.rows).toEqual([{ mode: "off", count: 1 }, { mode: "shadow", count: 15 }, { mode: "suggest", count: 1 }]);
      const caps = await client.query(`SELECT max_calls_per_hour, count(*)::int AS count FROM ai_apply_agent_settings GROUP BY max_calls_per_hour ORDER BY max_calls_per_hour`);
      expect(caps.rows).toEqual([{ max_calls_per_hour: 4, count: 1 }, { max_calls_per_hour: 30, count: 3 }, { max_calls_per_hour: 60, count: 13 }]);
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

      const questionRequestId = "10000000-0000-4000-8000-000000000003";
      await client.query("INSERT INTO candidates(id) VALUES ($1::uuid)", [eventIdentity[1]]);
      await client.query("INSERT INTO applications(id,candidate_id) VALUES ($1::uuid,$2::uuid)", eventIdentity);
      await client.query("INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id) VALUES ($1::uuid,$2::uuid,$3::uuid)",
        [questionRequestId,eventIdentity[0],eventIdentity[1]]);
      const bindReply = async (emailId: string) => {
        const concurrent = await pool!.connect();
        try {
          await concurrent.query(`SET search_path TO ${schema}, public`);
          return await concurrent.query(`INSERT INTO ai_apply_candidate_question_threads
            (application_id,candidate_id,request_id,gmail_thread_id,email_communication_id,question_index,created_by)
            VALUES ($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,0,$6::uuid)`,
          [eventIdentity[0],eventIdentity[1],questionRequestId,`thread-${emailId}`,emailId,"10000000-0000-4000-8000-000000000004"]);
        } finally { concurrent.release(); }
      };
      const competingReplies = await Promise.allSettled([
        bindReply("10000000-0000-4000-8000-000000000005"),
        bindReply("10000000-0000-4000-8000-000000000006"),
      ]);
      expect(competingReplies.filter(result => result.status === "fulfilled")).toHaveLength(1);
      const rejectedBind = competingReplies.find(result => result.status === "rejected") as PromiseRejectedResult;
      expect((rejectedBind.reason as { code?: string }).code).toBe("23505");
      const activeBindings = await client.query(`SELECT count(*)::int AS count FROM ai_apply_candidate_question_threads
        WHERE application_id=$1::uuid AND candidate_id=$2::uuid AND request_id=$3::uuid AND active=true`,
      [eventIdentity[0],eventIdentity[1],questionRequestId]);
      expect(activeBindings.rows[0].count).toBe(1);
    } finally {
      await client.query("RESET search_path").catch(() => undefined);
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => undefined);
      client.release();
    }
  });
});

afterAll(async () => { await pool?.end(); });
