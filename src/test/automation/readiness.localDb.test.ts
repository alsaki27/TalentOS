import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { PilotReadiness } from "@/lib/automationReadinessTypes";

const localUrl = process.env.DATABASE_URL || "";
const explicitlyLocal = process.env.RUN_LOCAL_HANDOFF_DB_TESTS === "true" && (() => {
  try { return ["127.0.0.1", "localhost"].includes(new URL(localUrl).hostname); }
  catch { return false; }
})();
const populated = `readiness_${randomUUID().replaceAll("-", "")}`;
const empty = `readiness_empty_${randomUUID().replaceAll("-", "")}`;

function useSchema(schema: string) {
  const url = new URL(localUrl);
  url.searchParams.set("options", `-c search_path=${schema}`);
  vi.stubEnv("DATABASE_URL", url.toString());
}
const byId = (r: PilotReadiness, id: string) => r.checks.find(c => c.id === id)!;
async function build() {
  const controls = await import("@/server/services/automationControls");
  controls.clearAutomationControlCache();
  const { buildPilotReadiness } = await import("@/server/services/automationReadiness");
  return buildPilotReadiness();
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

it.skipIf(!explicitlyLocal)("never throws on an empty schema; names the missing tables", async () => {
  await admin!.query(`CREATE SCHEMA ${empty}`);
  useSchema(empty);
  vi.stubEnv("AI_APPLY_ROLLOUT", "");
  const r = await build();
  expect(byId(r, "schema")).toMatchObject({ status: "fail" });
  expect(byId(r, "schema").detail).toContain("automation_controls");
  expect(byId(r, "not_paused").status).toBe("unknown");
  expect(byId(r, "agents").status).toBe("unknown");
  expect(byId(r, "agents").detail).toContain("ai_apply_agent_settings");
  expect(byId(r, "worker_online").status).toBe("unknown");
  expect(byId(r, "pilot_candidates").status).toBe("unknown");
  expect(byId(r, "pilot_candidates").detail).toContain("ai_apply_pilot_candidates");
  expect(r.ready).toBe(false);
});

it.skipIf(!explicitlyLocal)("passes and fails on seeded rows against the real migrations", async () => {
  const client = new Client({ connectionString: localUrl });
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA ${populated}; SET search_path=${populated};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY,display_name text);
      CREATE TABLE candidates(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text);
      CREATE TABLE jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),title text,company text,is_active boolean DEFAULT true);
      CREATE TABLE applications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),candidate_id uuid,job_id uuid,assigned_to_user_id uuid,
        ae_stage text,application_stage text,applied_at timestamptz,ae_applied_at timestamptz,app_number integer,
        tailored_resume_version_id uuid,updated_at timestamptz DEFAULT now());
      CREATE TABLE application_resume_versions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),status text);
      CREATE TABLE application_resume_exports(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),application_id uuid,resume_version_id uuid,
        status text,export_type text,content_sha256 text,file_size_bytes integer);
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
      CREATE TABLE candidate_employer_accounts(id uuid PRIMARY KEY DEFAULT gen_random_uuid());
      CREATE TABLE candidate_employer_credentials(id uuid PRIMARY KEY DEFAULT gen_random_uuid());
      CREATE TABLE global_application_answers(id uuid PRIMARY KEY DEFAULT gen_random_uuid());
      INSERT INTO ai_automations(id,label,group_label) VALUES
        ('agent_one','Agent One','AI Apply Agents'),('agent_two','Agent Two','AI Apply Agents'),('other','Other','Parsing');`);
    for (const file of ["165_ae_live_browser_handoff", "170_parked_browser_handoffs", "174_ai_apply_agent_runtime",
      "175_ai_apply_ticket_timeline_outbox", "176_ai_apply_agent_hourly_caps", "177_employer_account_recovery", "182_automation_controls"]) {
      await client.query(readFileSync(`sql/neon_fixes/${file}.sql`, "utf8"));
    }

    // Seed: three pilot candidates (one DB, one env, one DB that has nothing).
    const [good, bare, envOnly, nameless] = Array.from({ length: 4 }, () => randomUUID());
    await client.query("INSERT INTO candidates(id,name) VALUES($1,'Good Candidate'),($2,'Bare Candidate'),($3,'Env Candidate')", [good, bare, envOnly]);
    await client.query("INSERT INTO ai_apply_pilot_candidates(candidate_id,active) VALUES($1,true),($2,true)", [good, bare]);
    await client.query("INSERT INTO candidates(id,name) VALUES($1,'Inactive Candidate')", [nameless]);
    await client.query("INSERT INTO ai_apply_pilot_candidates(candidate_id,active) VALUES($1,false)", [nameless]);

    const job = randomUUID();
    await client.query("INSERT INTO jobs(id,title,company) VALUES($1,'Role','Employer')", [job]);
    const ticket = async (candidate: string, o: { stage?: string; pdf?: boolean; approved?: boolean; applied?: boolean }) => {
      const app = randomUUID(); const version = randomUUID();
      await client.query("INSERT INTO application_resume_versions(id,status) VALUES($1,$2)", [version, o.approved === false ? "draft" : "approved"]);
      await client.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,tailored_resume_version_id,applied_at)
        VALUES($1,$2,$3,$4,$5,${o.applied ? "now()" : "NULL"})`, [app, candidate, job, o.stage ?? "ready_for_application", version]);
      if (o.pdf !== false) {
        await client.query(`INSERT INTO application_resume_exports(application_id,resume_version_id,status,export_type,content_sha256,file_size_bytes)
          VALUES($1,$2,'created','pdf',$3,2048)`, [app, version, "a".repeat(64)]);
      }
    };
    await ticket(good, {});                       // ready + approved PDF
    await ticket(good, { stage: "applied", pdf: false }); // not ready: ignored
    await ticket(envOnly, {});                    // ready + pdf
    await ticket(envOnly, { pdf: false });        // ready, missing pdf -> 1 of 2
    await ticket(envOnly, { approved: false });   // ready, pdf exists but version not approved
    // bare candidate has no tickets.

    await client.query(`INSERT INTO browser_worker_queue_workers(label,last_seen_at,revoked_at,advertised_candidate_ids) VALUES
      ('PC One',now()-interval '30 seconds',NULL,ARRAY[$1::uuid]),
      ('PC Stale',now()-interval '10 minutes',NULL,ARRAY[$2::uuid]),
      ('PC Revoked',now(),now(),ARRAY[$3::uuid])`, [good, bare, envOnly]);

    vi.stubEnv("AI_APPLY_ROLLOUT", "pilot");
    vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS", envOnly);
    vi.stubEnv("AI_APPLY_TICKET_EVENTS_ENABLED", "true");
    vi.stubEnv("AI_APPLY_AGENTS_ENABLED", "true");
    vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "true");
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "true");
    vi.stubEnv("ACCOUNT_RECOVERY_ENABLED", "true");
    vi.stubEnv("AI_APPLY_PILOT_SOURCE", "database");
    useSchema(populated);

    // Schema still lacks nothing expected: pass. Controls all seeded off but allowed.
    let r = await build();
    expect(byId(r, "schema").status).toBe("pass");
    expect(byId(r, "env_ceilings").status).toBe("pass");
    expect(byId(r, "control:ae_live_handoff")).toMatchObject({ status: "pass" });
    expect(byId(r, "control:ae_live_handoff").detail).toContain("turned off");
    expect(byId(r, "not_paused").status).toBe("pass");
    expect(byId(r, "pilot_candidates").status).toBe("pass");
    expect(byId(r, "pilot_candidates").detail).toContain("2 active candidates in TalentOS");
    expect(r.checks.some(c => c.id === `candidate:${nameless}:worker`)).toBe(false); // inactive row excluded

    expect(byId(r, `candidate:${good}:worker`).status).toBe("pass");
    expect(byId(r, `candidate:${good}:ready`)).toMatchObject({ status: "pass" });
    expect(byId(r, `candidate:${good}:ready`).detail).toContain("1 application");
    expect(byId(r, `candidate:${good}:pdf`).status).toBe("pass");
    expect(byId(r, `candidate:${good}:pdf`).label).toContain("Good Candidate");

    expect(byId(r, `candidate:${bare}:worker`).status).toBe("fail");    // only a stale PC
    expect(byId(r, `candidate:${bare}:ready`).status).toBe("fail");
    expect(byId(r, `candidate:${bare}:pdf`).status).toBe("unknown");

    expect(byId(r, `candidate:${envOnly}:worker`).status).toBe("fail"); // only a revoked PC
    expect(byId(r, `candidate:${envOnly}:ready`).detail).toContain("3 applications");
    const pdf = byId(r, `candidate:${envOnly}:pdf`);
    expect(pdf.status).toBe("fail");
    expect(pdf.detail).toContain("1 of 3");
    expect(pdf.label).toContain("Env Candidate");

    expect(byId(r, "agents")).toMatchObject({ status: "pass" });
    expect(byId(r, "worker_online").status).toBe("pass");
    expect(byId(r, "ats_origins").status).toBe("unknown");
    expect(r.ready).toBe(false);
    expect(JSON.stringify(r)).not.toMatch(/credential_hash|postgresql:|@127\.0\.0\.1/);

    // Pause, auto agent, ATS control on without origins, no online worker, and a dropped table.
    await client.query("UPDATE automation_controls SET enabled=true, reason='test' WHERE key IN ('ai_apply_pause_all','ats_preparation')");
    await client.query("UPDATE ai_apply_agent_settings SET mode='auto' WHERE automation_id='agent_two'");
    await client.query("UPDATE browser_worker_queue_workers SET last_seen_at=now()-interval '1 hour'");
    r = await build();
    expect(byId(r, "not_paused").status).toBe("fail");
    expect(byId(r, "agents").status).toBe("fail");
    expect(byId(r, "agents").detail).toContain("1 auto");
    expect(byId(r, "worker_online").status).toBe("fail");
    expect(byId(r, `candidate:${good}:worker`).status).toBe("fail");

    await client.query("UPDATE automation_controls SET enabled=false WHERE key='ai_apply_pause_all'");
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
    r = await build();
    expect(byId(r, "ats_origins").status).toBe("fail");
    vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", JSON.stringify([{ origin: "https://boards.greenhouse.io", portal: "greenhouse" }]));
    r = await build();
    expect(byId(r, "ats_origins")).toMatchObject({ status: "pass" });

    vi.stubEnv("AE_LIVE_HANDOFF_ENABLED", "false");
    r = await build();
    expect(byId(r, "env_ceilings").status).toBe("fail");
    expect(byId(r, "env_ceilings").detail).toContain("AE_LIVE_HANDOFF_ENABLED");
    expect(byId(r, "control:ae_live_handoff").status).toBe("fail");

    await client.query("DROP TABLE application_resume_exports");
    r = await build();
    expect(byId(r, `candidate:${good}:pdf`).status).toBe("unknown");
    expect(byId(r, `candidate:${good}:pdf`).detail).toContain("application_resume_exports");
    expect(byId(r, `candidate:${good}:ready`).status).toBe("pass");
    await client.query("DROP TABLE ai_apply_outbox");
    r = await build();
    expect(byId(r, "schema")).toMatchObject({ status: "fail" });
    expect(byId(r, "schema").detail).toContain("ai_apply_outbox");
  } finally {
    await client.end();
  }
});
