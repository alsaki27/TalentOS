import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { vi } from "vitest";

const url = process.env.AI_APPLY_TICKET_TEST_DB ?? "";
const enabled = url !== "" && new URL(url).hostname === "127.0.0.1";
const pool = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/server/db/neon", () => ({
  query: async (text: string, values?: unknown[]) => (await pool.current.query(text, values)).rows,
  queryOne: async (text: string, values?: unknown[]) => (await pool.current.query(text, values)).rows[0] ?? null,
}));
import { acceptQuestionAlias, listQuestionAliases } from "@/server/services/aiApplyAgents/questionAliases";

describe.skipIf(!enabled)("question alias acceptance", () => {
  const schema = `aliases_${process.pid}`;
  const ae = "00000000-0000-4000-8000-000000000001", manager = "00000000-0000-4000-8000-000000000002";
  const app = "00000000-0000-4000-8000-000000000003", suggestion = "00000000-0000-4000-8000-000000000004";
  beforeAll(async () => {
    process.env.AI_APPLY_AGENTS_ENABLED = "true";
    pool.current = new pg.Pool({ connectionString: url, max: 1 });
    await pool.current.query(`CREATE SCHEMA ${schema}; SET search_path=${schema},public;
      CREATE TABLE applications (id uuid PRIMARY KEY, assigned_to_user_id uuid);
      CREATE TABLE ai_apply_agent_suggestions (id uuid PRIMARY KEY, application_id uuid, kind text, status text,
        payload jsonb, decided_by uuid, decided_at timestamptz);`);
    const sql = readFileSync("sql/neon_fixes/219_ai_apply_question_normaliser.sql", "utf8");
    await pool.current.query(sql.slice(0, sql.indexOf("INSERT INTO ai_automations")));
    await pool.current.query("INSERT INTO applications VALUES ($1,$2)", [app, ae]);
    await pool.current.query(`INSERT INTO ai_apply_agent_suggestions (id,application_id,kind,status,payload)
      VALUES ($1,$2,'question_alias','proposed',$3)`,
      [suggestion, app, { question: "Have you reached the age of 18?", declarationKey: "age_18_or_over", confirmedAt: expect.any(String) }]);
  });
  afterAll(async () => {
    await pool.current.query(`DROP SCHEMA ${schema} CASCADE`);
    await pool.current.end();
  });

  it("writes one alias for a manager only, and revoking the row undoes it", async () => {
    expect(await acceptQuestionAlias({ suggestionId: suggestion, viewerId: ae, canManage: false })).toBe(false);
    expect(await listQuestionAliases()).toEqual([]);
    expect(await acceptQuestionAlias({ suggestionId: suggestion, viewerId: manager, canManage: true })).toBe(true);
    expect(await acceptQuestionAlias({ suggestionId: suggestion, viewerId: manager, canManage: true })).toBe(false);
    expect(await listQuestionAliases()).toEqual([{ question: "Have you reached the age of 18?", declarationKey: "age_18_or_over", confirmedAt: expect.any(String) }]);
    await pool.current.query("UPDATE ai_apply_question_aliases SET revoked_at=now()");
    expect(await listQuestionAliases()).toEqual([]);
  });
});
