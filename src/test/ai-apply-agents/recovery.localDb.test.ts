import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";

const connectionString = process.env.AI_APPLY_TICKET_TEST_DB;
const enabled = Boolean(connectionString);
const hostAllowed = connectionString ? ["localhost", "127.0.0.1", "::1"].includes(new URL(connectionString).hostname) : true;
const pool = enabled && hostAllowed ? new Pool({ connectionString }) : null;

describe("employer account recovery migration (loopback PostgreSQL)", () => {
  it.skipIf(!enabled)("refuses non-loopback database URLs before connecting", () => expect(hostAllowed).toBe(true));

  it.skipIf(!enabled || !hostAllowed)("applies migration 177 twice and preserves unrelated admin configuration", async () => {
    const schema = `account_recovery_test_${randomUUID().replace(/-/g, "")}`;
    const client = await pool!.connect();
    try {
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET search_path TO ${schema}, public`);
      await client.query(`
        CREATE TABLE candidates(id uuid PRIMARY KEY, status text NOT NULL);
        CREATE TABLE applications(id uuid PRIMARY KEY, candidate_id uuid NOT NULL REFERENCES candidates(id));
        CREATE TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY);
        CREATE TABLE browser_worker_queue_workers(id uuid PRIMARY KEY);
        CREATE TABLE candidate_employer_credential_versions(id uuid PRIMARY KEY, source text NOT NULL);
        CREATE TABLE candidate_employer_account_events(id uuid PRIMARY KEY, event_type text NOT NULL);
        CREATE TABLE ai_agent_configs(automation_id text PRIMARY KEY, display_name text NOT NULL, prompt_version text);
        INSERT INTO ai_agent_configs VALUES('admin-config','AE-reviewed label','admin-prompt-v8');
      `);
      const migration = await fs.readFile(path.join(process.cwd(), "sql/neon_fixes/177_employer_account_recovery.sql"), "utf8");
      await client.query(migration);
      await client.query(migration);
      await client.query(`UPDATE ai_agent_configs SET display_name='Changed by admin',prompt_version='approved-after-migration' WHERE automation_id='admin-config'`);
      await client.query(migration);
      const config = await client.query("SELECT display_name,prompt_version FROM ai_agent_configs WHERE automation_id='admin-config'");
      expect(config.rows).toEqual([{ display_name: "Changed by admin", prompt_version: "approved-after-migration" }]);
      const tables = await client.query(`SELECT to_regclass('employer_account_recovery_requests') AS requests,
        to_regclass('employer_account_recovery_secrets') AS secrets,to_regclass('employer_account_orchestrator_states') AS states`);
      expect(tables.rows[0]).toEqual({ requests: "employer_account_recovery_requests", secrets: "employer_account_recovery_secrets", states: "employer_account_orchestrator_states" });
    } finally {
      await client.query("RESET search_path").catch(() => undefined);
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => undefined);
      client.release();
    }
  });
});

afterAll(async () => { await pool?.end(); });
