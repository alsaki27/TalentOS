import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ client: null as Client | null }));
vi.mock("@/server/db/neon", () => ({
  queryOne: async (statement: string, values: unknown[]) => (await db.client!.query(statement, values)).rows[0] ?? null,
}));
import { applyAiApplyDestinationSuggestionForViewer } from "@/server/services/aiApplyAgents/aiApplySuggestionDesk";

const url = process.env.AI_APPLY_TICKET_TEST_DB;
describe.skipIf(!url)("AE destination acceptance in disposable PostgreSQL", () => {
  const schema = `destination_accept_${randomUUID().replaceAll("-", "")}`;
  const suggestion = randomUUID(), application = randomUUID(), candidate = randomUUID(), job = randomUUID(), actor = randomUUID();
  const lateSuggestion = randomUUID(), lateApplication = randomUUID(), lateJob = randomUUID();
  const sourceUrl = "https://hiring.cafe/jobs/123";
  const destinationUrl = "https://boards.greenhouse.io/acme/jobs/123";

  beforeAll(async () => {
    if (!url || !["localhost", "127.0.0.1", "::1"].includes(new URL(url).hostname)) {
      throw new Error("Use only a disposable loopback PostgreSQL database");
    }
    db.client = new Client({ connectionString: url });
    await db.client.connect();
    await db.client.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema}, public;
      CREATE TABLE candidates(id uuid PRIMARY KEY);
      CREATE TABLE jobs(id uuid PRIMARY KEY, apply_url text, source_url text, company_website text, is_active boolean, updated_at timestamptz);
      CREATE TABLE applications(id uuid PRIMARY KEY, candidate_id uuid, job_id uuid, assigned_to_user_id uuid,
        application_stage text, ae_stage text, applied_at timestamptz, ae_applied_at timestamptz, status text);
      CREATE TABLE ai_apply_agent_suggestions(id uuid PRIMARY KEY, application_id uuid, candidate_id uuid,
        automation_id text, kind text, payload jsonb, status text, decided_by uuid, decided_at timestamptz);
      INSERT INTO candidates VALUES ('${candidate}');
      INSERT INTO jobs VALUES ('${job}', '${sourceUrl}', '${sourceUrl}', 'https://acme.example', true, now());
      INSERT INTO applications VALUES ('${application}', '${candidate}', '${job}', '${actor}', 'ready_for_application', null, null, null, 'in_progress');
      INSERT INTO jobs VALUES ('${lateJob}', '${sourceUrl}', '${sourceUrl}', 'https://acme.example', true, now());
      INSERT INTO applications VALUES ('${lateApplication}', '${candidate}', '${lateJob}', '${actor}', 'applied', null, now(), null, 'applied');
      INSERT INTO ai_apply_agent_suggestions VALUES ('${lateSuggestion}', '${lateApplication}', '${candidate}',
        'ai_apply_destination_resolver', 'destination_resolution',
        '{"resolvedUrl":"${destinationUrl}","host":"boards.greenhouse.io","atsFamily":"greenhouse"}',
        'proposed', null, null);
      INSERT INTO ai_apply_agent_suggestions VALUES ('${suggestion}', '${application}', '${candidate}',
        'ai_apply_destination_resolver', 'destination_resolution',
        '{"resolvedUrl":"${destinationUrl}","host":"boards.greenhouse.io","atsFamily":"greenhouse"}',
        'proposed', null, null);`);
  });

  afterAll(async () => {
    if (!db.client) return;
    try { await db.client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
    finally { await db.client.end(); db.client = null; }
  });

  it("pins the employer URL, retains aggregator provenance, and accepts the exact suggestion", async () => {
    const result = await applyAiApplyDestinationSuggestionForViewer({ suggestionId: suggestion, viewerId: actor, canManage: false });
    expect(result).toEqual({ applicationId: application, destinationUrl });
    const jobRow = (await db.client!.query("SELECT apply_url,source_url FROM jobs WHERE id=$1", [job])).rows[0];
    expect(jobRow).toEqual({ apply_url: destinationUrl, source_url: sourceUrl });
    const suggestionRow = (await db.client!.query("SELECT status,decided_by FROM ai_apply_agent_suggestions WHERE id=$1", [suggestion])).rows[0];
    expect(suggestionRow).toEqual({ status: "accepted", decided_by: actor });
  });

  it("never changes the shared job link for a ticket that is no longer at Ready for AE Application", async () => {
    const result = await applyAiApplyDestinationSuggestionForViewer({ suggestionId: lateSuggestion, viewerId: actor, canManage: true });
    expect(result).toBeNull();
    const jobRow = (await db.client!.query("SELECT apply_url FROM jobs WHERE id=$1", [lateJob])).rows[0];
    expect(jobRow).toEqual({ apply_url: sourceUrl });
    const suggestionRow = (await db.client!.query("SELECT status FROM ai_apply_agent_suggestions WHERE id=$1", [lateSuggestion])).rows[0];
    expect(suggestionRow).toEqual({ status: "proposed" });
  });
});
