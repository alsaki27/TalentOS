import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { buildAutomationOverview } from "@/server/services/automationOverview";

const localUrl = process.env.DATABASE_URL || "";
const explicitlyLocal = process.env.RUN_LOCAL_HANDOFF_DB_TESTS === "true" && (() => {
  try { return ["127.0.0.1", "localhost"].includes(new URL(localUrl).hostname); }
  catch { return false; }
})();
const populated = `automation_overview_${randomUUID().replaceAll("-", "")}`;
const empty = `automation_overview_empty_${randomUUID().replaceAll("-", "")}`;
const hex = (char: string) => char.repeat(64);
const deps = { controls: async () => [], paused: async () => false };

function useSchema(schema: string) {
  const url = new URL(localUrl);
  url.searchParams.set("options", `-c search_path=${schema}`);
  vi.stubEnv("DATABASE_URL", url.toString());
}

let admin: Client | null = null;
beforeAll(async () => {
  if (!explicitlyLocal) return;
  admin = new Client({ connectionString: localUrl });
  await admin.connect();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (admin) {
    await admin.query(`DROP SCHEMA IF EXISTS ${populated} CASCADE; DROP SCHEMA IF EXISTS ${empty} CASCADE`);
    await admin.end();
  }
});

it.skipIf(!explicitlyLocal)("reports every section as missing on an empty schema", async () => {
  await admin!.query(`CREATE SCHEMA ${empty}`);
  useSchema(empty);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const overview = await buildAutomationOverview(deps);
  expect(overview).toMatchObject({
    queue: null, handoffs: null, workers: null, agents: null, outbox: null, recovery: null,
    answersNeeded: null, reviewReady: null, cost24hUsd: null,
  });
  expect(overview.missing).toEqual([
    "ai_apply_outbox", "ai_automations", "ai_usage_events", "applications", "browser_handoff_tickets",
    "browser_worker_queue_jobs", "browser_worker_queue_workers", "employer_account_recovery_requests",
  ]);
});

it.skipIf(!explicitlyLocal)("runs every section against the real migrations and counts seeded rows", async () => {
  const client = new Client({ connectionString: localUrl });
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA ${populated}; SET search_path=${populated};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY,display_name text);
      CREATE TABLE candidates(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text);
      CREATE TABLE jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),title text,company text,is_active boolean DEFAULT true);
      CREATE TABLE applications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),candidate_id uuid,job_id uuid,assigned_to_user_id uuid,
        ae_stage text,application_stage text,applied_at timestamptz,ae_applied_at timestamptz,app_number integer,
        updated_at timestamptz DEFAULT now());
      CREATE TABLE browser_worker_queue_workers(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),label text,credential_hash text,
        revoked_at timestamptz,last_seen_at timestamptz,advertised_candidate_ids uuid[] NOT NULL DEFAULT '{}');
      CREATE TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),worker_id uuid,application_id uuid,
        candidate_id uuid,job_id uuid,status text,lease_token_hash text,lease_expires_at timestamptz,profile_version text,
        queue_lane text NOT NULL DEFAULT 'manual',attempt integer NOT NULL DEFAULT 0,completed_at timestamptz,result jsonb,
        result_hash text,created_at timestamptz DEFAULT now());
      CREATE TABLE ai_automations(id text PRIMARY KEY,label text NOT NULL,description text NOT NULL DEFAULT '',
        group_label text NOT NULL,is_active boolean NOT NULL DEFAULT true);
      CREATE TABLE ai_usage_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),automation_id text NOT NULL REFERENCES ai_automations(id),
        estimated_cost_usd numeric(10,5),created_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE candidate_employer_credential_versions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        source text CONSTRAINT candidate_employer_credential_versions_source_check CHECK (source IN ('worker_signup')));
      CREATE TABLE candidate_employer_account_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        event_type text CONSTRAINT candidate_employer_account_events_event_type_check CHECK (event_type IN ('signup_page')));
      INSERT INTO ai_automations(id,label,group_label) VALUES
        ('agent_one','Agent One','AI Apply Agents'),('agent_two','Agent Two','AI Apply Agents'),('other','Other','Parsing');`);
    for (const file of ["165_ae_live_browser_handoff", "170_parked_browser_handoffs", "174_ai_apply_agent_runtime",
      "175_ai_apply_ticket_timeline_outbox", "176_ai_apply_agent_hourly_caps", "177_employer_account_recovery"]) {
      await client.query(readFileSync(`sql/neon_fixes/${file}.sql`, "utf8"));
    }
    await client.query("UPDATE ai_apply_agent_settings SET mode='suggest', max_calls_per_hour=45 WHERE automation_id='agent_one'");

    const candidate = randomUUID();
    await client.query("INSERT INTO candidates(id,name) VALUES($1,'Test Candidate')", [candidate]);
    const [w1, w2, w3, w4] = Array.from({ length: 4 }, () => randomUUID());
    await client.query(`INSERT INTO browser_worker_queue_workers(id,label,last_seen_at,revoked_at,advertised_candidate_ids) VALUES
      ($1,'PC One',now()-interval '30 seconds',NULL,ARRAY[$5::uuid,gen_random_uuid()]),
      ($2,'PC Two',now()-interval '10 minutes',NULL,'{}'),
      ($3,'PC Revoked',now(),now(),'{}'),
      ($4,'PC Never',NULL,NULL,'{}')`, [w1, w2, w3, w4, candidate]);

    interface Seed { stage: string; status: string; lane?: string; worker?: string; result?: unknown; active?: boolean;
      completedAgo?: string; applied?: boolean; }
    const seed = async (s: Seed) => {
      const job = randomUUID(); const app = randomUUID(); const request = randomUUID();
      await client.query("INSERT INTO jobs(id,title,company,is_active) VALUES($1,'Role','Employer',$2)", [job, s.active ?? true]);
      await client.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,applied_at) VALUES($1,$2,$3,$4,
        ${s.applied ? "now()" : "NULL"})`, [app, candidate, job, s.stage]);
      const terminal = !["queued", "leased", "parked"].includes(s.status);
      await client.query(`INSERT INTO browser_worker_queue_jobs(id,worker_id,application_id,candidate_id,job_id,status,queue_lane,
          attempt,profile_version,lease_token_hash,lease_expires_at,completed_at,result,result_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,${terminal ? `now()-interval '${s.completedAgo ?? "1 minute"}'` : "NULL"},$12,$13)`,
        [request, s.worker ?? w2, app, candidate, job, s.status, s.lane ?? "ai_apply", s.status === "leased" ? 1 : 0,
          s.status === "leased" ? "v1" : null, s.status === "leased" ? hex("a") : null,
          s.status === "leased" ? new Date(Date.now() + 300_000) : null,
          terminal ? JSON.stringify(s.result ?? { reason: "done" }) : null, terminal ? hex("b") : null]);
      return { app, request, job };
    };
    const answers = { reason: "missing_required_answers", missingQuestions: ["Work authorization?"] };
    await seed({ stage: "ready_for_application", status: "needs_human", result: answers });              // answers + review
    await seed({ stage: "ready_for_application", status: "needs_human", result: { ...answers, missingQuestions: [] } }); // review only
    await seed({ stage: "ready_for_application", status: "needs_human", result: { reason: "captcha" } });  // review only
    await seed({ stage: "ready_for_application", status: "needs_human", result: answers, active: false });  // review only
    await seed({ stage: "ready_for_application", status: "needs_human", result: answers, applied: true });  // neither
    await seed({ stage: "ready_for_review", status: "queued" });                                           // review + queued
    await seed({ stage: "new", status: "queued" });                                                        // queued
    await seed({ stage: "new", status: "queued", lane: "manual" });                                        // excluded lane
    const leased = await seed({ stage: "submitted", status: "leased", worker: w1 });                       // leased
    const parked = await seed({ stage: "submitted", status: "parked", worker: w2 });                       // parked
    await seed({ stage: "submitted", status: "prepared" });                                                // prepared
    await seed({ stage: "submitted", status: "prepared", completedAgo: "3 days" });                        // too old
    await seed({ stage: "submitted", status: "failed" });                                                  // failed
    await seed({ stage: "submitted", status: "submission_unknown", completedAgo: "5 days" });              // always counted

    const insertTicket = (request: string, worker: string, status: string, deadline: string, created: string) =>
      client.query(`INSERT INTO browser_handoff_tickets(request_id,worker_id,attempt,gate_key,phase,reason,origin,profile_version,
          status,deadline_at,created_at) VALUES($1,$2,1,gen_random_uuid(),'gate','captcha_required','https://example.invalid','v1',
          $3,now()+interval '${deadline}',now()-interval '${created}')`, [request, worker, status]);
    await insertTicket(leased.request, w1, "queued", "10 minutes", "5 minutes");           // open
    await insertTicket(parked.request, w2, "parked", "10 minutes", "90 minutes");          // parked
    const expired = await seed({ stage: "submitted", status: "queued" });
    await insertTicket(expired.request, w4, "queued", "-1 minutes", "30 minutes");         // past deadline, not open

    const event = async (type: string) => (await client.query(
      `INSERT INTO ai_apply_ticket_events(application_id,candidate_id,stage,event_type,actor_type)
       VALUES(gen_random_uuid(),$1,'routing',$2,'system') RETURNING id`, [candidate, type])).rows[0].id as string;
    const outbox = async (status: string, createdAgo: string) => client.query(
      `INSERT INTO ai_apply_outbox(event_id,automation_id,status,created_at) VALUES($1,'agent_one',$2,now()-interval '${createdAgo}')`,
      [await event(`e_${status}_${createdAgo}`), status]);
    await outbox("pending", "30 minutes"); await outbox("pending", "5 minutes"); await outbox("running", "1 minute");
    await outbox("failed", "1 hour"); await outbox("done", "2 days");

    const recovery = (origin: string, kind: string, state: string, updated: string, completed: string | null) => client.query(
      `INSERT INTO employer_account_recovery_requests(candidate_id,application_id,request_id,worker_id,portal_origin,login_email,kind,
          state,lease_token_hash,updated_at,completed_at)
       VALUES($1,$8,$2,$3,$4,'redacted',$5,$6,$7,now()-interval '${updated}',${completed ? `now()-interval '${completed}'` : "NULL"})`,
      [candidate, leased.request, w1, origin, kind, state, hex("c"), leased.app]);
    await recovery("https://a.example.invalid", "password_reset", "requested", "1 minute", null);
    await recovery("https://b.example.invalid", "email_verification", "secret_ready", "1 minute", null);
    await recovery("https://c.example.invalid", "password_reset", "failed", "1 hour", null);
    await recovery("https://d.example.invalid", "password_reset", "failed", "3 days", null);
    await recovery("https://e.example.invalid", "password_reset", "completed", "2 hours", "2 hours");
    await recovery("https://f.example.invalid", "password_reset", "completed", "4 days", "4 days");

    const runs: Array<[string, string, string]> = [["agent_one", "ok", "1 hour"], ["agent_one", "ok", "2 hours"],
      ["agent_one", "route_error", "3 hours"], ["agent_one", "skipped", "4 hours"], ["agent_one", "ok", "2 days"],
      ["agent_two", "parse_error", "1 hour"], ["agent_two", "guard_rejected", "1 hour"]];
    for (const [agent, outcome, ago] of runs) {
      await client.query(`INSERT INTO ai_apply_agent_runs(automation_id,mode,prompt_version,outcome,created_at)
        VALUES($1,'shadow','v1',$2,now()-interval '${ago}')`, [agent, outcome]);
    }
    const run = (await client.query("SELECT id FROM ai_apply_agent_runs WHERE automation_id='agent_one' LIMIT 1")).rows[0].id;
    for (const status of ["proposed", "proposed", "accepted", "rejected"]) {
      await client.query("INSERT INTO ai_apply_agent_suggestions(run_id,automation_id,kind,status) VALUES($1,'agent_one','k',$2)", [run, status]);
    }
    for (const [agent, cost, ago] of [["agent_one", 0.125, "1 hour"], ["agent_two", 0.005, "2 hours"],
      ["agent_one", 5, "3 days"], ["other", 9, "1 hour"]] as const) {
      await client.query(`INSERT INTO ai_usage_events(automation_id,estimated_cost_usd,created_at)
        VALUES($1,$2,now()-interval '${ago}')`, [agent, cost]);
    }

    useSchema(populated);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const overview = await buildAutomationOverview(deps);
    expect(overview.missing).toEqual([]);
    expect(overview.queue).toEqual({ queued: 3, leased: 1, parked: 1, prepared: 1, needs_human: 5, failed: 1, submission_unknown: 1 });
    expect(overview.handoffs).toEqual({ open: 1, parked: 1, oldestParkedMinutes: 90 });
    expect(overview.answersNeeded).toBe(1);
    expect(overview.reviewReady).toBe(5);
    expect(overview.workers).toHaveLength(3);
    expect(overview.workers?.find((w) => w.id === w1)).toMatchObject({
      label: "PC One", online: true, advertisedCandidates: 2, currentApplicationId: expect.any(String),
    });
    expect(overview.workers?.find((w) => w.id === w2)).toMatchObject({ online: false, currentApplicationId: null });
    expect(overview.workers?.find((w) => w.id === w4)).toMatchObject({ lastSeenAt: null, online: false });
    expect(overview.workers?.some((w) => w.id === w3)).toBe(false);
    expect(overview.agents).toEqual([
      { automationId: "agent_one", label: "Agent One", mode: "suggest", maxCallsPerHour: 45, runs24h: 4, ok24h: 2, errors24h: 1, suggestionsPending: 2 },
      { automationId: "agent_two", label: "Agent Two", mode: "shadow", maxCallsPerHour: 60, runs24h: 2, ok24h: 0, errors24h: 2, suggestionsPending: 0 },
    ]);
    expect(overview.outbox).toEqual({ pending: 2, running: 1, failed: 1, oldestPendingMinutes: 30 });
    expect(overview.recovery).toEqual({ active: 2, failed24h: 1, completed24h: 1 });
    expect(overview.cost24hUsd).toBeCloseTo(0.13, 5);
    expect(JSON.stringify(overview)).not.toMatch(/redacted|example\.invalid|credential_hash/);
  } finally {
    await client.end();
  }
});
