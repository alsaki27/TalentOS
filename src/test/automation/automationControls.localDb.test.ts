import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const localUrl = process.env.AI_APPLY_TICKET_TEST_DB || "";
const enabled = (() => {
  try { return ["127.0.0.1", "localhost", "::1"].includes(new URL(localUrl).hostname); } catch { return false; }
})();
const schema = `automation_${randomUUID().replaceAll("-", "")}`;
const migration = readFileSync("sql/neon_fixes/182_automation_controls.sql", "utf8");
let client: Client;

beforeAll(async () => {
  if (!enabled) return;
  client = new Client({ connectionString: localUrl });
  await client.connect();
  await client.query(`CREATE SCHEMA ${schema}; SET search_path=${schema};
    CREATE TABLE candidates(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text);
    CREATE TABLE applications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), candidate_id uuid);`);
  const serviceUrl = new URL(localUrl);
  serviceUrl.searchParams.set("options", `-c search_path=${schema}`);
  vi.stubEnv("DATABASE_URL", serviceUrl.toString());
});

afterAll(async () => {
  if (!enabled) return;
  await client.query(`DROP SCHEMA ${schema} CASCADE`);
  await client.end();
  vi.unstubAllEnvs();
});

describe.skipIf(!enabled)("automation controls (loopback PostgreSQL)", () => {
  it("reads as off and not paused before migration 182, without throwing", async () => {
    const svc = await import("@/server/services/automationControls");
    svc.clearAutomationControlCache();
    expect((await svc.listAutomationControlStates()).every(state => !state.effective)).toBe(true);
    expect(await svc.isAiApplyPaused()).toBe(false);
    await expect(svc.setAutomationControl("ai_apply_pause_all", true, "Stop it", null)).rejects.toMatchObject({ code: "not_installed" });
  });

  it("applies migration 182 twice, seeds seven disabled keys and keeps changes on the second run", async () => {
    await client.query(migration);
    const seeded = await client.query("SELECT key, enabled FROM automation_controls ORDER BY key");
    expect(seeded.rows).toHaveLength(7);
    expect(seeded.rows.every(row => row.enabled === false)).toBe(true);
    await client.query("UPDATE automation_controls SET enabled=true, reason='kept' WHERE key='ats_preparation'");
    await client.query(migration);
    const again = await client.query("SELECT count(*)::int AS n, bool_or(enabled) AS any_on FROM automation_controls");
    expect(again.rows[0]).toEqual({ n: 7, any_on: true });
    await client.query("UPDATE automation_controls SET enabled=false, reason=NULL WHERE key='ats_preparation'");
    await expect(client.query("INSERT INTO automation_controls(key) VALUES ('bogus')")).rejects.toThrow();
  });

  it("enforces the environment ceiling, then turns a control on and pause overrides it", async () => {
    const svc = await import("@/server/services/automationControls");
    svc.clearAutomationControlCache();
    await expect(svc.setAutomationControl("ae_live_handoff", true, "Pilot week", null))
      .rejects.toMatchObject({ code: "env_ceiling_off", status: 409 });
    vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "true");
    const on = await svc.setAutomationControl("ae_live_handoff", true, "Pilot week", null);
    expect(on).toMatchObject({ dbEnabled: true, envAllows: true, effective: true, reason: "Pilot week" });
    expect(await svc.isAutomationEffective("ae_live_handoff")).toBe(true);
    await svc.setAutomationControl("ai_apply_pause_all", true, "Incident", null);
    expect(await svc.isAiApplyPaused()).toBe(true);
    expect(await svc.isAutomationEffective("ae_live_handoff")).toBe(false);
    await svc.setAutomationControl("ai_apply_pause_all", false, "Resolved", null);
    expect(await svc.isAutomationEffective("ae_live_handoff")).toBe(true);
    await svc.setAutomationControl("ae_live_handoff", false, "Done", null);
    expect(await svc.isAutomationEffective("ae_live_handoff")).toBe(false);
  });

  it("enrolls DB pilot candidates in SQL only when effective, on top of the env pilot", async () => {
    const [envCand, dbCand, inactiveCand, otherCand] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    for (const id of [envCand, dbCand, inactiveCand, otherCand]) {
      await client.query("INSERT INTO candidates(id,name) VALUES($1,'T')", [id]);
      await client.query("INSERT INTO applications(candidate_id) VALUES($1)", [id]);
    }
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
    vi.stubEnv("AI_APPLY_PILOT_SOURCE", "database");
    vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS", envCand);
    const svc = await import("@/server/services/automationControls");
    const enrollment = await import("@/server/services/aiApplyEnrollment");
    const enrolled = async () => {
      await svc.refreshAutomationSnapshot(true);
      const rows = await client.query(`SELECT a.candidate_id FROM applications a WHERE ${enrollment.aiApplyEnrollmentSql("a")}`);
      return rows.rows.map(row => row.candidate_id).sort();
    };
    const list = await svc.addPilotCandidate(dbCand, "first", null);
    expect(list).toMatchObject({ candidateId: dbCand, active: true });
    await svc.addPilotCandidate(inactiveCand, null, null);
    await client.query("UPDATE ai_apply_pilot_candidates SET active=false WHERE candidate_id=$1", [inactiveCand]);

    // Control still off: exactly today's env behaviour.
    expect(await enrolled()).toEqual([envCand]);
    expect(enrollment.isAiApplyEnrolled(dbCand, randomUUID())).toBe(false);

    await svc.setAutomationControl("ai_apply_db_pilot_enrollment", true, "Use the list", null);
    await svc.refreshAutomationSnapshot(true);
    expect(await enrolled()).toEqual([envCand, dbCand].sort());
    expect(enrollment.isAiApplyEnrolled(dbCand, randomUUID())).toBe(true);
    expect(enrollment.isAiApplyEnrolled(inactiveCand, randomUUID())).toBe(false);
    expect(enrollment.isAiApplyEnrolled(otherCand, randomUUID())).toBe(false);

    // Pause removes the DB list and leaves the env candidate as today.
    await svc.setAutomationControl("ai_apply_pause_all", true, "Incident", null);
    expect(await enrolled()).toEqual([envCand]);
    await svc.setAutomationControl("ai_apply_pause_all", false, "Resolved", null);

    expect((await svc.listPilotCandidates())?.map(c => c.candidateId).sort()).toEqual([dbCand, inactiveCand].sort());
    expect(await svc.removePilotCandidate(dbCand)).toBe(true);
    expect(await enrolled()).toEqual([envCand]);
    await svc.setAutomationControl("ai_apply_db_pilot_enrollment", false, "Done", null);
  });
});
