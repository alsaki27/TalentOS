import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const migrations = path.join(process.cwd(), "sql/neon_fixes");
const catalogSql = fs.readFileSync(path.join(migrations, "173_ai_apply_agents_catalog.sql"), "utf8");
const runtimeSql = fs.readFileSync(path.join(migrations, "174_ai_apply_agent_runtime.sql"), "utf8");
const agentIds = [
  "ai_apply_posting_screener", "ai_apply_answer_matcher", "ai_apply_answer_drafter",
  "ai_apply_fact_request_writer", "ai_apply_fact_reply_parser", "ai_apply_blocker_triage",
  "ai_apply_form_navigator", "ai_apply_review_checker", "ai_apply_receipt_matcher",
  "ai_apply_lab_digest", "account_recovery_link_selector",
];

describe("AI Apply catalog migration contract", () => {
  it("seeds exactly the approved catalog ids and OpenCode fallback models", () => {
    for (const id of agentIds) expect(catalogSql).toContain(`'${id}'`);
    expect((catalogSql.match(/'opencode'::text, [12],/g) ?? []).length).toBe(2);
    expect(catalogSql).toContain("'glm-5.3-flash'");
    expect(catalogSql).toContain("'qwen3.7-plus'");
    expect(catalogSql).toContain("ON CONFLICT (automation_id, rank) DO UPDATE");
    expect(catalogSql).not.toMatch(/INSERT\s+INTO\s+ai_routing_state_routes/i);
  });

  it("creates review telemetry and seeds every agent into shadow mode", () => {
    expect(runtimeSql).toContain("CREATE TABLE IF NOT EXISTS ai_apply_agent_runs");
    expect(runtimeSql).toContain("CREATE TABLE IF NOT EXISTS ai_apply_agent_suggestions");
    expect(runtimeSql).toContain("INSERT INTO ai_apply_agent_settings (automation_id, mode, auto_min_confidence)");
    expect(runtimeSql).toContain("SELECT id, 'shadow'");
    expect(runtimeSql).toContain("CHECK (mode IN ('off','shadow','suggest','auto'))");
  });
});
