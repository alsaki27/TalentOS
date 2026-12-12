import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutomationControlState } from "@/lib/automationTypes";

const mocks = vi.hoisted(() => ({ query: vi.fn(), controls: vi.fn(), ats: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ query: mocks.query }));
vi.mock("@/server/services/automationControls", () => ({ listAutomationControlStates: mocks.controls }));
vi.mock("@/server/services/browserWorkerEmployerPolicy", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/browserWorkerEmployerPolicy")>()),
  configuredAtsPreparationPolicies: mocks.ats,
}));

import { buildPilotReadiness, EXPECTED_SCHEMA_TABLES } from "@/server/services/automationReadiness";

const CAND = "11111111-1111-4111-8111-111111111111";
const ENV_CAND = "22222222-2222-4222-8222-222222222222";

const KEYS: Array<[AutomationControlState["key"], string | null]> = [
  ["ai_apply_pause_all", null], ["ai_apply_ticket_events", "AI_APPLY_TICKET_EVENTS_ENABLED"],
  ["ai_apply_agent_dispatcher", "AI_APPLY_AGENTS_ENABLED"], ["ae_live_handoff", "AE_LIVE_HANDOFF_ENABLED"],
  ["ats_preparation", "AI_APPLY_ATS_PREPARATION_ENABLED"], ["account_recovery", "ACCOUNT_RECOVERY_ENABLED"],
  ["ai_apply_db_pilot_enrollment", "AI_APPLY_ROLLOUT=pilot and AI_APPLY_PILOT_SOURCE=database"],
];
function controlStates(over: Partial<Record<string, Partial<AutomationControlState>>> = {}): AutomationControlState[] {
  return KEYS.map(([key, envVar]) => ({
    key, label: key, description: "", envVar, envAllows: true, dbEnabled: false, effective: false,
    updatedAt: null, updatedBy: null, reason: null, ...over[key],
  }));
}

interface Db {
  tables?: Record<string, boolean>; // overrides; default all present
  pilotRows?: Array<{ id: string; name: string | null }> | Error;
  workers?: Record<string, number> | Error;
  ready?: Array<{ id: string; ready: string; with_pdf: string }> | Error;
  agents?: Array<{ mode: string; n: string }> | Error;
  online?: { online: string; total: string } | Error;
  probe?: Error;
}
function setupDb(db: Db = {}) {
  mocks.query.mockImplementation(async (text: string, params?: unknown[]) => {
    const out = (value: unknown) => { if (value instanceof Error) throw value; return value; };
    if (text.includes("to_regclass(t)")) {
      if (db.probe) throw db.probe;
      return (params![0] as string[]).map(name => ({ name, present: db.tables?.[name] ?? true }));
    }
    if (text.includes("FROM ai_apply_pilot_candidates p")) return out(db.pilotRows ?? []);
    if (text.includes("FROM candidates WHERE id = ANY")) return (params![0] as string[]).map(id => ({ id, name: "Env Candidate" }));
    if (text.includes("FROM unnest($1::uuid[]) AS cid")) {
      const w = db.workers ?? {};
      if (w instanceof Error) throw w;
      return (params![0] as string[]).map(id => ({ id, workers: String(w[id] ?? 0) }));
    }
    if (text.includes("FROM applications a")) {
      const rows = out(db.ready ?? []) as Array<{ id: string; ready: string; with_pdf: string }>;
      return text.includes("application_resume_exports")
        ? rows.map(r => ({ id: r.id, with_pdf: r.with_pdf })) : rows.map(r => ({ id: r.id, ready: r.ready }));
    }
    if (text.includes("FROM ai_apply_agent_settings s")) return out(db.agents ?? [{ mode: "shadow", n: "3" }]);
    if (text.includes("FROM browser_worker_queue_workers WHERE revoked_at")) return [out(db.online ?? { online: "1", total: "2" })];
    throw new Error(`unexpected query: ${text.slice(0, 60)}`);
  });
}
const byId = (r: Awaited<ReturnType<typeof buildPilotReadiness>>, id: string) => r.checks.find(c => c.id === id)!;
const pgMissing = (table: string) => Object.assign(new Error(`relation "${table}" does not exist`), { code: "42P01" });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("AI_APPLY_ROLLOUT", "");
  vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS", "");
  mocks.controls.mockResolvedValue(controlStates());
  mocks.ats.mockReturnValue([]);
  setupDb();
});
afterEach(() => vi.unstubAllEnvs());

describe("schema check", () => {
  it("matches the expected tables in the release script", () => {
    const script = readFileSync("scripts/release/apply-ai-apply-schema.sh", "utf8");
    const block = /EXPECTED_TABLES=\(([^)]*)\)/.exec(script)![1];
    expect([...EXPECTED_SCHEMA_TABLES].sort()).toEqual(block.split(/\s+/).filter(Boolean).sort());
  });
  it("passes when all tables exist", async () => {
    expect(byId(await buildPilotReadiness(), "schema").status).toBe("pass");
  });
  it("fails naming the missing tables", async () => {
    setupDb({ tables: { ai_apply_outbox: false, automation_controls: false } });
    const check = byId(await buildPilotReadiness(), "schema");
    expect(check.status).toBe("fail");
    expect(check.detail).toContain("ai_apply_outbox");
    expect(check.detail).toContain("automation_controls");
    expect(check.fix).toContain("apply-ai-apply-schema.sh");
  });
  it("is unknown (not a throw) when the probe itself fails, and dependent checks are unknown", async () => {
    setupDb({ probe: new Error("connection refused host=secret.example") });
    const r = await buildPilotReadiness();
    expect(byId(r, "schema").status).toBe("unknown");
    expect(byId(r, "not_paused").status).toBe("unknown");
    expect(byId(r, "worker_online").status).toBe("unknown");
    expect(byId(r, "agents").status).toBe("unknown");
    expect(JSON.stringify(r)).not.toContain("secret.example");
    expect(r.ready).toBe(false);
  });
});

describe("environment ceilings and controls", () => {
  it("passes when every ceiling allows and reports on/off per control", async () => {
    mocks.controls.mockResolvedValue(controlStates({ ae_live_handoff: { dbEnabled: true, effective: true } }));
    const r = await buildPilotReadiness();
    expect(byId(r, "env_ceilings").status).toBe("pass");
    expect(byId(r, "control:ae_live_handoff").detail).toContain("turned on");
    expect(byId(r, "control:ats_preparation").detail).toContain("turned off");
    expect(byId(r, "control:ats_preparation").status).toBe("pass");
    expect(r.checks.some(c => c.id === "control:ai_apply_pause_all")).toBe(false);
  });
  it("fails with the Cloudflare variable name when a ceiling is off", async () => {
    mocks.controls.mockResolvedValue(controlStates({ account_recovery: { envAllows: false } }));
    const r = await buildPilotReadiness();
    expect(byId(r, "env_ceilings")).toMatchObject({ status: "fail" });
    expect(byId(r, "env_ceilings").detail).toContain("ACCOUNT_RECOVERY_ENABLED");
    expect(byId(r, "control:account_recovery")).toMatchObject({ status: "fail" });
    expect(byId(r, "control:account_recovery").fix).toContain("Cloudflare set ACCOUNT_RECOVERY_ENABLED=true");
  });
  it("is unknown when the controls cannot be read or automation_controls is missing", async () => {
    mocks.controls.mockRejectedValue(new Error("boom"));
    expect(byId(await buildPilotReadiness(), "env_ceilings").status).toBe("unknown");
    mocks.controls.mockResolvedValue(controlStates());
    setupDb({ tables: { automation_controls: false } });
    const r = await buildPilotReadiness();
    expect(byId(r, "control:ae_live_handoff").status).toBe("unknown");
    expect(byId(r, "control:ae_live_handoff").detail).toContain("automation_controls");
  });
});

describe("not paused", () => {
  it("passes, fails, and is unknown for a missing table", async () => {
    expect(byId(await buildPilotReadiness(), "not_paused").status).toBe("pass");
    mocks.controls.mockResolvedValue(controlStates({ ai_apply_pause_all: { dbEnabled: true, effective: true } }));
    expect(byId(await buildPilotReadiness(), "not_paused").status).toBe("fail");
    setupDb({ tables: { automation_controls: false } });
    const check = byId(await buildPilotReadiness(), "not_paused");
    expect(check.status).toBe("unknown");
    expect(check.detail).toContain("automation_controls");
  });
});

describe("pilot candidates", () => {
  it("fails with no DB rows and no env list", async () => {
    const r = await buildPilotReadiness();
    expect(byId(r, "pilot_candidates").status).toBe("fail");
    expect(r.checks.some(c => c.id.startsWith("candidate:"))).toBe(false);
  });
  it("passes on DB rows and names the candidate", async () => {
    setupDb({ pilotRows: [{ id: CAND, name: "Ada Lovelace" }] });
    const r = await buildPilotReadiness();
    expect(byId(r, "pilot_candidates").status).toBe("pass");
    expect(byId(r, `candidate:${CAND}:worker`).label).toContain("Ada Lovelace");
    expect(byId(r, `candidate:${CAND}:worker`).label).toContain(CAND);
  });
  it("passes on the env pilot list and ignores a malformed one", async () => {
    vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
    vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS", ENV_CAND);
    const r = await buildPilotReadiness();
    expect(byId(r, "pilot_candidates").status).toBe("pass");
    expect(byId(r, `candidate:${ENV_CAND}:worker`).label).toContain("Env Candidate");
    vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS", `${ENV_CAND},not-a-uuid`);
    expect(byId(await buildPilotReadiness(), "pilot_candidates").status).toBe("fail");
  });
  it("fails when the rollout is all, and is unknown when the pilot table is missing", async () => {
    vi.stubEnv("AI_APPLY_ROLLOUT", "all");
    expect(byId(await buildPilotReadiness(), "pilot_candidates").status).toBe("fail");
    vi.stubEnv("AI_APPLY_ROLLOUT", "");
    setupDb({ tables: { ai_apply_pilot_candidates: false } });
    const check = byId(await buildPilotReadiness(), "pilot_candidates");
    expect(check.status).toBe("unknown");
    expect(check.detail).toContain("ai_apply_pilot_candidates");
  });
  it("limits per-candidate checks to 10 candidates", async () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, name: `C${i}` }));
    setupDb({ pilotRows: rows });
    const r = await buildPilotReadiness();
    expect(r.checks.filter(c => c.id.endsWith(":worker"))).toHaveLength(10);
    expect(byId(r, "pilot_candidates").detail).toContain("first 10");
  });
});

describe("per-candidate checks", () => {
  const pilot = { pilotRows: [{ id: CAND, name: "Ada" }] };
  it("passes worker, ready and pdf when all present", async () => {
    setupDb({ ...pilot, workers: { [CAND]: 1 }, ready: [{ id: CAND, ready: "2", with_pdf: "2" }] });
    const r = await buildPilotReadiness();
    for (const part of ["worker", "ready", "pdf"]) expect(byId(r, `candidate:${CAND}:${part}`).status).toBe("pass");
  });
  it("fails each independently with a fix sentence", async () => {
    setupDb({ ...pilot, workers: {}, ready: [{ id: CAND, ready: "3", with_pdf: "1" }] });
    const r = await buildPilotReadiness();
    expect(byId(r, `candidate:${CAND}:worker`).status).toBe("fail");
    expect(byId(r, `candidate:${CAND}:ready`).status).toBe("pass");
    const pdf = byId(r, `candidate:${CAND}:pdf`);
    expect(pdf.status).toBe("fail");
    expect(pdf.detail).toContain("1 of 3");
    expect(pdf.fix.length).toBeGreaterThan(10);
  });
  it("fails ready and leaves pdf unknown when no ticket is ready", async () => {
    setupDb({ ...pilot, workers: { [CAND]: 1 } });
    const r = await buildPilotReadiness();
    expect(byId(r, `candidate:${CAND}:ready`).status).toBe("fail");
    expect(byId(r, `candidate:${CAND}:pdf`).status).toBe("unknown");
  });
  it("is unknown naming the table when tables are missing or a query errors", async () => {
    setupDb({ ...pilot, tables: { application_resume_exports: false, browser_worker_queue_workers: false } });
    let r = await buildPilotReadiness();
    expect(byId(r, `candidate:${CAND}:worker`).detail).toContain("browser_worker_queue_workers");
    expect(byId(r, `candidate:${CAND}:pdf`).detail).toContain("application_resume_exports");
    expect(byId(r, `candidate:${CAND}:ready`).status).toBe("fail"); // needs only applications
    setupDb({ ...pilot, workers: pgMissing("browser_worker_queue_workers"), ready: new Error("x") });
    r = await buildPilotReadiness();
    expect(byId(r, `candidate:${CAND}:worker`).status).toBe("unknown");
    expect(byId(r, `candidate:${CAND}:worker`).detail).toContain("browser_worker_queue_workers");
    expect(byId(r, `candidate:${CAND}:ready`).status).toBe("unknown");
    expect(byId(r, `candidate:${CAND}:pdf`).status).toBe("unknown");
  });
});

describe("ATS origins", () => {
  it("is unknown (explained) when ATS preparation is not effective", async () => {
    const check = byId(await buildPilotReadiness(), "ats_origins");
    expect(check.status).toBe("unknown");
    expect(mocks.ats).not.toHaveBeenCalled();
  });
  it("passes with origins and fails without when effective", async () => {
    mocks.controls.mockResolvedValue(controlStates({ ats_preparation: { dbEnabled: true, effective: true } }));
    mocks.ats.mockReturnValue([{ origin: "https://a.example", portal: "greenhouse" }]);
    expect(byId(await buildPilotReadiness(), "ats_origins").status).toBe("pass");
    mocks.ats.mockReturnValue([]);
    const fail = byId(await buildPilotReadiness(), "ats_origins");
    expect(fail.status).toBe("fail");
    expect(fail.fix).toContain("AI_APPLY_ATS_PREPARATION_SITES");
  });
});

describe("agents", () => {
  it("passes with modes counted, fails when any agent is in auto, unknown when missing", async () => {
    setupDb({ agents: [{ mode: "shadow", n: "4" }, { mode: "suggest", n: "2" }] });
    const ok = byId(await buildPilotReadiness(), "agents");
    expect(ok.status).toBe("pass");
    expect(ok.detail).toContain("6 AI Apply agents");
    expect(ok.detail).toContain("4 shadow");
    setupDb({ agents: [{ mode: "auto", n: "1" }, { mode: "off", n: "5" }] });
    expect(byId(await buildPilotReadiness(), "agents").status).toBe("fail");
    setupDb({ tables: { ai_apply_agent_settings: false } });
    const missing = byId(await buildPilotReadiness(), "agents");
    expect(missing.status).toBe("unknown");
    expect(missing.detail).toContain("ai_apply_agent_settings");
  });
});

describe("worker online", () => {
  it("passes, fails, and is unknown", async () => {
    expect(byId(await buildPilotReadiness(), "worker_online").status).toBe("pass");
    setupDb({ online: { online: "0", total: "1" } });
    const fail = byId(await buildPilotReadiness(), "worker_online");
    expect(fail.status).toBe("fail");
    expect(fail.detail).toContain("1 registered lab PC,");
    setupDb({ tables: { browser_worker_queue_workers: false } });
    expect(byId(await buildPilotReadiness(), "worker_online").status).toBe("unknown");
  });
});

describe("result shape", () => {
  it("summarises, never throws on total failure, and leaks no env values", async () => {
    vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
    vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS", ENV_CAND);
    vi.stubEnv("DATABASE_URL", "postgresql://user:changeme-hunter2@db.example/x");
    mocks.query.mockRejectedValue(new Error("password hunter2"));
    mocks.controls.mockRejectedValue(new Error("nope"));
    const r = await buildPilotReadiness();
    expect(r.summary.pass + r.summary.fail + r.summary.unknown).toBe(r.checks.length);
    expect(r.ready).toBe(false);
    for (const c of r.checks) {
      expect(["pass", "fail", "unknown"]).toContain(c.status);
      expect(c.fix.length).toBeGreaterThan(0);
    }
    expect(JSON.stringify(r)).not.toMatch(/hunter2|db\.example/);
  });
  it("is ready only when every check passes", async () => {
    mocks.controls.mockResolvedValue(controlStates({ ats_preparation: { dbEnabled: true, effective: true } }));
    mocks.ats.mockReturnValue([{ origin: "https://a.example", portal: "p" }]);
    setupDb({ pilotRows: [{ id: CAND, name: "Ada" }], workers: { [CAND]: 1 }, ready: [{ id: CAND, ready: "1", with_pdf: "1" }] });
    const r = await buildPilotReadiness();
    expect(r.checks.filter(c => c.status !== "pass")).toEqual([]);
    expect(r.ready).toBe(true);
  });
});
