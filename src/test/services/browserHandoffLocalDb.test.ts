import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { it, expect, vi } from "vitest";
import { aeHandoffAction, expireHandoffs, listAeAssist, pollBrowserHandoff, reportBrowserHandoff, workerHandoffAction } from
  "@/server/services/browserHandoffService";
import { recordBrowserQueueResult } from "@/server/services/browserWorkerQueueService";

const localUrl = process.env.DATABASE_URL || "";
const explicitlyLocal = process.env.RUN_LOCAL_HANDOFF_DB_TESTS === "true" && (() => {
  try { return ["127.0.0.1", "localhost"].includes(new URL(localUrl).hostname); }
  catch { return false; }
})();
const schema = `browser_handoff_${randomUUID().replaceAll("-", "")}`;

it.skipIf(!explicitlyLocal)("claims, focuses, resumes a gate, and audits a real PostgreSQL handoff transaction", async () => {
  const client = new Client({ connectionString: localUrl });
  await client.connect();
  try {
    const serviceUrl = new URL(localUrl);
    serviceUrl.searchParams.set("options", `-c search_path=${schema}`);
    vi.stubEnv("DATABASE_URL", serviceUrl.toString());
    vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "true");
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
    await client.query(readFileSync("sql/neon_fixes/165_ae_live_browser_handoff.sql", "utf8"));
    await client.query(readFileSync("sql/neon_fixes/170_parked_browser_handoffs.sql", "utf8"));
    const [aeId, otherAeId, candidateId, jobId, applicationId, workerId, requestId, gateKey] =
      Array.from({ length: 8 }, () => randomUUID());
    const credential = `tbwq_${"a".repeat(64)}`;
    const lease = `tblq_${"b".repeat(64)}`;
    const hash = (value: string) => createHash("sha256").update(value).digest("hex");
    await client.query("INSERT INTO profiles(user_id,display_name) VALUES($1,'AE One'),($2,'AE Two')", [aeId, otherAeId]);
    await client.query("INSERT INTO candidates(id,name) VALUES($1,'Test Candidate')", [candidateId]);
    await client.query("INSERT INTO jobs(id,title,company) VALUES($1,'Test Role','Test Employer')", [jobId]);
    await client.query("INSERT INTO applications(id,candidate_id,job_id,assigned_to_user_id,ae_stage,app_number) VALUES($1,$2,$3,$4,'ready_for_application',40001)",
      [applicationId, candidateId, jobId, aeId]);
    await client.query("INSERT INTO browser_worker_queue_workers(id,credential_hash,label) VALUES($1,$2,'Lab PC')", [workerId, hash(credential)]);
    await client.query(`INSERT INTO browser_worker_queue_jobs(id,worker_id,application_id,candidate_id,job_id,status,
        lease_token_hash,lease_expires_at,profile_version,queue_lane,job_url,browser_policy,attempt)
      VALUES($1,$2,$3,$4,$5,'leased',$6,now()+interval '5 minutes','v1','ai_apply',
        'https://www.linkedin.com/jobs/view/123/', '{"kind":"linkedin_easy_apply"}',1)`,
      [requestId, workerId, applicationId, candidateId, jobId, hash(lease)]);
    const request = new Request("http://localhost", { headers: { Authorization: `Bearer ${credential}`,
      "X-Browser-Worker-Lease": lease } });
    const created = await reportBrowserHandoff(request, requestId,
      { gateKey, phase: "gate", reason: "captcha_required", origin: "https://www.linkedin.com", profileVersion: "v1" });
    expect(created.status).toBe("queued");
    const desk = await listAeAssist(aeId, false);
    expect(desk.handoffs).toHaveLength(1);
    expect(desk.reviewTickets).toHaveLength(1);
    expect((await aeHandoffAction(created.ticketId, aeId, false, { action: "claim" })).status).toBe("claimed");
    await expect(aeHandoffAction(created.ticketId, otherAeId, false, { action: "claim" })).rejects.toMatchObject({ status: 409 });
    expect((await aeHandoffAction(created.ticketId, aeId, false, { action: "focus" })).status).toBe("focus_requested");
    expect((await pollBrowserHandoff(request, created.ticketId)).status).toBe("focus_requested");
    expect((await workerHandoffAction(request, created.ticketId, { action: "focused" })).status).toBe("focused");
    await expect(aeHandoffAction(created.ticketId, aeId, false, { action: "submit" })).rejects.toMatchObject({ status: 400 });
    expect((await aeHandoffAction(created.ticketId, aeId, false, { action: "resume" })).status).toBe("resume_requested");
    expect((await workerHandoffAction(request, created.ticketId, { action: "resolved" })).status).toBe("resolved");
    const events = await client.query("SELECT action FROM browser_handoff_events WHERE ticket_id=$1 ORDER BY id", [created.ticketId]);
    expect(events.rows.map(row => row.action)).toEqual(["detected", "claim", "focus", "focused", "resume", "resolved"]);
    const next = await reportBrowserHandoff(request, requestId,
      { gateKey: randomUUID(), phase: "gate", reason: "captcha_required", origin: "https://www.linkedin.com", profileVersion: "v1" });
    await aeHandoffAction(next.ticketId, aeId, false, { action: "claim" });
    await aeHandoffAction(next.ticketId, aeId, false, { action: "focus" });
    await workerHandoffAction(request, next.ticketId, { action: "focused" });
    await client.query("UPDATE browser_handoff_tickets SET ae_lease_expires_at=now()-interval '1 second' WHERE id=$1", [next.ticketId]);
    const reclaimedDesk = await listAeAssist(otherAeId, true);
    expect(reclaimedDesk.handoffs.find((ticket: { id: string }) => ticket.id === next.ticketId)?.status).toBe("queued");
    await expect(aeHandoffAction(next.ticketId, aeId, false, { action: "submit" })).rejects.toMatchObject({ status: 400 });
    expect((await aeHandoffAction(next.ticketId, otherAeId, true, { action: "claim" })).status).toBe("claimed");
    expect((await workerHandoffAction(request, next.ticketId, { action: "park" })).status).toBe("parked");
    expect(await workerHandoffAction(request, next.ticketId, { action: "park" })).toMatchObject({
      status: "parked", duplicate: true,
    });
    const parked = await client.query("SELECT status,lease_token_hash,lease_expires_at FROM browser_worker_queue_jobs WHERE id=$1", [requestId]);
    expect(parked.rows[0]).toMatchObject({ status: "parked", lease_token_hash: null, lease_expires_at: null });
    await expect(pollBrowserHandoff(request, next.ticketId)).rejects.toMatchObject({ status: 409 });

    const cancelledRequest = randomUUID(), cancelledTicket = randomUUID(), cancelledApp = randomUUID();
    await client.query(`INSERT INTO applications(id,candidate_id,job_id,ae_stage,application_stage,applied_at,ae_applied_at,app_number)
      VALUES($1,$2,$3,'ready_for_application','ready_for_application',NULL,NULL,701)`, [cancelledApp,candidateId,jobId]);
    await client.query(`INSERT INTO browser_worker_queue_jobs(id,worker_id,application_id,candidate_id,job_id,status,
      lease_token_hash,lease_expires_at,profile_version,queue_lane,job_url,attempt)
      VALUES($1,$2,$3,$4,$5,'parked',NULL,NULL,'v1','ai_apply','https://www.linkedin.com/jobs/view/789/',1)`,
    [cancelledRequest,workerId,cancelledApp,candidateId,jobId]);
    await client.query(`INSERT INTO browser_handoff_tickets(id,request_id,worker_id,attempt,gate_key,phase,reason,origin,
      profile_version,status,deadline_at)
      VALUES($1,$2,$3,1,$4,'gate','captcha_required','https://www.linkedin.com','v1','parked',now()+interval '24 hours')`,
    [cancelledTicket,cancelledRequest,workerId,randomUUID()]);
    const cancelled = await aeHandoffAction(cancelledTicket,aeId,false,{action:'cancel'});
    expect(cancelled.status).toBe('unresolved');
    const closed = await client.query(`SELECT q.status,q.result->>'reason' AS reason,a.applied_at,a.ae_applied_at,t.status AS handoff
      FROM browser_worker_queue_jobs q JOIN applications a ON a.id=q.application_id
      JOIN browser_handoff_tickets t ON t.request_id=q.id WHERE q.id=$1`, [cancelledRequest]);
    expect(closed.rows[0]).toMatchObject({status:'needs_human',reason:'parked_cancelled',applied_at:null,ae_applied_at:null,handoff:'unresolved'});

    const expiredRequest = randomUUID(), expiredTicket = randomUUID(), expiredApp = randomUUID();
    await client.query(`INSERT INTO applications(id,candidate_id,job_id,ae_stage,application_stage,applied_at,ae_applied_at,app_number)
      VALUES($1,$2,$3,'ready_for_application','ready_for_application',NULL,NULL,702)`, [expiredApp,candidateId,jobId]);
    await client.query(`INSERT INTO browser_worker_queue_jobs(id,worker_id,application_id,candidate_id,job_id,status,
      lease_token_hash,lease_expires_at,profile_version,queue_lane,job_url,attempt)
      VALUES($1,$2,$3,$4,$5,'parked',NULL,NULL,'v1','ai_apply','https://www.linkedin.com/jobs/view/790/',1)`,
    [expiredRequest,workerId,expiredApp,candidateId,jobId]);
    await client.query(`INSERT INTO browser_handoff_tickets(id,request_id,worker_id,attempt,gate_key,phase,reason,origin,
      profile_version,status,deadline_at,created_at)
      VALUES($1,$2,$3,1,$4,'gate','captcha_required','https://www.linkedin.com','v1','parked',now()+interval '24 hours',now()-interval '49 hours')`,
    [expiredTicket,expiredRequest,workerId,randomUUID()]);
    await client.query(`INSERT INTO browser_handoff_events(ticket_id,actor_type,action,to_status)
      VALUES($1,'worker','park','parked'),($1,'worker','park','parked'),($1,'worker','park','parked')`,[expiredTicket]);
    await expireHandoffs();
    const exhausted = await client.query(`SELECT q.status,q.result->>'reason' AS reason,t.status AS handoff
      FROM browser_worker_queue_jobs q JOIN browser_handoff_tickets t ON t.request_id=q.id WHERE q.id=$1`, [expiredRequest]);
    expect(exhausted.rows[0]).toMatchObject({status:'needs_human',reason:'parked_gate_exhausted',handoff:'expired'});
    await expect(recordBrowserQueueResult(request, requestId,
      { status: "needs_human", reason: "captcha_required" })).rejects.toMatchObject({ status: 409 });
    const otherJobId = randomUUID();
    await client.query(`INSERT INTO browser_worker_queue_jobs(id,worker_id,application_id,candidate_id,job_id,status,
      lease_token_hash,lease_expires_at,profile_version,queue_lane,job_url,attempt)
      VALUES($1,$2,$3,$4,$5,'leased',$6,now()+interval '5 minutes','v1','ai_apply',
        'https://www.linkedin.com/jobs/view/456/',1)`,
    [otherJobId,workerId,randomUUID(),candidateId,jobId,hash(lease)]);
    await expect(aeHandoffAction(next.ticketId, aeId, false, { action: "claim" })).rejects.toMatchObject({ status: 409 });
    expect((await aeHandoffAction(next.ticketId, aeId, false, { action: "resume" })).status).toBe("resumed");
    const resumed = await client.query("SELECT status,parked_resume_pending,pickup_after,attempt FROM browser_worker_queue_jobs WHERE id=$1", [requestId]);
    expect(resumed.rows[0]).toMatchObject({ status: "queued", parked_resume_pending: true, attempt: 1 });
    expect(resumed.rows[0].pickup_after).not.toBeNull();
    await expect(pollBrowserHandoff(request, next.ticketId)).rejects.toMatchObject({ status: 409 });
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await client.end();
    vi.unstubAllEnvs();
  }
});

it.skipIf(!explicitlyLocal)("reapplies migration 170 without changing its parked constraints or indexes", async () => {
  const migrationSchema = `parked_migration_${randomUUID().replaceAll("-", "")}`;
  const client = new Client({ connectionString: localUrl });
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA ${migrationSchema}; SET search_path=${migrationSchema};
      CREATE TABLE browser_worker_queue_jobs (
        application_id uuid NOT NULL,
        status text NOT NULL,
        attempt integer NOT NULL DEFAULT 0,
        profile_version text,
        lease_token_hash text,
        lease_expires_at timestamptz,
        result jsonb,
        result_hash text,
        completed_at timestamptz,
        started_at timestamptz,
        pickup_after timestamptz,
        queue_lane text
      );
      ALTER TABLE browser_worker_queue_jobs ADD CONSTRAINT browser_worker_queue_jobs_status_check
        CHECK (status IN ('queued','leased','prepared','needs_human','failed','submission_unknown'));
      CREATE UNIQUE INDEX browser_worker_queue_active_application ON browser_worker_queue_jobs(application_id)
        WHERE status IN ('queued','leased','submission_unknown');
      CREATE TABLE browser_handoff_tickets (status text NOT NULL);
      ALTER TABLE browser_handoff_tickets ADD CONSTRAINT browser_handoff_tickets_status_check CHECK
        (status IN ('queued','claimed','focus_requested','focused','resume_requested','resolved','unresolved','expired'));
    `);

    const migration = readFileSync("sql/neon_fixes/170_parked_browser_handoffs.sql", "utf8");
    const snapshot = async () => ({
      constraints: (await client.query(`SELECT conname,oid::text AS oid,pg_get_constraintdef(oid) AS definition
        FROM pg_constraint WHERE connamespace=current_schema()::regnamespace
          AND conrelid IN ('browser_worker_queue_jobs'::regclass,'browser_handoff_tickets'::regclass)
        ORDER BY conname`)).rows,
      indexes: (await client.query(`SELECT index_class.relname, index_class.oid::text AS oid,
          pg_get_indexdef(index_class.oid) AS definition
        FROM pg_index JOIN pg_class AS index_class ON index_class.oid=pg_index.indexrelid
        WHERE pg_index.indrelid='browser_worker_queue_jobs'::regclass ORDER BY index_class.relname`)).rows,
      columns: (await client.query(`SELECT table_name,column_name,udt_name,is_nullable,column_default
        FROM information_schema.columns WHERE table_schema=current_schema()
          AND table_name IN ('browser_worker_queue_jobs','browser_handoff_tickets')
        ORDER BY table_name,column_name`)).rows,
      function: (await client.query(`SELECT p.oid::text AS oid,p.prosrc AS source
        FROM pg_proc AS p JOIN pg_namespace AS n ON n.oid=p.pronamespace
        WHERE n.nspname=current_schema() AND p.proname='protect_browser_worker_queue_job'`)).rows,
    });

    await client.query(migration);
    const afterFirst = await snapshot();
    const queueConstraintNames = afterFirst.constraints
      .filter((constraint: { conname: string }) => constraint.conname.startsWith("browser_worker_queue_park_"))
      .map((constraint: { conname: string }) => constraint.conname);
    expect(queueConstraintNames).toEqual([
      "browser_worker_queue_park_lease_check",
      "browser_worker_queue_park_pending_check",
      "browser_worker_queue_park_result_check",
      "browser_worker_queue_park_status_check",
    ]);
    const constraintNames = afterFirst.constraints.map((constraint: { conname: string }) => constraint.conname);
    expect(constraintNames).toContain("browser_handoff_park_status_check");
    expect(constraintNames).not.toContain("browser_worker_queue_jobs_status_check");
    const activeIndex = afterFirst.indexes.find((index: { relname: string }) =>
      index.relname === "browser_worker_queue_active_application_with_parked");
    expect(activeIndex).toBeDefined();
    for (const status of ["queued", "leased", "parked", "submission_unknown"]) {
      expect(activeIndex?.definition).toContain(`'${status}'`);
    }
    expect(afterFirst.indexes.map((index: { relname: string }) => index.relname))
      .not.toContain("browser_worker_queue_active_application");

    await client.query(migration);
    expect(await snapshot()).toEqual(afterFirst);
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS ${migrationSchema} CASCADE`);
    await client.end();
  }
});
