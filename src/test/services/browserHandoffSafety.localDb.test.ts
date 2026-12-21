import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAutomationControlCache } from "@/server/services/automationControls";
import { aeHandoffAction, expireHandoffs, listAeAssist, pollBrowserHandoff, reportBrowserHandoff, workerHandoffAction } from
  "@/server/services/browserHandoffService";

const localUrl = process.env.DATABASE_URL || "";
const explicitlyLocal = process.env.RUN_LOCAL_HANDOFF_DB_TESTS === "true" && (() => {
  try { return ["127.0.0.1", "localhost"].includes(new URL(localUrl).hostname); } catch { return false; }
})();
const schema = `browser_handoff_safety_${randomUUID().replaceAll("-", "")}`;
const client = new Client({ connectionString: localUrl });
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

describe.skipIf(!explicitlyLocal)("C2.2 existing handoff safety in isolated PostgreSQL", () => {
  let serviceUrl: string;
  beforeAll(async () => {
    await client.connect();
    const isolated = new URL(localUrl);
    isolated.searchParams.set("options", `-c search_path=${schema}`);
    serviceUrl = isolated.toString();
    await client.query(`CREATE SCHEMA ${schema}; SET search_path=${schema};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY,display_name text);
      CREATE TABLE candidates(id uuid PRIMARY KEY,name text);
      CREATE TABLE jobs(id uuid PRIMARY KEY,title text,company text,is_active boolean DEFAULT true);
      CREATE TABLE applications(id uuid PRIMARY KEY,candidate_id uuid,job_id uuid,assigned_to_user_id uuid,
        ae_stage text,application_stage text,applied_at timestamptz,ae_applied_at timestamptz,app_number integer,updated_at timestamptz DEFAULT now());
      CREATE TABLE browser_worker_queue_workers(id uuid PRIMARY KEY,credential_hash text,revoked_at timestamptz,label text);
      CREATE TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY,worker_id uuid,application_id uuid,candidate_id uuid,job_id uuid,
        status text,lease_token_hash text,lease_expires_at timestamptz,profile_version text,queue_lane text,
        job_url text,browser_policy jsonb,attempt integer,started_at timestamptz,pickup_after timestamptz,
        completed_at timestamptz,result jsonb,result_hash text,created_at timestamptz DEFAULT now());
      CREATE UNIQUE INDEX browser_worker_queue_worker_lease ON browser_worker_queue_jobs(worker_id) WHERE status='leased';
      CREATE TABLE browser_worker_submission_attempts(application_id uuid);`);
    for (const migration of ["165_ae_live_browser_handoff.sql", "170_parked_browser_handoffs.sql", "182_automation_controls.sql", "200_worker_ai_apply_concurrency.sql"]) {
      await client.query(readFileSync(`sql/neon_fixes/${migration}`, "utf8"));
    }
  });
  beforeEach(async () => {
    vi.stubEnv("DATABASE_URL", serviceUrl);
    vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "true");
    await client.query("UPDATE automation_controls SET enabled=(key='ae_live_handoff')");
    clearAutomationControlCache();
  });
  afterEach(() => { vi.unstubAllEnvs(); clearAutomationControlCache(); });
  afterAll(async () => {
    await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await client.end();
  });

  async function world(reason = "captcha_required") {
    const [ae, candidate, job, app, worker, requestId, gateKey] = Array.from({ length: 7 }, () => randomUUID());
    const credential = `tbwq_${randomUUID().replaceAll("-", "").repeat(2)}`;
    const lease = `tblq_${randomUUID().replaceAll("-", "").repeat(2)}`;
    await client.query("INSERT INTO profiles VALUES($1,'Synthetic AE')", [ae]);
    await client.query("INSERT INTO candidates VALUES($1,'Synthetic Candidate')", [candidate]);
    await client.query("INSERT INTO jobs(id,title,company) VALUES($1,'Synthetic Role','Synthetic Employer')", [job]);
    await client.query(`INSERT INTO applications(id,candidate_id,job_id,assigned_to_user_id,ae_stage,application_stage,app_number)
      VALUES($1,$2,$3,$4,'ready_for_application','ready_for_application',1)`, [app, candidate, job, ae]);
    await client.query("INSERT INTO browser_worker_queue_workers(id,credential_hash,label) VALUES($1,$2,'Synthetic PC')", [worker, hash(credential)]);
    await client.query(`INSERT INTO browser_worker_queue_jobs(id,worker_id,application_id,candidate_id,job_id,status,
      lease_token_hash,lease_expires_at,profile_version,queue_lane,job_url,browser_policy,attempt)
      VALUES($1,$2,$3,$4,$5,'leased',$6,now()+interval '5 minutes','v1','ai_apply','https://example.test/jobs/1',
        '{"kind":"ats_preparation"}',1)`, [requestId, worker, app, candidate, job, hash(lease)]);
    const request = new Request("http://localhost", { headers: { authorization: `Bearer ${credential}`, "X-Browser-Worker-Lease": lease } });
    const gate = { gateKey, phase: "gate", reason, origin: "https://example.test", profileVersion: "v1" };
    const created = await reportBrowserHandoff(request, requestId, gate);
    const stage = async () => (await client.query("SELECT ae_stage,application_stage,applied_at,ae_applied_at FROM applications WHERE id=$1", [app])).rows[0];
    const jobState = async () => (await client.query("SELECT status,lease_token_hash,lease_expires_at,result,parked_resume_pending FROM browser_worker_queue_jobs WHERE id=$1", [requestId])).rows[0];
    return { ae, app, worker, requestId, gate, request, ticket: created.ticketId, stage, jobState };
  }
  type World = Awaited<ReturnType<typeof world>>;
  async function focus(f: World) {
    await aeHandoffAction(f.ticket, f.ae, false, { action: "claim" });
    await aeHandoffAction(f.ticket, f.ae, false, { action: "focus" });
    await workerHandoffAction(f.request, f.ticket, { action: "focused" });
  }
  async function pause() {
    await client.query("UPDATE automation_controls SET enabled=true WHERE key='ai_apply_pause_all'");
    clearAutomationControlCache();
  }

  it("two AEs on concurrent profiles have one interactive owner per lab worker and a safe retry", async () => {
    const first = await world("mfa_required");
    const second = await world("phone_verification_required");
    // Migration 200 permits parallel leases for distinct candidates.
    await client.query("UPDATE browser_worker_queue_jobs SET worker_id=$1 WHERE id=$2", [first.worker, second.requestId]);
    await client.query("UPDATE browser_handoff_tickets SET worker_id=$1 WHERE id=$2", [first.worker, second.ticket]);
    const gates = [first, second];
    const results = await Promise.allSettled(gates.map(g => aeHandoffAction(g.ticket, g.ae, false, { action: "claim" })));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const i = results.findIndex(r => r.status === "rejected");
    expect(results[i]).toMatchObject({ status: "rejected", reason: { status: 409 } });
    const owner = gates[1-i], waiting = gates[i];
    await expect(aeHandoffAction(owner.ticket, waiting.ae, true, { action: "focus" })).rejects.toMatchObject({ status: 409 });
    await expect(aeHandoffAction(waiting.ticket, waiting.ae, false, { action: "focus" })).rejects.toMatchObject({ status: 409 });
    expect((await client.query("SELECT status,ae_user_id FROM browser_handoff_tickets WHERE id=$1",
      [waiting.ticket])).rows[0]).toEqual({ status: "queued", ae_user_id: null });
    await aeHandoffAction(owner.ticket, owner.ae, false, { action: "release" });
    await expect(aeHandoffAction(waiting.ticket, waiting.ae, false, { action: "claim" })).resolves.toMatchObject({ status: "claimed" });
    expect((await client.query("SELECT count(*)::int AS n FROM browser_handoff_events WHERE ticket_id=$1 AND action='claim'",
      [waiting.ticket])).rows[0].n).toBe(1);
  });

  it("different labs can give their own AEs focus without sharing candidate tabs", async () => {
    const first = await world("sms_verification_required");
    const second = await world("mfa_required");
    await Promise.all([focus(first), focus(second)]);
    await expect(pollBrowserHandoff(first.request, second.ticket)).rejects.toMatchObject({ status: 409 });
    await expect(workerHandoffAction(second.request, first.ticket, { action: "focused" })).rejects.toMatchObject({ status: 409 });
    for (const gate of [first,second]) expect((await pollBrowserHandoff(gate.request,gate.ticket)).status).toBe("focused");
  });

  it("Pause all denies new work while the owning AE and bound worker finish an existing live gate", async () => {
    const f = await world("employer_sign_in_required");
    await focus(f);
    const beforeStage = await f.stage();
    await pause();
    const desk = await listAeAssist(f.ae, false);
    expect(desk.enabled).toBe(false);
    expect(desk.handoffs.map(ticket => ticket.id)).toContain(f.ticket);
    await expect(reportBrowserHandoff(f.request, f.requestId, { ...f.gate, gateKey: randomUUID() })).rejects.toMatchObject({ status: 404 });
    await expect(aeHandoffAction(f.ticket, f.ae, false, { action: "claim" })).rejects.toMatchObject({ status: 404 });
    expect((await pollBrowserHandoff(f.request, f.ticket)).status).toBe("focused");
    await aeHandoffAction(f.ticket, f.ae, false, { action: "resume" });
    expect((await workerHandoffAction(f.request, f.ticket, { action: "resolved" })).status).toBe("resolved");
    expect(await f.stage()).toEqual(beforeStage);
  });

  it("Pause all retains a parked ticket without requeueing it and still permits assigned cancellation", async () => {
    const f = await world();
    await workerHandoffAction(f.request, f.ticket, { action: "park" });
    const before = await f.jobState(), beforeStage = await f.stage();
    await pause();
    await expect(aeHandoffAction(f.ticket, f.ae, false, { action: "resume" })).rejects.toMatchObject({ status: 409 });
    expect(await f.jobState()).toEqual(before);
    await aeHandoffAction(f.ticket, f.ae, false, { action: "cancel" });
    expect(await f.jobState()).toMatchObject({ status: "needs_human", result: { reason: "parked_cancelled" } });
    expect(await f.stage()).toEqual(beforeStage);
  });

  it.each(["environment", "database"])("hard-off %s stops lease renewal while terminal park remains authenticated and idempotent", async off => {
    const f = await world(), beforeStage = await f.stage();
    if (off === "environment") vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "false");
    else { await client.query("UPDATE automation_controls SET enabled=false WHERE key='ae_live_handoff'"); clearAutomationControlCache(); }
    const before = await f.jobState();
    await expect(pollBrowserHandoff(f.request, f.ticket)).rejects.toMatchObject({ status: 404 });
    expect(await f.jobState()).toEqual(before);
    expect((await workerHandoffAction(f.request, f.ticket, { action: "park" })).status).toBe("parked");
    expect(await workerHandoffAction(f.request, f.ticket, { action: "park" })).toMatchObject({ status: "parked", duplicate: true });
    expect(await f.jobState()).toMatchObject({ status: "parked", lease_token_hash: null, lease_expires_at: null });
    expect(await f.stage()).toEqual(beforeStage);
  });

  it.each(["worker", "attempt", "profile"])("a changed %s snapshot cannot attach an old ticket to the current lease", async changed => {
    const f = await world();
    if (changed === "worker") {
      const other = randomUUID();
      await client.query("INSERT INTO browser_worker_queue_workers(id,label) VALUES($1,'Other PC')", [other]);
      await client.query("UPDATE browser_handoff_tickets SET worker_id=$2 WHERE id=$1", [f.ticket, other]);
    } else if (changed === "attempt") await client.query("UPDATE browser_handoff_tickets SET attempt=2 WHERE id=$1", [f.ticket]);
    else await client.query("UPDATE browser_handoff_tickets SET profile_version='different' WHERE id=$1", [f.ticket]);
    const before = await f.jobState(), beforeStage = await f.stage();
    await expect(pollBrowserHandoff(f.request, f.ticket)).rejects.toMatchObject({ status: 409 });
    await expect(workerHandoffAction(f.request, f.ticket, { action: "closed" })).rejects.toMatchObject({ status: 409 });
    await expect(aeHandoffAction(f.ticket, f.ae, false, { action: "claim" })).rejects.toMatchObject({ status: 409 });
    expect(await f.jobState()).toEqual(before);
    expect(await f.stage()).toEqual(beforeStage);
  });

  it("revoked workers cannot keep an interactive AE handoff alive", async () => {
    const f = await world();
    await client.query("UPDATE browser_worker_queue_workers SET revoked_at=now() WHERE id=$1", [f.worker]);
    await expect(aeHandoffAction(f.ticket, f.ae, false, { action: "claim" })).rejects.toMatchObject({ status: 409 });
    await expect(pollBrowserHandoff(f.request, f.ticket)).rejects.toMatchObject({ status: 409 });
  });

  it("a revoked parked worker cannot be requeued by an AE resume", async () => {
    const f = await world();
    await workerHandoffAction(f.request, f.ticket, { action: "park" });
    await client.query("UPDATE browser_worker_queue_workers SET revoked_at=now() WHERE id=$1", [f.worker]);
    const before = await f.jobState();
    await expect(aeHandoffAction(f.ticket, f.ae, false, { action: "resume" })).rejects.toMatchObject({ status: 409 });
    expect(await f.jobState()).toEqual(before);
  });

  it.each(["worker lease", "ticket deadline"])("an acknowledgment replay cannot revive an expired %s", async expired => {
    const f = await world();
    await focus(f);
    await aeHandoffAction(f.ticket, f.ae, false, { action: "resume" });
    await workerHandoffAction(f.request, f.ticket, { action: "resolved" });
    if (expired === "worker lease") await client.query("UPDATE browser_worker_queue_jobs SET lease_expires_at=now()-interval '1 second' WHERE id=$1", [f.requestId]);
    else await client.query("UPDATE browser_handoff_tickets SET deadline_at=now()-interval '1 second' WHERE id=$1", [f.ticket]);
    await expect(workerHandoffAction(f.request, f.ticket, { action: "resolved" })).rejects.toMatchObject({ status: 409 });
    expect((await client.query("SELECT status FROM browser_handoff_tickets WHERE id=$1", [f.ticket])).rows[0].status).toBe("resolved");
  });

  it.each(["three parks", "48 hours", "deadline"])("expiry safely closes a parked gate at the independent %s limit", async limit => {
    const f = await world(), beforeStage = await f.stage();
    await workerHandoffAction(f.request, f.ticket, { action: "park" });
    if (limit === "three parks") await client.query(`INSERT INTO browser_handoff_events(ticket_id,actor_type,action,to_status)
      VALUES($1,'worker','park','parked'),($1,'worker','park','parked')`, [f.ticket]);
    else if (limit === "48 hours") await client.query("UPDATE browser_handoff_tickets SET created_at=now()-interval '49 hours' WHERE id=$1", [f.ticket]);
    else await client.query("UPDATE browser_handoff_tickets SET deadline_at=now()-interval '1 second' WHERE id=$1", [f.ticket]);
    await expireHandoffs();
    expect(await f.jobState()).toMatchObject({ status: "needs_human", result: {
      status: "needs_human", reason: limit === "deadline" ? "parked_gate_expired" : "parked_gate_exhausted",
    } });
    expect((await client.query("SELECT status FROM browser_handoff_tickets WHERE id=$1", [f.ticket])).rows[0].status).toBe("expired");
    expect(await f.stage()).toEqual(beforeStage);
  });

  it("the same reported gate is idempotent and a later resolved challenge creates its own ticket", async () => {
    const f = await world();
    expect((await reportBrowserHandoff(f.request, f.requestId, f.gate)).ticketId).toBe(f.ticket);
    expect((await client.query("SELECT count(*)::int AS n FROM browser_handoff_events WHERE ticket_id=$1 AND action='detected'", [f.ticket])).rows[0].n).toBe(1);
    await focus(f);
    await aeHandoffAction(f.ticket, f.ae, false, { action: "resume" });
    await workerHandoffAction(f.request, f.ticket, { action: "resolved" });
    const next = await reportBrowserHandoff(f.request, f.requestId, { ...f.gate, gateKey: randomUUID() });
    expect(next.ticketId).not.toBe(f.ticket);
    expect(next.status).toBe("queued");
  });
});
