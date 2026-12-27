import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { gapBrief, runGapFinder } from "@/server/services/aiApplyAgents/gapFinderService";

const url = process.env.AI_APPLY_TICKET_TEST_DB ?? "";
const enabled = url !== "" && new URL(url).hostname === "127.0.0.1";
const pool = vi.hoisted(() => ({ current: null as any }));
const run = vi.hoisted(() => vi.fn());
const record = vi.hoisted(() => vi.fn());
vi.mock("@/server/db/neon", () => ({
  query: async (text: string, values?: unknown[]) => (await pool.current.query(text, values)).rows,
  queryOne: async (text: string, values?: unknown[]) => (await pool.current.query(text, values)).rows[0] ?? null,
}));
vi.mock("@/lib/ai/ai-apply-agents/runAiApplyAgent", () => ({ runAiApplyAgent: run }));
vi.mock("@/server/services/aiApplyAgents/aiApplyAgentSettings", () => ({
  getAiApplyAgentSetting: async () => ({ mode: "suggest", max_calls_per_hour: 30 }) }));
vi.mock("@/server/services/aiApplyAgents/aiApplySuggestions", () => ({ recordAiApplyAgentSuggestion: record }));

describe.skipIf(!enabled)("gap finder grouping", () => {
  const schema = `gaps_${process.pid}`;
  beforeAll(async () => {
    pool.current = new pg.Pool({ connectionString: url, max: 1 });
    const db = pool.current;
    await db.query(`CREATE SCHEMA ${schema}; SET search_path=${schema},public;
      CREATE TABLE jobs (id int PRIMARY KEY, apply_url text, source_url text);
      CREATE TABLE applications (id uuid PRIMARY KEY, job_id int);
      CREATE TABLE ai_apply_agent_runs (automation_id text, application_id uuid, candidate_id uuid, prompt_version text,
        provider text, summary jsonb, mode text, outcome text, created_at timestamptz DEFAULT now());
      CREATE TABLE ai_apply_agent_suggestions (automation_id text, status text, payload jsonb, created_at timestamptz DEFAULT now());`);
    const stop = async (n: number, board: string, control: string, worker = "0.0.1+b", reason = "unsupported_question_control") => {
      const id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
      await db.query("INSERT INTO jobs VALUES ($1,$2,NULL)", [n, `https://boards.example.com/${board}/jobs/${n}`]);
      await db.query("INSERT INTO applications VALUES ($1,$2)", [id, n]);
      await db.query(`INSERT INTO ai_apply_agent_runs (automation_id,application_id,candidate_id,prompt_version,provider,summary,created_at)
        VALUES ('ai_apply_freefall',$1,$1,'freefall-observe-v1','deterministic',$2,now()-make_interval(mins=>$3))`, [id, { portal: "greenhouse",
        reason, phase: "filling", control, line: 512, worker }, 100 - n]);
    };
    await stop(1, "halvard", "combobox"); await stop(2, "meridian", "combobox"); await stop(3, "halvard", "combobox");
    await stop(4, "halvard", "radio"); await stop(5, "halvard", "radio");
    // An older build whose label sorts higher, and a stop that only an answer can fix.
    for (const n of [1, 2, 3]) await stop(10 + n, `old${n}`, "checkbox", "0.0.1+f");
    for (const n of [1, 2, 3]) await stop(20 + n, `ask${n}`, "text", "0.0.1+b", "missing_required_answers");
  });
  afterAll(async () => {
    await pool.current.query(`DROP SCHEMA ${schema} CASCADE`);
    await pool.current.end();
  });

  it("sends only groups of three tickets, counts boards, and keeps the brief off every ticket", async () => {
    run.mockResolvedValue({ mode: "suggest", outcome: "ok", runId: "run", output: { class: "control_handler", confidence: 0.9 } });
    expect(await runGapFinder()).toEqual({ checked: 2 });
    expect(run.mock.calls.map(([call]) => call.input.reason)).toEqual(["unsupported_question_control", "unsupported_question_control"]);
    expect(run.mock.calls.find(([call]) => call.input.control === "checkbox")![0].input.seenOnCurrentWorker).toBe(false);
    expect(run.mock.calls.find(([call]) => call.input.control === "combobox")![0].input).toMatchObject({ control: "combobox", sourceLine: 512, tickets7d: 3, boards7d: 2,
      seenOnCurrentWorker: true });
    const written = record.mock.calls[0][0];
    expect(written).toMatchObject({ kind: "adapter_gap", payload: { tickets: 3 } });
    expect(written.applicationId).toBeUndefined();
    expect(written.candidateId).toBeUndefined();
  });

  it("counts every recovery that did not clear the stop, and leaves unrun advice out", async () => {
    run.mockClear();
    for (const result of ["cleared", "same_stop", "other_stop", "unavailable", "not_run"]) {
      await pool.current.query(`INSERT INTO ai_apply_agent_runs (automation_id,provider,summary)
        VALUES ('ai_apply_freefall','deterministic',$1)`, [{ portal: "greenhouse", reason: "unsupported_question_control",
        phase: "filling", control: "combobox", remedy: "restart", result, busy: true }]);
    }
    run.mockResolvedValue({ mode: "suggest", outcome: "guard_rejected", runId: "run", output: null });
    record.mockClear();
    await runGapFinder();
    expect(run.mock.calls.find(([call]) => call.input.control === "combobox")![0].input).toMatchObject({ recoveries: [{ remedy: "restart", cleared: 1, failed: 3 }], busyShare: 1 });
    expect(record).not.toHaveBeenCalled();
  });

  it("does not send a group whose brief is still open", async () => {
    await pool.current.query(`INSERT INTO ai_apply_agent_suggestions (automation_id,status,payload)
      VALUES ('ai_apply_gap_finder','proposed',$1)`, [{ groupKey: "greenhouse|unsupported_question_control|filling|combobox|512" }]);
    run.mockClear();
    await runGapFinder();
    expect(run.mock.calls.map(([call]) => call.input.control)).toEqual(["checkbox"]);
  });

  it("keeps job sites and worker files apart where TalentOS has them", async () => {
    for (const [n, site, file] of [[31, "pinpoint", "page-form"], [32, "pinpoint", "page-form"], [33, "pinpoint", "page-form"],
      [34, "breezy", "page-form"], [35, "breezy", "page-form"], [36, "breezy", "page-form"]] as const) {
      const id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
      await pool.current.query("INSERT INTO jobs VALUES ($1,$2,NULL)", [n, `https://${site}.example.com/a/jobs/${n}`]);
      await pool.current.query("INSERT INTO applications VALUES ($1,$2)", [id, n]);
      await pool.current.query(`INSERT INTO ai_apply_agent_runs (automation_id,application_id,candidate_id,prompt_version,provider,summary)
        VALUES ('ai_apply_freefall',$1,$1,'freefall-observe-v1','deterministic',$2)`, [id, { portal: "public", site, file,
        reason: "filled_value_not_verified", phase: "filling", control: "text", line: 120, worker: "0.0.1+b" }]);
    }
    run.mockClear();
    record.mockClear();
    run.mockResolvedValue({ mode: "suggest", outcome: "ok", runId: "run", output: { class: "control_handler", confidence: 0.9 } });
    await runGapFinder();
    const mine = record.mock.calls.map(([call]) => call.payload).filter(payload => payload.groupKey.includes("page-form"));
    expect(mine.map(payload => payload.groupKey).sort()).toEqual([
      "breezy|filled_value_not_verified|filling|text|page-form:120",
      "pinpoint|filled_value_not_verified|filling|text|page-form:120"]);
    expect(mine[0].brief).toContain("page-form.cjs line 120");
  });

  it("writes the brief from counts and codes", () => {
    expect(gapBrief({ portal: "lever", reason: "resume_not_verified", phase: "attaching", control: "file", sourceLine: 9,
      tickets7d: 3, candidates7d: 2, boards7d: 1, busyShare: 0, seenOnCurrentWorker: true,
      recoveries: [{ remedy: "wait", cleared: 1, failed: 2 }] }, "board_specific")).toContain("wait cleared 1 of 3");
  });
});
