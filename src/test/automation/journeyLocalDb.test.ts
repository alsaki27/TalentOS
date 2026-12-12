import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { Client } from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { buildTicketJourney } from "@/server/services/automationJourney";

const localUrl = process.env.DATABASE_URL || "";
const explicitlyLocal = process.env.RUN_LOCAL_HANDOFF_DB_TESTS === "true" && (() => {
  try { return ["127.0.0.1", "localhost"].includes(new URL(localUrl).hostname); }
  catch { return false; }
})();
const populated = `journey_${randomUUID().replaceAll("-", "")}`;
const minimal = `journey_min_${randomUUID().replaceAll("-", "")}`;
const hex = (char: string) => char.repeat(64);
const T0 = Date.parse("2026-12-01T10:00:00Z");
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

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
    await admin.query(`DROP SCHEMA IF EXISTS ${populated} CASCADE; DROP SCHEMA IF EXISTS ${minimal} CASCADE`);
    await admin.end();
  }
});

it.skipIf(!explicitlyLocal)("lists missing tables on a minimal schema", async () => {
  await admin!.query(`CREATE SCHEMA ${minimal}; SET search_path=${minimal};
    CREATE TABLE candidates(id uuid PRIMARY KEY, name text);
    CREATE TABLE jobs(id uuid PRIMARY KEY, title text, company text);
    CREATE TABLE applications(id uuid PRIMARY KEY, candidate_id uuid, job_id uuid, app_number integer, application_stage text,
      ae_stage text, applied_at timestamptz, ae_applied_at timestamptz, assigned_to_user_id uuid);`);
  const [c, j, a] = [randomUUID(), randomUUID(), randomUUID()];
  await admin!.query(`SET search_path=${minimal}`);
  await admin!.query("INSERT INTO candidates VALUES($1,'Min Candidate')", [c]);
  await admin!.query("INSERT INTO jobs VALUES($1,'Role','Co')", [j]);
  await admin!.query("INSERT INTO applications(id,candidate_id,job_id,app_number,application_stage) VALUES($1,$2,$3,3,'ready_for_application')", [a, c, j]);
  useSchema(minimal);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const journey = await buildTicketJourney(a);
  expect(journey?.application).toMatchObject({ appNumber: 3, candidateName: "Min Candidate", jobTitle: "Role", stage: "ready_for_application" });
  expect(journey?.entries).toEqual([]);
  expect(journey?.missing).toEqual([
    "ai_apply_agent_runs", "ai_apply_agent_suggestions", "ai_apply_ticket_events", "application_stage_history",
    "browser_handoff_tickets", "browser_worker_queue_handoffs", "browser_worker_queue_jobs",
    "browser_worker_queue_routing_events", "employer_account_recovery_requests",
  ]);
  expect(await buildTicketJourney(randomUUID())).toBeNull();
});

it.skipIf(!explicitlyLocal)("builds an ordered, redacted journey from the real migrations", async () => {
  const client = new Client({ connectionString: localUrl });
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA ${populated}; SET search_path=${populated};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY,display_name text);
      CREATE TABLE candidates(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text);
      CREATE TABLE jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),title text,company text,is_active boolean DEFAULT true);
      CREATE TABLE applications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),candidate_id uuid,job_id uuid,assigned_to_user_id uuid,
        ae_stage text,application_stage text,status text,applied_at timestamptz,ae_applied_at timestamptz,app_number integer,
        ae_stage_updated_at timestamptz,ae_stage_updated_by_user_id uuid,ae_stage_updated_by_name text,
        created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
      CREATE TABLE audit_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),action text,entity_type text,entity_id uuid,
        metadata jsonb,created_at timestamptz DEFAULT now());
      CREATE TABLE ai_automations(id text PRIMARY KEY,label text NOT NULL,description text NOT NULL DEFAULT '',
        group_label text NOT NULL,is_active boolean NOT NULL DEFAULT true);
      CREATE TABLE candidate_employer_credential_versions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        source text CONSTRAINT candidate_employer_credential_versions_source_check CHECK (source IN ('worker_signup')));
      CREATE TABLE candidate_employer_account_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        event_type text CONSTRAINT candidate_employer_account_events_event_type_check CHECK (event_type IN ('signup_page')));
      INSERT INTO ai_automations(id,label,group_label) VALUES('ai_apply_answer_matcher','Answer matcher','AI Apply Agents');`);
    for (const file of ["070_application_stage_history", "145_browser_worker_queue", "152_ai_apply_queue_routing",
      "165_ae_live_browser_handoff", "170_parked_browser_handoffs", "174_ai_apply_agent_runtime",
      "175_ai_apply_ticket_timeline_outbox", "177_employer_account_recovery", "179_ai_apply_candidate_question_threads"]) {
      const name = readdirSync("sql/neon_fixes").find(f => f.startsWith(file.split("_")[0] + "_") && f.endsWith(".sql"));
      await client.query(readFileSync(`sql/neon_fixes/${name}`, "utf8"));
    }

    const [candidate, job, app, ae, worker, otherApp] = Array.from({ length: 6 }, () => randomUUID());
    await client.query("INSERT INTO profiles VALUES($1,'Alex AE')", [ae]);
    await client.query("INSERT INTO candidates(id,name) VALUES($1,'Test Candidate')", [candidate]);
    await client.query("INSERT INTO jobs(id,title,company) VALUES($1,'Staff Engineer','Acme')", [job]);
    await client.query(`INSERT INTO applications(id,candidate_id,job_id,app_number,application_stage,ae_stage,applied_at,assigned_to_user_id)
      VALUES($1,$2,$3,42,'applied','applied',$4,$5),($6,$2,$3,43,'ready_for_application','ready_for_application',NULL,NULL)`,
      [app, candidate, job, at(100), ae, otherApp]);
    await client.query("DELETE FROM application_stage_history");
    await client.query(`INSERT INTO application_stage_history(application_id,from_stage,to_stage,changed_at,changed_by_name,reason,source) VALUES
      ($1,NULL,'in_ai_pipeline',$2,'System','Created','api'),
      ($1,'in_ai_pipeline','ready_for_application',$3,'Pat','QC passed','api'),
      ($1,'ready_for_application','applied',$4,'AI Auto Apply','Worker verified the confirmation','ai_auto_apply'),
      ($5,NULL,'ready_for_application',$3,'Pat','Other ticket','api')`, [app, at(-60), at(0), at(100), otherApp]);
    await client.query(`INSERT INTO audit_logs(action,entity_type,entity_id,metadata) VALUES
      ('application.updated','application',$1,'{"source":"ai_auto_apply","stage":"applied","evidenceType":"worker_browser","proofId":"SECRET-PROOF"}')`, [app]);
    await client.query("INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by) VALUES($1,'Lab PC 1',$2,$3)", [worker, hex("c"), ae]);

    await client.query(`INSERT INTO browser_worker_queue_routing_events(application_id,requested_by,idempotency_key,reason,created_at) VALUES
      ($1,$2,'k1','automation_paused',$3),($1,$2,'k2','routed_to_worker',$4),($5,$2,'k3','other_ticket',$4)`, [app, ae, at(1), at(2), otherApp]);
    await client.query("INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason,created_at) VALUES($1,$2,'review_handoff_pending',$3)",
      [app, ae, at(3)]);

    const job1 = randomUUID(); const job2 = randomUUID();
    const insertJob = (id: string, status: string, created: string, started: string | null, completed: string | null, result: unknown) =>
      client.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,worker_id,requested_by,idempotency_key,
        job_url,expected_dialog_heading,job_version,resume_revision,export_id,resume_version_id,content_sha256,byte_length,status,queue_lane,
        attempt,created_at,started_at,completed_at,result,result_hash) VALUES($1::uuid,$2,$3,$4,$5,$6,$1::uuid::text,'https://jobs.example.invalid/SECRET-URL',
        'Apply',$7,$7,gen_random_uuid(),gen_random_uuid(),$7,100,$8,'ai_apply',1,$9,$10,$11,$12,$13)`,
        [id, app, candidate, job, worker, ae, hex("d"), status, created, started, completed,
          result ? JSON.stringify(result) : null, result ? hex("e") : null]);
    await insertJob(job1, "needs_human", at(4), at(5), at(30), { reason: "missing_required_answers",
      missingQuestions: ["SECRET-QUESTION one?", "SECRET-QUESTION two?"], missingQuestionChoices: [{ label: "SECRET-QUESTION one?", choices: ["SECRET-CHOICE"] }] });
    await insertJob(job2, "prepared", at(60), at(61), at(70), { reason: "final_review_ready", manualReview: true,
      reviewSnapshot: [{ label: "Name", displayedValue: "SECRET-DISPLAYED-VALUE" }] });

    const ticket = randomUUID();
    await client.query(`INSERT INTO browser_handoff_tickets(id,request_id,worker_id,attempt,gate_key,phase,reason,origin,profile_version,status,
      created_at,resolved_at,verification_note) VALUES($1,$2,$3,1,gen_random_uuid(),'gate','captcha_required','https://portal.example.invalid','v1',
      'resolved',$4,$5,'SECRET-NOTE')`, [ticket, job1, worker, at(10), at(20)]);
    for (const [min, actor, id, action, from, to] of [
      [10, "worker", null, "detected", null, "queued"], [12, "ae", ae, "claimed", "queued", "claimed"],
      [14, "ae", ae, "focus_requested", "claimed", "focus_requested"], [16, "worker", null, "parked", "focus_requested", "parked"],
      [18, "ae", ae, "resume_requested", "parked", "resume_requested"], [20, "ae", ae, "resolved", "resume_requested", "resolved"]] as const) {
      await client.query(`INSERT INTO browser_handoff_events(ticket_id,actor_type,actor_id,action,from_status,to_status,created_at)
        VALUES($1,$2,$3,$4,$5,$6,$7)`, [ticket, actor, id, action, from, to, at(min)]);
    }

    const run = randomUUID();
    await client.query(`INSERT INTO ai_apply_agent_runs(id,automation_id,application_id,candidate_id,mode,prompt_version,outcome,confidence,
      summary,provider,model,latency_ms,created_at) VALUES($1,'ai_apply_answer_matcher',$2,$3,'suggest','v1','ok',0.93,$4,'anthropic','model-x',812,$5)`,
      [run, app, candidate, JSON.stringify({ matches: 2, answer: "SECRET-ANSWER", contact: "person@example.invalid" }), at(32)]);
    await client.query(`INSERT INTO ai_apply_agent_suggestions(run_id,automation_id,application_id,candidate_id,kind,payload,evidence,status,decided_by,decided_at,created_at)
      VALUES($1,'ai_apply_answer_matcher',$2,$3,'answer_match','{"answer":"SECRET-ANSWER"}','{"quote":"SECRET-EVIDENCE"}','accepted',$4,$5,$6)`,
      [run, app, candidate, ae, at(40), at(33)]);

    await client.query(`INSERT INTO ai_apply_ticket_events(application_id,candidate_id,request_id,stage,event_type,actor_type,automation_id,payload,created_at) VALUES
      ($1,$2,$3,'routing','routed','system',NULL,'{"outcome":"queued","answer":"SECRET-ANSWER"}',$4),
      ($1,$2,$3,'answers','answers_received','ae',NULL,'{"missingQuestionCount":2,"note":"SECRET-NOTE","detail":"mail person@example.invalid"}',$5),
      ($6,$2,NULL,'routing','other_ticket','system',NULL,'{}',$4)`, [app, candidate, job1, at(4), at(35), otherApp]);

    const recovery = randomUUID();
    await client.query(`INSERT INTO employer_account_recovery_requests(id,candidate_id,application_id,request_id,worker_id,portal_origin,login_email,kind,
      state,lease_token_hash,requested_at) VALUES($1,$2,$3,$4,$5,'https://portal.example.invalid','secret.login@example.invalid','password_reset',
      'completed',$6,$7)`, [recovery, candidate, app, job1, worker, hex("f"), at(22)]);
    await client.query(`INSERT INTO employer_account_recovery_events(recovery_id,request_id,actor_type,action,occurred_at) VALUES
      ($1,$2,'worker','requested',$3),($1,$2,'system','completed',$4)`, [recovery, job1, at(22), at(26)]);

    useSchema(populated);
    const journey = await buildTicketJourney(app);
    expect(journey).not.toBeNull();
    expect(journey!.application).toEqual({ id: app, appNumber: 42, candidateId: candidate, candidateName: "Test Candidate",
      jobTitle: "Staff Engineer", company: "Acme", stage: "applied" });
    expect(journey!.reachedReadyAt).toBe(at(0));
    expect(journey!.missing).toEqual([]);

    // Time order, ties broken by source order.
    const times = journey!.entries.map(e => Date.parse(e.at));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(journey!.entries.map(e => e.kind)).toEqual([
      "earlier_stage", "reached_ready", "routing_decision", "routing_decision", "routing_handoff",
      "queue_job_created", "ticket_event", "queue_job_started",
      "live_help_ticket", "live_help_event", "live_help_event", "live_help_event", "live_help_event", "live_help_event", "live_help_event",
      "recovery_request", "recovery_state", "recovery_state", "queue_job_result",
      "agent_run", "agent_suggestion", "ticket_event", "agent_suggestion_decided",
      "queue_job_created", "queue_job_started", "queue_job_result", "stage_change", "final_applied",
    ]);
    // Other ticket's rows never appear.
    expect(JSON.stringify(journey)).not.toContain("other_ticket");

    const byKind = (kind: string) => journey!.entries.filter(e => e.kind === kind);
    expect(byKind("routing_decision").map(e => e.detail.reason)).toEqual(["automation_paused", "routed_to_worker"]);
    expect(byKind("queue_job_result")[0].detail).toMatchObject({ status: "needs_human", reason: "missing_required_answers", missingQuestionCount: 2 });
    expect(byKind("queue_job_result")[1].detail).toMatchObject({ status: "prepared", reason: "final_review_ready", missingQuestionCount: null });
    expect(byKind("live_help_event").map(e => e.detail.action)).toEqual(
      ["detected", "claimed", "focus_requested", "parked", "resume_requested", "resolved"]);
    expect(byKind("live_help_event")[1].detail.actor).toBe("Alex AE");
    expect(byKind("agent_run")[0].detail).toMatchObject({ automationId: "ai_apply_answer_matcher", mode: "suggest", outcome: "ok",
      confidence: 0.93, latencyMs: 812, model: "model-x", "summary.matches": 2 });
    expect(byKind("agent_suggestion_decided")[0].detail).toMatchObject({ kind: "answer_match", status: "accepted", decidedBy: "Alex AE" });
    expect(byKind("ticket_event").map(e => e.title)).toEqual(["routed", "answers received"]);
    expect(byKind("ticket_event")[1].detail).toMatchObject({ missingQuestionCount: 2 });
    expect(byKind("recovery_request")[0].detail).toMatchObject({ kind: "password_reset", currentState: "completed" });
    expect(byKind("recovery_state").map(e => e.detail.state)).toEqual(["requested", "completed"]);
    expect(byKind("final_applied")[0]).toMatchObject({ at: at(100), source: "applications",
      detail: { evidenceSource: "ai_auto_apply", evidenceType: "worker_browser" } });

    const text = JSON.stringify(journey);
    for (const leak of ["SECRET", "example.invalid", "@", "https://"]) expect(text).not.toContain(leak);
  } finally {
    await client.end();
  }
});
